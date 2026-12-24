-- Swarm coordination board. Agents read this instead of messaging each other.
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS agents (
  name        TEXT PRIMARY KEY,          -- e.g. 'backend-envelopes'
  department  TEXT NOT NULL,             -- executive|planning|design|frontend|backend|core|platform|review|qa
  focus       TEXT,                      -- one line: what this agent is doing right now
  status      TEXT NOT NULL DEFAULT 'active', -- active|idle|done
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  department       TEXT NOT NULL,
  title            TEXT NOT NULL,
  description      TEXT,
  expected_outcome TEXT,                 -- what "done" looks like, so others can build on it before it lands
  status           TEXT NOT NULL DEFAULT 'todo', -- todo|in_progress|blocked|review|done|wontfix
  priority         INTEGER NOT NULL DEFAULT 2,   -- 0=critical 1=high 2=normal 3=low
  tier             TEXT NOT NULL DEFAULT 'community', -- community (open source) | commercial
  assignee         TEXT,                 -- agent name
  created_by       TEXT NOT NULL,
  depends_on       TEXT,                 -- comma-separated task ids
  files            TEXT,                 -- paths touched / owned
  outcome          TEXT,                 -- what actually happened (fill when done)
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  author     TEXT NOT NULL,
  department TEXT NOT NULL,
  task_id    INTEGER REFERENCES tasks(id),
  kind       TEXT NOT NULL DEFAULT 'update', -- update|decision|question|answer|blocker|handoff|bug
  audience   TEXT,                       -- department or agent name, NULL = everyone
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Binding decisions (architecture, product, API contracts). Read before building.
CREATE TABLE IF NOT EXISTS decisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  topic      TEXT NOT NULL,
  decision   TEXT NOT NULL,
  rationale  TEXT,
  author     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Mutual exclusion for shared resources (e.g. 'pnpm-install', 'root-config').
-- Acquire: INSERT INTO locks(name, holder) VALUES ('pnpm-install','me');  -- fails if held
-- Release: DELETE FROM locks WHERE name='pnpm-install' AND holder='me';
CREATE TABLE IF NOT EXISTS locks (
  name       TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  acquired_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS screenshots (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  path       TEXT NOT NULL,              -- absolute path under .swarm/screenshots
  caption    TEXT NOT NULL,
  author     TEXT NOT NULL,
  task_id    INTEGER REFERENCES tasks(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE VIEW IF NOT EXISTS open_tasks AS
  SELECT id, priority, department, tier, status, assignee, title, depends_on
  FROM tasks WHERE status NOT IN ('done','wontfix') ORDER BY priority, id;

CREATE VIEW IF NOT EXISTS feed AS
  SELECT created_at, author, kind, task_id, audience, body FROM messages ORDER BY id DESC LIMIT 40;
