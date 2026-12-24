# syntax=docker/dockerfile:1.7
#
# Quillsign production image: one Node process serves the web app and the API on PORT (default 8080).
# Persistent state (SQLite database, stored PDFs) lives in DATA_DIR=/data: mount a volume there.
#
#   docker build -t quillsign .
#   docker run -p 8080:8080 -v quillsign-data:/data -e APP_URL=http://localhost:8080 -e MAIL_DRIVER=console quillsign
#
# Community-only image (no commercial ee/ code at all):
#   docker build --build-arg QUILLSIGN_EDITION=community -t quillsign:community .
#
# Guide: docs/SELF_HOSTING.md

ARG NODE_VERSION=26
ARG PNPM_VERSION=11.5.1

# ---------------------------------------------------------------- deps
FROM node:${NODE_VERSION}-alpine AS deps
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1
RUN npm install -g "pnpm@${PNPM_VERSION}" && pnpm --version
WORKDIR /src
# Manifests only, so this layer is cached until the lockfile or a package.json changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY ee/server/package.json ee/server/
COPY ee/web/package.json ee/web/
COPY e2e/package.json e2e/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------- prod-deps
# Production node_modules for the server bundle's runtime externals: @libsql/client (+ the native
# libsql binary for this platform), drizzle-kit (adopting push-created databases, DB_AUTO_PUSH=1) and nodemailer.
FROM deps AS prod-deps
ARG QUILLSIGN_EDITION=full
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @quillsign/server deploy --prod --legacy /out/server && \
    if [ "$QUILLSIGN_EDITION" = "community" ]; then rm -rf /out/server/node_modules/@quillsign/ee-server; fi

# ---------------------------------------------------------------- build
FROM deps AS build
# full (default): community + commercial ee/ code (ee features stay locked without a license key).
# community: ee/ is removed before building, so neither the server bundle nor the web app contains it.
ARG QUILLSIGN_EDITION=full
COPY . .
# The checks after the builds fail the image early when an artefact is missing, including the worker-thread
# bundles (#155): one apps/server/dist/<name>.js per src/**/*.worker.ts, loaded next to dist/main.js.
RUN set -eu; \
    case "$QUILLSIGN_EDITION" in \
      full) ;; \
      community) rm -rf ee ;; \
      *) echo "QUILLSIGN_EDITION must be 'full' or 'community'" >&2; exit 1 ;; \
    esac; \
    pnpm --filter @quillsign/web build; \
    pnpm --filter @quillsign/server build; \
    test -f apps/web/dist/index.html; \
    test -f apps/server/dist/main.js; \
    test -s apps/server/dist/pdf-inspect.worker.js; \
    test -s apps/server/dist/completion-render.worker.js; \
    for w in $(find apps/server/src -name '*.worker.ts'); do \
      test -s "apps/server/dist/$(basename "$w" .ts).js" || { echo "missing worker bundle for $w" >&2; exit 1; }; \
    done; \
    ls apps/server/dist/assets/fonts/*.ttf >/dev/null; \
    test -s apps/server/dist/drizzle/meta/_journal.json

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-alpine AS runtime
ARG QUILLSIGN_EDITION=full
LABEL org.opencontainers.image.title="Quillsign" \
      org.opencontainers.image.description="Open-source electronic signatures (self-hosted)" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      io.quillsign.edition="${QUILLSIGN_EDITION}"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    QUILLSIGN_MODE=selfhost \
    # DB_AUTO_PUSH is off: production boots apply apps/server/dist/drizzle migrations (and adopt databases
    # created by older images that synced the schema on boot).
    NODE_OPTIONS=--enable-source-maps

WORKDIR /app
# The server locates the web app relative to the directory holding pnpm-workspace.yaml
# (apps/web/dist), and its PDF fonts and database migrations next to the bundle (apps/server/dist/assets/fonts,
# apps/server/dist/drizzle).
COPY --from=build --chown=root:root /src/pnpm-workspace.yaml /src/package.json ./
COPY --from=build --chown=root:root /src/LICENSE ./LICENSE
COPY --from=prod-deps --chown=root:root /out/server/node_modules ./apps/server/node_modules
COPY --from=build --chown=root:root /src/apps/server/package.json ./apps/server/package.json
COPY --from=build --chown=root:root /src/apps/server/dist ./apps/server/dist
COPY --from=build --chown=root:root /src/apps/web/dist ./apps/web/dist

# Application files are root-owned and read-only for the runtime user; only /data is writable.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

STOPSIGNAL SIGTERM
CMD ["node", "apps/server/dist/main.js"]
