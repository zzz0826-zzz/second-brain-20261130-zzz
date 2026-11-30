-- S4 今日聚合 / 习惯打卡 / 通知
-- 习惯表与打卡表已在 0001_sync.sql 建好，这里补业务唯一约束与检索索引。
-- 唯一约束只覆盖未删除记录：撤销打卡后允许同一天重新打卡。

DROP INDEX IF EXISTS habit_checkins_day_uq;
CREATE UNIQUE INDEX IF NOT EXISTS habit_checkins_day_uq
  ON habit_checkins(user_id, habit_id, day) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS habit_checkins_day_idx
  ON habit_checkins(user_id, day);

CREATE INDEX IF NOT EXISTS notifications_due_idx
  ON notifications(user_id, due_at);
