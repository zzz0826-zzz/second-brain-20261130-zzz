import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  nickname: text('nickname').notNull(),
  passwordHash: text('password_hash').notNull(),
  status: text('status').notNull().default('active'),
  deleteRequestedAt: text('delete_requested_at'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  device: text('device'),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
}, (t) => [
  index('sessions_user_idx').on(t.userId),
]);

export const loginAttempts = sqliteTable('login_attempts', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  ip: text('ip').notNull(),
  email: text('email').notNull(),
  fails: integer('fails').notNull().default(0),
  lockedUntil: text('locked_until'),
  updatedAt: text('updated_at').notNull(),
});

export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  action: text('action').notNull(),
  target: text('target'),
  ip: text('ip'),
  detail: text('detail'),
  createdAt: text('created_at').notNull(),
});

export const invites = sqliteTable('invites', {
  code: text('code').primaryKey(),
  maxUses: integer('max_uses').notNull().default(1),
  uses: integer('uses').notNull().default(0),
  createdAt: text('created_at').notNull(),
  usedAt: text('used_at'),
  usedBy: text('used_by'),
});

export const schemaMigrations = sqliteTable('schema_migrations', {
  name: text('name').primaryKey(),
  appliedAt: text('applied_at').notNull(),
});

export const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  title: text('title').notNull(),
  status: text('status').notNull().default('todo'),
  priority: text('priority').notNull().default('medium'),
  dueDate: text('due_date'),
  note: text('note'),
  projectId: text('project_id'),
  parentId: text('parent_id'),
  sortOrder: integer('sort_order').notNull().default(0),
  recurrence: text('recurrence'),
  completedAt: text('completed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
  rev: integer('rev').notNull().default(1),
  clientOpId: text('client_op_id').notNull(),
}, (t) => [
  uniqueIndex('tasks_op_uq').on(t.userId, t.clientOpId),
  index('tasks_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  title: text('title').notNull(),
  content: text('content').notNull().default(''),
  category: text('category').notNull().default('其他'),
  noteDate: text('note_date'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
  rev: integer('rev').notNull().default(1),
  clientOpId: text('client_op_id').notNull(),
}, (t) => [
  uniqueIndex('notes_op_uq').on(t.userId, t.clientOpId),
  index('notes_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const preferences = sqliteTable('preferences', {
  userId: text('user_id').primaryKey(),
  data: text('data').notNull().default('{}'),
  scope: text('scope').notNull().default('sync'),
  id: text('id').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
  rev: integer('rev').notNull().default(1),
  clientOpId: text('client_op_id').notNull(),
}, (t) => [
  uniqueIndex('preferences_op_uq').on(t.userId, t.clientOpId),
  index('preferences_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

// 以下表在 0001_sync.sql 已建，此处补 Drizzle 定义供 S3 业务使用。
function syncColumns() {
  return {
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    rev: integer('rev').notNull().default(1),
    clientOpId: text('client_op_id').notNull(),
  };
}

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  emoji: text('emoji'),
  description: text('description'),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('projects_op_uq').on(t.userId, t.clientOpId),
  index('projects_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  color: text('color'),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('tags_op_uq').on(t.userId, t.clientOpId),
  index('tags_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const taskTags = sqliteTable('task_tags', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  taskId: text('task_id').notNull(),
  tagId: text('tag_id').notNull(),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('task_tags_op_uq').on(t.userId, t.clientOpId),
  index('task_tags_sync_idx').on(t.userId, t.updatedAt, t.id),
  index('task_tags_task_idx').on(t.userId, t.taskId),
]);

export const noteTags = sqliteTable('note_tags', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  noteId: text('note_id').notNull(),
  tagId: text('tag_id').notNull(),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('note_tags_op_uq').on(t.userId, t.clientOpId),
  index('note_tags_sync_idx').on(t.userId, t.updatedAt, t.id),
  index('note_tags_note_idx').on(t.userId, t.noteId),
]);

export const pomodoros = sqliteTable('pomodoros', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  taskId: text('task_id'),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at'),
  durationSec: integer('duration_sec').notNull().default(0),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('pomodoros_op_uq').on(t.userId, t.clientOpId),
  index('pomodoros_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const habits = sqliteTable('habits', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  rule: text('rule'),
  target: integer('target'),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('habits_op_uq').on(t.userId, t.clientOpId),
  index('habits_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const habitCheckins = sqliteTable('habit_checkins', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  habitId: text('habit_id').notNull(),
  day: text('day').notNull(),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('habit_checkins_op_uq').on(t.userId, t.clientOpId),
  uniqueIndex('habit_checkins_day_uq').on(t.userId, t.habitId, t.day),
  index('habit_checkins_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

export const notifications = sqliteTable('notifications', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  type: text('type').notNull(),
  payload: text('payload'),
  dueAt: text('due_at'),
  readAt: text('read_at'),
  ...syncColumns(),
}, (t) => [
  uniqueIndex('notifications_op_uq').on(t.userId, t.clientOpId),
  index('notifications_sync_idx').on(t.userId, t.updatedAt, t.id),
]);

// 0003_pair：手机配对 token。token 明文只返回一次，库里只存 sha256 哈希。
// 配对只标记「来自同一台设备配」，不改变数据归属：数据仍严格按各账号 user_id 隔离。
export const pairTokens = sqliteTable('pair_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),          // 签发者（PC 端账号）
  tokenHash: text('token_hash').notNull(),
  device: text('device'),                      // 签发设备标识（PC）
  pairedDevice: text('paired_device'),         // 配对设备标识（手机）
  pairedUserId: text('paired_user_id'),        // 使用 token 的账号（可与签发者不同）
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
  usedAt: text('used_at'),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
}, (t) => [
  uniqueIndex('pair_tokens_hash_uq').on(t.tokenHash),
  index('pair_tokens_user_idx').on(t.userId, t.createdAt),
]);

export const opDedup = sqliteTable('op_dedup', {
  userId: text('user_id').notNull(),
  clientOpId: text('client_op_id').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  action: text('action').notNull(),
  result: text('result'),
  createdAt: text('created_at').notNull(),
}, (t) => [uniqueIndex('op_dedup_pk').on(t.userId, t.clientOpId)]);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
