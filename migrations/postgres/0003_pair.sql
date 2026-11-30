-- 0003 手机配对 token（一次性、短有效期、绑定签发用户）
-- 与 SQLite 版逐列一致；时间列为 TEXT（ISO-8601），不使用任何 SQLite 专有语法。

CREATE TABLE IF NOT EXISTS pair_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  device TEXT,
  paired_device TEXT,
  paired_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  used_at TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS pair_tokens_hash_uq ON pair_tokens(token_hash);
CREATE INDEX IF NOT EXISTS pair_tokens_user_idx ON pair_tokens(user_id, created_at);

-- 手动回滚（down）：
--   DROP INDEX IF EXISTS pair_tokens_user_idx;
--   DROP INDEX IF EXISTS pair_tokens_hash_uq;
--   DROP TABLE IF EXISTS pair_tokens;
--   DELETE FROM schema_migrations WHERE name = '0003_pair.sql';
-- 回滚前请先备份数据库。
