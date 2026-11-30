-- 0003 手机配对 token（一次性、短有效期、绑定签发用户）
-- token 明文只在签发接口返回一次，库里只存 sha256 哈希。
-- 本表只使用通用 SQL（TEXT 存 ISO-8601 时间、CREATE ... IF NOT EXISTS、普通索引），
-- 不使用 SQLite 专有语法，字段与 Postgres 版逐列一致，便于将来切换方言。
-- 配对只记录标记与引导关系：数据归属仍严格按各账号 user_id 隔离，配对不产生跨账号可见性。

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

-- 手动回滚（down）——本迁移无自动 down，按以下顺序在 SQLite 上执行：
--   DROP INDEX IF EXISTS pair_tokens_user_idx;
--   DROP INDEX IF EXISTS pair_tokens_hash_uq;
--   DROP TABLE IF EXISTS pair_tokens;
--   DELETE FROM schema_migrations WHERE name = '0003_pair.sql';
-- 回滚前请先备份：npm run backup
