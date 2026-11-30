-- S2 同步公共列与业务表（PostgreSQL 对应版本）

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'medium',
  due_date DATE,
  note TEXT,
  project_id TEXT,
  parent_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  recurrence TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1,
  client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS tasks_op_uq ON tasks(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS tasks_sync_idx ON tasks(user_id, updated_at, id);
CREATE INDEX IF NOT EXISTS tasks_due_idx ON tasks(user_id, due_date);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '其他',
  note_date DATE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1,
  client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS notes_op_uq ON notes(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS notes_sync_idx ON notes(user_id, updated_at, id);
CREATE INDEX IF NOT EXISTS notes_category_idx ON notes(user_id, category);

CREATE TABLE IF NOT EXISTS preferences (
  user_id TEXT NOT NULL PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '{}',
  scope TEXT NOT NULL DEFAULT 'sync',
  id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1,
  client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS preferences_op_uq ON preferences(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS preferences_sync_idx ON preferences(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
  emoji TEXT, description TEXT,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS projects_op_uq ON projects(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS projects_sync_idx ON projects(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, color TEXT,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS tags_op_uq ON tags(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS tags_sync_idx ON tags(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS task_tags (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, task_id TEXT NOT NULL, tag_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS task_tags_op_uq ON task_tags(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS task_tags_sync_idx ON task_tags(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS note_tags (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, note_id TEXT NOT NULL, tag_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS note_tags_op_uq ON note_tags(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS note_tags_sync_idx ON note_tags(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS habits (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, rule TEXT, target INTEGER,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS habits_op_uq ON habits(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS habits_sync_idx ON habits(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS habit_checkins (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, habit_id TEXT NOT NULL, day DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS habit_checkins_op_uq ON habit_checkins(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS habit_checkins_sync_idx ON habit_checkins(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS pomodoros (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, task_id TEXT, started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ, duration_sec INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pomodoros_op_uq ON pomodoros(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS pomodoros_sync_idx ON pomodoros(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, owner_type TEXT NOT NULL, owner_id TEXT NOT NULL,
  path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS attachments_op_uq ON attachments(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS attachments_sync_idx ON attachments(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, emoji TEXT, layout TEXT,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_op_uq ON workspaces(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS workspaces_sync_idx ON workspaces(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, payload TEXT,
  due_at TIMESTAMPTZ, read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL, deleted_at TIMESTAMPTZ,
  rev INTEGER NOT NULL DEFAULT 1, client_op_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_op_uq ON notifications(user_id, client_op_id);
CREATE INDEX IF NOT EXISTS notifications_sync_idx ON notifications(user_id, updated_at, id);

CREATE TABLE IF NOT EXISTS op_dedup (
  user_id TEXT NOT NULL,
  client_op_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  result TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, client_op_id)
);
