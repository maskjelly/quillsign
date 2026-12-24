# Self-hosting Quillsign

This guide covers running your own Quillsign server with Docker: first start, email, TLS, backups,
upgrades and the Enterprise license. You need a Linux host with Docker Engine 24+ and the Compose plugin, a
domain name, and the details of an SMTP server. Plan on about ten minutes.

One container serves everything on a single port: the web app (including Quick Sign), the REST API and the
signing pages. All state lives in one directory, `/data` inside the container: a SQLite database and the
stored PDFs. There is no separate database server to run.

## Contents

1. [Quick start](#1-quick-start)
2. [Create the first administrator](#2-create-the-first-administrator)
3. [Configuration reference](#3-configuration-reference)
4. [Email (SMTP)](#4-email-smtp)
5. [Reverse proxy and TLS](#5-reverse-proxy-and-tls)
6. [Backups and restore](#6-backups-and-restore)
7. [Upgrading](#7-upgrading)
8. [Enterprise license](#8-enterprise-license)
9. [Running without the commercial code](#9-running-without-the-commercial-code)
10. [Running without Docker](#10-running-without-docker)
11. [Troubleshooting](#11-troubleshooting)

## 1. Quick start

```sh
git clone <quillsign repository URL> quillsign
cd quillsign
```

Create a `.env` file next to `docker-compose.yml`:

```dotenv
# The address people type into the browser. Email links point here.
APP_URL=https://sign.example.com
# Your mail server. Port 587 uses STARTTLS; use smtps:// for port 465.
SMTP_URL=smtp://postmaster%40example.com:app-password@smtp.example.com:587
MAIL_FROM=Example Inc. <sign@example.com>
# One reverse proxy (Caddy, nginx, Traefik) sits in front of the container.
TRUST_PROXY=1
# Encrypts stored webhook, SIEM and SSO secrets. Generate once with: openssl rand -base64 32
QUILLSIGN_SECRET_KEY=paste-the-generated-value-here
```

Build and start:

```sh
docker compose up -d --build
docker compose ps            # STATUS shows "healthy" after a few seconds
curl -s http://127.0.0.1:8080/api/health
# {"ok":true,"version":"0.1.0","mode":"selfhost"}
```

The container publishes port 8080 on `127.0.0.1` only. Put a TLS reverse proxy in front of it
([section 5](#5-reverse-proxy-and-tls)) before you give the URL to anyone.

**Just trying it out?** Leave the real mail server for later. This starts Mailpit next to Quillsign, which
catches every outgoing email and shows it at http://localhost:8025:

```sh
APP_URL=http://localhost:8080 SMTP_URL=smtp://mailpit:1025 docker compose --profile mailtest up -d --build
```

Then open http://localhost:8080.

**Plain `docker run`**: the compose file is the recommended setup, but the image runs on its own too:

```sh
docker build -t quillsign .
docker run -d --name quillsign --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -v quillsign-data:/data \
  -e APP_URL=https://sign.example.com \
  -e SMTP_URL='smtp://user:pass@smtp.example.com:587' \
  -e MAIL_FROM='Example Inc. <sign@example.com>' \
  -e TRUST_PROXY=1 \
  quillsign
```

### What the image contains

| | |
|---|---|
| Base | `node:26-alpine` (multi-stage build; build tools are not in the final image) |
| Process | `node apps/server/dist/main.js`, running as the unprivileged `node` user (uid 1000) |
| Port | `8080` (`PORT`) |
| Volume | `/data` (`DATA_DIR`): database, stored files |
| Health check | `GET /api/health` every 30 s |
| Defaults | `NODE_ENV=production`, `HOST=0.0.0.0`, `QUILLSIGN_MODE=selfhost` |

The compose file also runs the container with a read-only root filesystem, no Linux capabilities and
`no-new-privileges`. Only `/data` and a `/tmp` tmpfs are writable.

## 2. Create the first administrator

Anyone can sign up, but signing up never makes someone an administrator by itself. To claim the first
instance administrator account you need a setup token, which proves you control the server.

On first start, while the instance has no administrator, the server writes a one-time token to its log:

```sh
docker compose logs quillsign | grep setupToken
# {"level":"warn","msg":"no instance administrator yet: ...","setupToken":"pn58YhNm...","hint":"..."}
```

The token changes on every restart until someone uses it. To pick your own instead, set
`ADMIN_BOOTSTRAP_TOKEN` (at least 24 characters, for example from `openssl rand -base64 32`) before the first
start. It stops working as soon as an administrator exists.

Then create the administrator account in the browser:

1. Open `https://sign.example.com/setup` (or `/signup`). While the server has no administrator, the sign-up
   form shows **Setting up this server?**: open it and paste the setup token into **Setup token**.
2. Fill in your name, email and password and choose **Create account**. A wrong or already-used token is
   refused with "This setup token is not valid." and no account is created.

Already signed up without the token? Sign in, open `https://sign.example.com/setup`, paste the token and choose **Claim administrator role**. Only the first
person to use the token becomes administrator. `GET /api/health` reports `"adminSetupRequired": true` until then.

Without a browser, the same works over the API:

```sh
curl -sS https://sign.example.com/api/auth/signup \
  -H 'Origin: https://sign.example.com' -H 'Content-Type: application/json' \
  -d '{"name":"Ada Admin","email":"ada@example.com","password":"a long passphrase","adminBootstrapToken":"<setup token>"}'
```

The response includes `"isInstanceAdmin":true`. A signed-in session can also send the token to
`POST /api/auth/admin-bootstrap` with body `{"token":"<setup token>"}`.

## 3. Configuration reference

Every setting is an environment variable. The server checks them all at startup and refuses to start
with a readable message if one is wrong. An empty value (`FOO=`) means "use the default". `.env.example`
at the repository root lists the same variables with comments.

With Docker Compose, a variable reaches the container only if `docker-compose.yml` lists it under
`environment:`. Add a line there for any variable below that the example file does not pass through.

### Network and URLs

| Variable | Default in the image | Meaning |
|---|---|---|
| `APP_URL` | `http://localhost:8080` | Public origin (scheme, host, optional port; no path). Used for links in emails, the CSRF origin check, and the cookie `Secure` flag (set when it starts with `https://`). Must match exactly what users type. |
| `QUILLSIGN_BRAND_WEBSITE` | `https://signqill.com` | Website written into the provenance metadata of PDFs the server produces (Info `Creator`, XMP `qs:website`). Must start with `http://` or `https://`. Ignored for white-labelled workspaces, which carry no Quillsign name or website. Quick Sign exports, made in the browser, always use the default. |
| `PORT` | `8080` | Port the server listens on inside the container. |
| `HOST` | `0.0.0.0` | Bind address inside the container. |
| `TRUST_PROXY` | `0` | How to find the client IP for rate limits and audit trails. `0`: use the TCP peer, ignore `X-Forwarded-For`. `1` (or `N`): that many reverse proxies sit in front. Or a comma list of trusted proxy addresses, CIDR ranges and presets (`loopback`, `private`, `linklocal`). |

### Data

| Variable | Default in the image | Meaning |
|---|---|---|
| `DATA_DIR` | `/data` | Root for the database and stored files. Mount a volume here. |
| `DATABASE_URL` | `file:${DATA_DIR}/quillsign.db` | libsql database URL. Keep the default unless you know you need otherwise. |
| `DB_AUTO_PUSH` | `0` | Leave unset. With `0`, startup applies the database migrations shipped with the release; see [Upgrading](#7-upgrading). `1` syncs tables straight from the code instead (development only). |
| `STORAGE_DRIVER` | `fs` | Stored PDFs and signature images go under `${DATA_DIR}/files`. |

### Email

| Variable | Default in the image | Meaning |
|---|---|---|
| `MAIL_DRIVER` | `smtp` | `smtp` sends real email. `console` only logs emails (testing; signers never get links). `outbox` writes them as files to `${DATA_DIR}/outbox` (development). |
| `SMTP_URL` | none | Required for `smtp`. See [section 4](#4-email-smtp). |
| `MAIL_FROM` | `Quillsign <no-reply@localhost>` | Sender of every email. Use an address your SMTP server may send from. |

### Edition and licensing

| Variable | Default in the image | Meaning |
|---|---|---|
| `QUILLSIGN_MODE` | `selfhost` | Leave as `selfhost`. (`cloud` is for the hosted service: plans, quotas, email verification before sending.) |
| `QUILLSIGN_LICENSE_KEY` | none | Enterprise license key. See [section 8](#8-enterprise-license). |
| `QUILLSIGN_DISABLE_EE` | `0` | `1` runs as Community edition even though the image contains the commercial code. |
| `ADMIN_BOOTSTRAP_TOKEN` | none | Optional fixed setup token for the first administrator (24 to 256 characters). |
| `QUILLSIGN_LICENSE_PUBLIC_KEY` | none | Development only; ignored when `NODE_ENV=production`. |

### Encryption key

| Variable | Default | Meaning |
|---|---|---|
| `QUILLSIGN_SECRET_KEY` | none | Instance key (32 bytes, base64 or 64 hex characters) that encrypts secrets Quillsign has to read back: webhook signing secrets, SIEM destination signing secrets and auth headers, SSO client secrets. Generate with `openssl rand -base64 32`. Without it, new webhooks, SIEM destinations and SSO connections cannot be saved (existing webhooks keep delivering). |
| `QUILLSIGN_SECRET_KEY_PREVIOUS` | none | Comma-separated old keys, accepted for decryption during a rotation. |
| `QUILLSIGN_SSO_SECRET_KEY` | none | The older SSO-only name, still honoured: it is the key when `QUILLSIGN_SECRET_KEY` is unset, and an accepted old key when both are set. `QUILLSIGN_SSO_SECRET_KEY_PREVIOUS` works like the variable above. |

Secrets are sealed with AES-256-GCM and bound to their database row, so a value copied to another row does not
decrypt. API responses never contain them (only a short prefix such as `whsec_AbCd`). At startup Quillsign encrypts
any secrets an older version stored in plain text; this runs every start and does nothing once they are encrypted.

- **Docker:** `docker-compose.yml` passes the three variables through; put the key in `.env` next to it.
- **Keep it separate from backups.** The key is what makes a stolen database backup useless for forging webhook
  signatures. Store it in your secrets manager, not in the data volume.
- **Rotate:** generate a new key, move the current one to `QUILLSIGN_SECRET_KEY_PREVIOUS`, recreate the container
  (`docker compose up -d`). Webhook and SIEM secrets are re-encrypted at that start, SSO client secrets at the next SSO
  sign-in. Then drop the old key.
- **Lost key:** secrets sealed with it cannot be recovered. Deliveries fail with `secret_unreadable`; rotate each
  webhook's secret (Settings > Webhooks), rotate SIEM destination secrets and re-enter their auth headers, and re-enter
  the SSO client secret.
- **Moving from `QUILLSIGN_SSO_SECRET_KEY`:** nothing to do. To switch names, set `QUILLSIGN_SECRET_KEY` to a new key
  and keep the SSO variable for a while (it is accepted as an old key), or set both to the same value.

### Document seal (PAdES)

Every completed envelope PDF and certificate of completion gets an invisible PAdES-B digital signature
(`ETSI.CAdES.detached`, SHA-256) as the last step before it is stored: signer name "Quillsign", reason
"Sealed by Quillsign: document integrity", location and contact `APP_URL`. Any change to the file after sealing
breaks it. Anyone can check a file at `POST /api/verify/seal` (PDF as the request body) and read the instance's seal
certificate and its SHA-256 fingerprint at `GET /api/verify/seal`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `QUILLSIGN_SEAL_P12` | none | Your own seal certificate and RSA private key as a PKCS#12 file: a path inside the container, or the `.p12` itself as base64. Intermediate certificates in the file are embedded in every signature. |
| `QUILLSIGN_SEAL_P12_PASSWORD` | empty | Password of that PKCS#12. |

Without `QUILLSIGN_SEAL_P12`, Quillsign generates a self-signed "Quillsign Document Seal" certificate (RSA-3072, valid
10 years) the first time it seals a document and keeps it in the database, its private key encrypted with
`QUILLSIGN_SECRET_KEY`. With neither variable set, documents complete unsealed and the server logs an error.

- **Self-signed means "validity unknown".** Adobe Acrobat and other readers show the signature as present and the
  document as unchanged, but the signer's identity as unknown, because nothing they trust issued the certificate.
  For a green check, buy a document-signing certificate from a CA on the Adobe Approved Trust List (AATL) and supply
  it with `QUILLSIGN_SEAL_P12`. The Quillsign verify page recognises its own seal either way.
- **Switching certificates** affects new documents only: files sealed earlier still verify against the certificate
  they embed, but `POST /api/verify/seal` reports them as "signed, but not by this instance". Keep the old
  fingerprint on record if you switch.
- **Do not post-process sealed files** (re-save, compress, add pages): that invalidates the seal by design.

### Limits

| Variable | Default | Meaning |
|---|---|---|
| `MAX_UPLOAD_MB` | `25` | Largest PDF a sender may upload. Keep your proxy's body limit above this. |
| `ENVELOPE_DEFAULT_EXPIRY_DAYS` | `30` | Default time signers have to sign (1 to 365). |
| `SIGNER_DOWNLOAD_DAYS` | `365` | How long signers can download the completed PDF from their link. |
| `RETENTION_WARNING_DAYS` | `30` | Days before a retention purge that the sender is emailed (0 = no warning). Community keeps documents forever; purges happen only under a plan limit or an Enterprise retention policy. |
| `RETENTION_DRY_RUN` | `0` | `1` makes the hourly retention job report what it would warn about and purge without changing anything. Instance admins can also call `POST /api/retention/run {"dryRun":true}`. |
| `SESSION_TTL_DAYS` | `30` | Sign-in session lifetime; renewed while in use. |

### Operations

| Variable | Default | Meaning |
|---|---|---|
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. Logs are JSON lines on stdout. They never contain passwords, signing tokens or document contents. |
| `RATE_LIMIT` | `on` | Cannot be turned off in production. |
| `STATE_STORE` | `memory` (`db` when `VERCEL` is set) | Where phone-signing relay pairs and rate-limit counters live. Use `db` when several server processes share one database. |
| `WEBHOOKS_ALLOW_PRIVATE` | `0` | `1` lets webhooks deliver to private and loopback addresses (for receivers on your own network). |
| `NODE_ENV` | `production` | Keep `production`. It turns on the secure defaults above. |
| `STUCK_ENVELOPE_MINUTES` | `30` | An envelope whose signers all signed this many minutes ago but that is still not completed counts as stuck. Checked every 5 minutes: each one is logged as a warning (`"event":"ops.envelope_stuck"`, with `envelopeId` and `reason`), ones completion may still retry are retried, and `/api/health` shows `"stuckEnvelopes": true`. Instance admins see counts and reasons at `GET /api/admin/health`. `gave_up` and `integrity_failed` need you: see `apps/server/src/modules/completion/README.md`. Minimum 5. |
| `ORPHAN_SWEEP_INTERVAL_HOURS` | `24` | How often the orphan file sweep runs. It removes stored files that no database row names (leftovers of crashes or failed deletes). `0` turns the schedule off; instance admins can still run `POST /api/admin/orphan-sweep {"dryRun":true}`. |
| `ORPHAN_SWEEP_GRACE_HOURS` | `24` | Files younger than this are never swept, so uploads and documents being completed are safe. Minimum 1. |
| `ORPHAN_SWEEP_DRY_RUN` | `1` | The scheduled sweep only logs what it would delete (`"event":"ops.orphan_blob"`). Check the log, then set `0` to delete. The sweep never touches a file referenced by any row (including purged ones), a file of an envelope under legal hold, or anything outside `documents/`, `completed/`, `certificates/`, `signatures/` and `templates/` (such as branding logos). If legal holds cannot be read, the run stops without deleting. |

## 4. Email (SMTP)

Quillsign sends signing invitations, reminders, completion notices (with the signed PDF attached when it
is under 10 MB), password resets and email confirmations. Without working email, signers never get their
links, so test it before sending real documents.

`SMTP_URL` formats:

| Server | `SMTP_URL` |
|---|---|
| Port 587, STARTTLS (most providers) | `smtp://USER:PASSWORD@smtp.example.com:587` |
| Port 465, implicit TLS | `smtps://USER:PASSWORD@smtp.example.com:465` |
| Relay without authentication | `smtp://relay.internal:25` |

Percent-encode reserved characters in the user name and password: `@` → `%40`, `:` → `%3A`, `/` → `%2F`,
`#` → `%23`. For example, user `sign@example.com` becomes `sign%40example.com`.

For good deliverability, send from a domain you control and publish SPF, DKIM and DMARC records for it, as
your mail provider describes. Signing invitations that land in spam are the most common support issue.

To check the setup, use "Forgot password" on the sign-in page with your own address, or send yourself an
envelope. Delivery failures show in `docker compose logs quillsign`, and on the envelope's activity
timeline as a failed email.

## 5. Reverse proxy and TLS

Run Quillsign behind a reverse proxy that terminates HTTPS. Then:

- set `APP_URL` to the `https://` address, so session cookies are marked `Secure`;
- set `TRUST_PROXY=1` (one proxy), so rate limits and audit trails record the real client IP;
- let request bodies of at least `MAX_UPLOAD_MB` (plus some margin) through.

The proxy must pass the original `Host` and add `X-Forwarded-For`. Quillsign sets its own security
headers (CSP, `X-Frame-Options`, `Referrer-Policy`, `X-Content-Type-Options`); don't override them.
Quillsign uses plain HTTP requests only, no WebSockets.

### Caddy (automatic certificates)

```caddyfile
sign.example.com {
	request_body {
		max_size 30MB
	}
	reverse_proxy 127.0.0.1:8080
}
```

### nginx

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name sign.example.com;

    ssl_certificate     /etc/letsencrypt/live/sign.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sign.example.com/privkey.pem;

    client_max_body_size 30m;

    location / {
        proxy_pass         http://127.0.0.1:8080;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}

server {
    listen 80;
    server_name sign.example.com;
    return 301 https://$host$request_uri;
}
```

If the proxy runs as another container on the same Docker network, point it at `quillsign:8080` and
remove the `ports:` mapping from `docker-compose.yml`. When the proxy's address is fixed, a list such as
`TRUST_PROXY=172.18.0.0/16` is stricter than a hop count.

## 6. Backups and restore

Everything Quillsign stores is in the data volume:

| Path in `/data` | Contents |
|---|---|
| `quillsign.db` (+ `-wal`, `-shm` while running) | Accounts, envelopes, recipients, fields, the hash-chained audit trail |
| `files/` | Uploaded PDFs, completed PDFs, certificates, signature images |

A backup is a copy of that directory. Back up the database and `files/` together. Audit hashes and
document checksums tie them to each other, so a database restored without its files (or the other way
round) fails verification.

### Simple: stop, copy, start

Consistent, and costs a few seconds of downtime. Schedule it at a quiet hour.

```sh
docker compose stop quillsign
docker run --rm -v quillsign_quillsign-data:/data:ro -v "$PWD/backups:/backup" alpine \
  tar czf "/backup/quillsign-$(date +%F-%H%M).tgz" -C /data .
docker compose start quillsign
```

The volume is named `<project>_quillsign-data`, so `quillsign_quillsign-data` with the compose file as
shipped. `docker volume ls` shows it.

### Online: snapshot the database while running

Don't copy `quillsign.db` while the server runs: a plain file copy of a live SQLite database can be
inconsistent. Take a snapshot with SQLite's `VACUUM INTO` instead, then copy the files:

```sh
docker compose exec quillsign node -e "
  require('/app/apps/server/node_modules/@libsql/client')
    .createClient({ url: 'file:/data/quillsign.db' })
    .execute(\"VACUUM INTO '/data/quillsign-snapshot.db'\")
    .then(() => console.log('snapshot written'))"
docker run --rm -v quillsign_quillsign-data:/data:ro -v "$PWD/backups:/backup" alpine \
  tar czf "/backup/quillsign-$(date +%F-%H%M).tgz" -C /data quillsign-snapshot.db files
docker compose exec quillsign rm /data/quillsign-snapshot.db
```

Take the snapshot first, then the files, as above: every file the snapshot refers to is then already on
disk. (The one exception is a draft document deleted during those seconds; senders can upload it again.)

Keep backups off the host. They contain signed contracts and personal data: encrypt them and restrict
access as you would the server itself.

### Restore

```sh
docker compose stop quillsign
docker run --rm -v quillsign_quillsign-data:/data -v "$PWD/backups:/backup:ro" alpine sh -c '
  rm -rf /data/* &&
  tar xzf /backup/quillsign-2026-12-24-0300.tgz -C /data &&
  if [ -f /data/quillsign-snapshot.db ]; then mv /data/quillsign-snapshot.db /data/quillsign.db; fi &&
  rm -f /data/quillsign.db-wal /data/quillsign.db-shm &&
  chown -R 1000:1000 /data'
docker compose start quillsign
```

Test a restore now and then, on a second machine or under another compose project name
(`docker compose -p quillsign-restore-test ...`).

**Bind mounts.** To keep the data in a host directory instead of a named volume, replace
`quillsign-data:/data` with `./data:/data` and give the directory to uid 1000 first:
`mkdir -p data && sudo chown 1000:1000 data`. Backups are then a copy of `./data`, with the same rules as
above.

## 7. Upgrading

1. **Back up** ([section 6](#6-backups-and-restore)). Each upgrade may add tables or columns.
2. Get the new version and rebuild:

   ```sh
   git pull
   docker compose build --pull
   docker compose up -d
   ```

3. Watch the start: `docker compose logs -f quillsign`. A `database migrations applied` line means the
   new version updated the tables. `docker compose ps` should show `healthy`.

At startup the server applies the database migrations shipped with the release, in order, and records
each one in the `__drizzle_migrations` table, so each runs once. A migration that fails stops the server
before it serves requests. Restore the backup, run the previous image and check the release notes.

**Upgrading from an image without migrations** (older images that set
`DB_AUTO_PUSH=1`): on the first start the server finds tables but no `__drizzle_migrations` table. It
brings the tables up to date with additive changes only (refusing, as before, any change that would lose
data), then records the baseline migration as applied. Your data stays as it is. You'll see
`adopted existing database: baseline migration marked as applied` once in the log. Remove any
`DB_AUTO_PUSH=1` you added to `.env` or your service file.

Rolling back means restoring the backup taken before the upgrade and running the previous image. Tag
your images so the previous one stays at hand, for example
`docker tag quillsign:full quillsign:before-$(date +%F)` before you build.

Signed documents stay verifiable across upgrades: certificates, audit hashes and document checksums
don't depend on the server version.

## 8. Enterprise license

The default image contains the Community edition and the commercial features (team workspaces and roles,
custom branding, bulk send and others). The commercial features stay locked, shown with an
"Enterprise" badge, until you add a license key. Licensing doesn't affect signing: Quick Sign,
envelopes, signers, certificates and audit trails are always fully available.

To enable a license:

1. Add the key, which starts with `qsl1.`, to `.env`:

   ```dotenv
   QUILLSIGN_LICENSE_KEY=qsl1.eyJsaWNlbnNlZSI6...
   ```

2. Recreate the container so it picks up the new environment: `docker compose up -d`.
3. Check the log for `license key loaded`, with the licensee and expiry date, and look at
   **Settings → Billing & plan** in the web app. Every workspace on the instance is now on the
   Enterprise plan.

How licenses behave:

- Keys are verified offline against a public key built into the server. Quillsign never contacts a
  license server and sends no usage data.
- An invalid or expired key doesn't stop the server. It runs as Community, logs the key's status at
  startup (`license key rejected` for a key that fails verification), and shows a warning to
  administrators. Data created with commercial features
  (branding, teams) is kept and comes back when a valid key is in place.
- An expiring key starts showing a renewal warning 30 days ahead. Expiry takes effect without a
  restart.
- Seats aren't enforced. When the instance has more users than the license covers, administrators see a
  warning.
- To remove a license, delete the line and run `docker compose up -d`.

## 9. Running without the commercial code

The commercial code in `ee/` is under the Quillsign Commercial License; everything else is AGPL-3.0.
You have two ways to run pure Community:

- **Switch it off at runtime**: set `QUILLSIGN_DISABLE_EE=1` and run `docker compose up -d`. The server
  logs `edition: community`. The code stays in the image but never loads. Tables created by commercial
  features are left untouched, so turning it back on later brings their data back.
- **Build an image without it**: `QUILLSIGN_EDITION=community docker compose up -d --build`, or
  `docker build --build-arg QUILLSIGN_EDITION=community -t quillsign:community .`. The `ee/` directory is
  removed before building, so neither the server nor the web app contains commercial code. Deleting
  `ee/` from your checkout gives the same result.

Both work on an existing data volume, and you can switch back and forth.

## 10. Running without Docker

Requirements: Node.js 26 and pnpm 11 (`npm install -g pnpm@11`).

```sh
pnpm install --frozen-lockfile
pnpm build                      # web app -> apps/web/dist, server bundle -> apps/server/dist
NODE_ENV=production PORT=8080 DATA_DIR=/var/lib/quillsign \
  APP_URL=https://sign.example.com SMTP_URL='smtp://user:pass@smtp.example.com:587' \
  MAIL_FROM='Example Inc. <sign@example.com>' TRUST_PROXY=1 \
  pnpm start
```

`pnpm start` also reads a `.env` file at the repository root. Run it under a service manager such as
systemd, as a dedicated user that can write only to `DATA_DIR`. Keep `apps/server/dist` and
`apps/web/dist` together inside the checkout: the server finds the web app relative to the repository
root.

## 11. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Invalid Quillsign configuration: SMTP_URL is required when MAIL_DRIVER=smtp` | Set `SMTP_URL`, or `MAIL_DRIVER=console` for a test instance. |
| The container restarts with `Invalid Quillsign configuration` | The message names the variable and the problem. Fix it in `.env` and run `docker compose up -d`. |
| `The database schema changed in a way that would lose data` | You started an image that would drop or rewrite data, often an older image on a newer database. Go back to the image that matches the database, or restore the matching backup. |
| `SQLITE_CANTOPEN` or `EACCES` under `/data` | The data directory isn't writable by uid 1000. For bind mounts: `sudo chown -R 1000:1000 ./data`. |
| Sign-in succeeds but you are signed out again on the next page | `APP_URL` is `https://` but the site is opened over plain HTTP (the session cookie is `Secure`), or the other way round. Open the exact `APP_URL` address. |
| `403 csrf_failed` on every form | The browser's origin differs from `APP_URL` (another host name, scheme or port). Set `APP_URL` to the exact public address. |
| Every user hits rate limits at once, or audit trails show the proxy's IP | Set `TRUST_PROXY` (usually `1`). |
| Uploads fail with `413` before reaching Quillsign | Raise the proxy's body limit (`client_max_body_size` / `max_size`) above `MAX_UPLOAD_MB`. |
| Signers don't receive invitations | Check `docker compose logs quillsign` for SMTP errors and the envelope's activity timeline. Check SPF/DKIM for the `MAIL_FROM` domain. |
| No `setupToken` line in the log | An administrator already exists, or `ADMIN_BOOTSTRAP_TOKEN` is set (then use that value). |
