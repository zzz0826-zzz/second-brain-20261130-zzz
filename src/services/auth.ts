import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Config } from '../config';
import type { AppDb } from '../db/client';
import { auditLogs, invites, loginAttempts, sessions, users } from '../db/schema';
import type { SessionRow, UserRow } from '../db/schema';
import { AppError, Errors } from '../plugins/error';
import { hashPassword, newId, newToken, sha256, verifyPassword } from './crypto';
import { createEmailProvider } from './email';

const SESSION_TTL_SEC = 30 * 24 * 3600;

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
}

export interface RegisterInput {
  email: string;
  nickname: string;
  password: string;
  inviteCode?: string;
}

export interface LoginInput {
  email: string;
  password: string;
  ip: string;
  device?: string;
  userAgent?: string;
}

export interface LoginResult {
  user: UserRow;
  token: string;
  expiresAt: string;
}

export function publicUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    status: user.status,
    createdAt: user.createdAt,
  };
}

function audit(
  db: AppDb,
  userId: string | null,
  action: string,
  target: string | null,
  ip: string | null,
  detail?: string
): void {
  db.insert(auditLogs)
    .values({ id: newId(), userId, action, target, ip, detail: detail ?? null, createdAt: new Date().toISOString() })
    .run();
}

function lowerEq(column: unknown, value: string) {
  return sql`lower(${column}) = ${value}`;
}

export async function register(input: RegisterInput, deps: { db: AppDb; config: Config }): Promise<UserRow> {
  const { db, config } = deps;
  const email = input.email.trim().toLowerCase();
  const nickname = input.nickname.trim();

  let usedInvite: string | null = null;
  if (config.INVITE_ONLY) {
    const code = input.inviteCode?.trim();
    if (!code) throw new AppError('INVITE_REQUIRED', 403, '当前仅允许邀请码注册');
    const envCodes = config.INVITE_CODES.split(',').map((c) => c.trim()).filter(Boolean);
    const invite = db.select().from(invites).where(eq(invites.code, code)).get();
    const valid = envCodes.includes(code) || (!!invite && invite.uses < invite.maxUses);
    if (!valid) throw new AppError('INVITE_INVALID', 403, '邀请码无效或已用完');
    // env 邀请码不需要落 invites 表；表中邀请码需要计数
    usedInvite = invite ? code : null;
  }

  const existing = db.select().from(users).where(lowerEq(users.email, email)).get();
  if (existing) throw new AppError('EMAIL_EXISTS', 409, '邮箱已注册');

  const now = new Date().toISOString();
  const passwordHash = await hashPassword(input.password, config);
  const user: UserRow = {
    id: newId(),
    email,
    nickname,
    passwordHash,
    status: 'active',
    deleteRequestedAt: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  db.transaction((tx) => {
    tx.insert(users).values(user).run();
    if (usedInvite) {
      tx.update(invites)
        .set({ uses: sql`${invites.uses} + 1`, usedAt: now, usedBy: user.id })
        .where(eq(invites.code, usedInvite))
        .run();
    }
    tx.insert(auditLogs)
      .values({ id: newId(), userId: user.id, action: 'auth.register', target: email, ip: null, detail: null, createdAt: now })
      .run();
  });

  await createEmailProvider().sendVerification({ email, nickname, token: newToken() });
  return user;
}

export async function login(input: LoginInput, deps: { db: AppDb; config: Config }): Promise<LoginResult> {
  const { db, config } = deps;
  const email = input.email.trim().toLowerCase();
  const ip = input.ip || 'unknown';
  const nowIso = new Date().toISOString();

  const attempt = db
    .select()
    .from(loginAttempts)
    .where(and(eq(loginAttempts.ip, ip), lowerEq(loginAttempts.email, email)))
    .get();

  if (attempt?.lockedUntil && new Date(attempt.lockedUntil).getTime() > Date.now()) {
    throw new AppError('ACCOUNT_LOCKED', 423, '登录失败次数过多，请稍后再试', {
      lockedUntil: attempt.lockedUntil,
    });
  }

  const user = db
    .select()
    .from(users)
    .where(and(lowerEq(users.email, email), isNull(users.deletedAt)))
    .get();
  const passwordOk = user ? await verifyPassword(user.passwordHash, input.password) : false;

  if (!user || !passwordOk || user.status !== 'active') {
    const fails = (attempt?.fails ?? 0) + 1;
    const lockedUntil =
      fails >= config.LOGIN_MAX_FAILS
        ? new Date(Date.now() + config.LOGIN_LOCK_MINUTES * 60_000).toISOString()
        : null;
    if (attempt) {
      db.update(loginAttempts)
        .set({ fails, lockedUntil, userId: user?.id ?? null, updatedAt: nowIso })
        .where(eq(loginAttempts.id, attempt.id))
        .run();
    } else {
      db.insert(loginAttempts)
        .values({ id: newId(), userId: user?.id ?? null, ip, email, fails, lockedUntil, updatedAt: nowIso })
        .run();
    }
    audit(db, user?.id ?? null, 'auth.login_failed', email, ip, `fails=${fails}`);
    throw new AppError('INVALID_CREDENTIALS', 401, '邮箱或密码错误');
  }

  if (attempt) {
    db.update(loginAttempts)
      .set({ fails: 0, lockedUntil: null, updatedAt: nowIso })
      .where(eq(loginAttempts.id, attempt.id))
      .run();
  }

  const token = newToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SEC * 1000).toISOString();
  const session: SessionRow = {
    id: newId(),
    userId: user.id,
    tokenHash: sha256(token),
    device: input.device ?? null,
    userAgent: input.userAgent ?? null,
    ip,
    createdAt: nowIso,
    lastSeenAt: nowIso,
    expiresAt,
    revokedAt: null,
  };
  db.insert(sessions).values(session).run();
  audit(db, user.id, 'auth.login', email, ip);
  return { user, token, expiresAt };
}

export function resolveSession(db: AppDb, token: string): AuthContext | null {
  const session = db.select().from(sessions).where(eq(sessions.tokenHash, sha256(token))).get();
  if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) return null;
  const user = db.select().from(users).where(eq(users.id, session.userId)).get();
  if (!user || user.status !== 'active' || user.deletedAt) return null;
  db.update(sessions)
    .set({ lastSeenAt: new Date().toISOString() })
    .where(eq(sessions.id, session.id))
    .run();
  return { user, session };
}

export function revokeSession(db: AppDb, userId: string, sessionId: string, ip: string | null): void {
  const row = db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .get();
  if (!row) throw Errors.notFound();
  db.update(sessions).set({ revokedAt: new Date().toISOString() }).where(eq(sessions.id, sessionId)).run();
  audit(db, userId, 'auth.session_revoked', sessionId, ip);
}

export function revokeOtherSessions(db: AppDb, userId: string, currentId: string, ip: string | null): number {
  const now = new Date().toISOString();
  const result = db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), sql`${sessions.id} <> ${currentId}`, isNull(sessions.revokedAt)))
    .run();
  audit(db, userId, 'auth.sessions_revoked_others', currentId, ip, `count=${result.changes}`);
  return result.changes;
}

export function listSessions(db: AppDb, userId: string) {
  const now = new Date().toISOString();
  return db
    .select({
      id: sessions.id,
      device: sessions.device,
      userAgent: sessions.userAgent,
      ip: sessions.ip,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), sql`${sessions.expiresAt} > ${now}`))
    .orderBy(sql`${sessions.lastSeenAt} DESC`)
    .all();
}

export async function changePassword(
  db: AppDb,
  config: Config,
  user: UserRow,
  currentId: string,
  oldPassword: string,
  newPassword: string,
  ip: string | null
): Promise<void> {
  if (!(await verifyPassword(user.passwordHash, oldPassword))) {
    throw new AppError('OLD_PASSWORD_WRONG', 400, '当前密码不正确');
  }
  if (oldPassword === newPassword) {
    throw new AppError('PASSWORD_UNCHANGED', 400, '新密码不能与当前密码相同');
  }
  const passwordHash = await hashPassword(newPassword, config);
  const now = new Date().toISOString();
  db.transaction((tx) => {
    tx.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, user.id)).run();
    tx.update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, user.id), sql`${sessions.id} <> ${currentId}`, isNull(sessions.revokedAt)))
      .run();
    tx.insert(auditLogs)
      .values({ id: newId(), userId: user.id, action: 'auth.password_changed', target: null, ip, detail: null, createdAt: now })
      .run();
  });
}

export function requestAccountDeletion(
  db: AppDb,
  user: UserRow,
  confirmWord: string,
  ip: string | null
): void {
  if (confirmWord !== 'DELETE') {
    throw new AppError('CONFIRM_WORD_MISMATCH', 400, '确认词不正确');
  }
  const now = new Date().toISOString();
  db.transaction((tx) => {
    tx.update(users)
      .set({ status: 'deleting', deleteRequestedAt: now, deletedAt: now, updatedAt: now })
      .where(eq(users.id, user.id))
      .run();
    tx.update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
      .run();
    tx.insert(auditLogs)
      .values({ id: newId(), userId: user.id, action: 'auth.account_delete_requested', target: user.email, ip, detail: null, createdAt: now })
      .run();
  });
}

export function inviteStatus(config: Config) {
  return {
    inviteOnly: config.INVITE_ONLY,
    emailVerificationEnabled: createEmailProvider().verificationEnabled,
  };
}
