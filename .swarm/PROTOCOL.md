# Swarm protocol

Quillsign is built by a team of agents in departments. You don't message each
other directly. The **board** (`.swarm/board.db`, SQLite) is the single source
of truth for what's going on. Use the helper `.swarm/board` (run from repo root).

## Every agent, every time
1. **On start**: register and read the room.
   `.swarm/board sql "INSERT OR REPLACE INTO agents(name,department,focus) VALUES('<you>','<dept>','<focus>')"`
   then read `.swarm/board decisions`, `.swarm/board tasks`, `.swarm/board feed`.
   Read `docs/` (PRODUCT.md, ARCHITECTURE.md, DESIGN.md) if they exist.
2. **Pick work** from tasks for your department; `.swarm/board claim <id> <you>` (prints 1 if it's yours).
   Respect `depends_on`. If a dependency isn't done, build against its `expected_outcome`.
3. **While working**, post short updates: `.swarm/board post <you> <dept> update "<what changed>" <task_id>`.
   Decisions that bind others (an API shape, a table, a component name) go in `decisions` too.
4. **Blocked or need something from another department?** Create a task for them
   (with `expected_outcome`) and post a `blocker`/`question` message with `audience`.
5. **Finish**: set `status='done'`, write `outcome` (what exists now, where, how to use it).
   Found a bug outside your area? Create a task (`kind` bug message + task) for the owner.
6. **Shared resources**: `pnpm install/add` and edits to root config files
   (root package.json, pnpm-workspace.yaml, tsconfig.base.json) need a lock:
   `.swarm/board lock pnpm <you>` ... `.swarm/board unlock pnpm <you>`.
7. **Screenshots**: save to `.swarm/screenshots/<NN>-<slug>.png` and record them in
   the `screenshots` table with a caption.
8. Never commit with git; the coordinator commits between phases.
   Never delete or overwrite another department's files wholesale. Re-read a shared
   file right before you edit it, and keep edits to it surgical.

## Ownership (default)
- apps/web/src/features/<feature>/  → the frontend agent assigned to that feature
- apps/web/src/app (router, shell)  → frontend-shell
- apps/server/src/modules/<module>/ → the backend agent assigned to that module
- packages/core                     → core
- ee/                               → whoever builds that commercial feature
- docs/                             → executive / planning / design
