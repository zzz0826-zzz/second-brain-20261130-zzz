import fs from 'node:fs/promises';
import path from 'node:path';
import { getStore } from '@netlify/blobs';

/**
 * Netlify Server 单实例、5 分钟缩容，SQLite 文件位于实例本地临时文件系统，
 * 缩容/重新部署即丢失。本模块把数据库文件镜像到站点级 Netlify Blob：
 *   - onStart：先 restoreDb 下载覆盖本地文件，再让调用方 createDb；
 *   - 每次写请求成功后 persistDb：WAL checkpoint(TRUNCATE) → 上传整库；
 *   - onShutdown：最后再 persistDb 冲刷一次。
 *
 * 认证自适应：
 *   1) 显式 NETLIFY_SITE_ID + NETLIFY_BLOBS_TOKEN（强一致 API 访问，优先）；
 *   2) 否则依赖 Netlify 运行时注入的 NETLIFY_BLOBS_CONTEXT（getStore 自动读取）。
 * 任一路径失败只记录状态、不影响业务响应（降级为本地库，行为等同改造前）。
 */

type BlobStore = ReturnType<typeof getStore>;

const STORE_NAME = 'second-brain-db';
const BLOB_KEY = 'app.db';

export type BlobMode = 'api-token' | 'auto-context' | 'unavailable';

export interface BlobStatus {
  mode: BlobMode;
  restored: boolean;
  syncCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

let store: BlobStore | null = null;
let storeError: string | null = null;
let mode: BlobMode = 'unavailable';
let restored = false;
let syncCount = 0;
let lastSyncAt: string | null = null;
let lastError: string | null = null;

function resolveStore(): BlobStore | null {
  if (store) return store;
  if (storeError) return null;
  const siteID = process.env.NETLIFY_SITE_ID || process.env.NETLIFY_BLOBS_SITE_ID;
  const token = process.env.NETLIFY_BLOBS_TOKEN || process.env.NETLIFY_API_TOKEN;
  try {
    if (siteID && token) {
      // 显式凭证 → API 访问模式（强一致、无 60s 漂移）
      store = getStore(STORE_NAME, { siteID, token });
      mode = 'api-token';
    } else {
      // 依赖运行时注入的 NETLIFY_BLOBS_CONTEXT
      store = getStore(STORE_NAME);
      mode = 'auto-context';
    }
  } catch (err) {
    storeError = err instanceof Error ? err.message : String(err);
    mode = 'unavailable';
    lastError = storeError;
  }
  return store;
}

export function getBlobStatus(): BlobStatus {
  return { mode, restored, syncCount, lastSyncAt, lastError };
}

async function getBuffer(s: BlobStore): Promise<ArrayBuffer | null> {
  try {
    return await s.get(BLOB_KEY, { type: 'arrayBuffer', consistency: 'strong' });
  } catch {
    // 某些上下文不支持 strong consistency，回退默认读取
    return await s.get(BLOB_KEY, { type: 'arrayBuffer' });
  }
}

export async function restoreDb(dbPath: string): Promise<void> {
  const s = resolveStore();
  if (!s) return;
  try {
    const data = await getBuffer(s);
    if (!data) {
      // 首次运行：Blob 尚无备份，保持空库交给 migrations 初始化
      lastError = null;
      return;
    }
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
    await fs.writeFile(dbPath, Buffer.from(data));
    // 清掉可能残留的 WAL/SHM，避免与新恢复的主库不一致
    await Promise.all([
      fs.rm(dbPath + '-wal', { force: true }),
      fs.rm(dbPath + '-shm', { force: true }),
    ]);
    restored = true;
    lastError = null;
  } catch (err) {
    lastError = `restore: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** better-sqlite3 只需要 pragma 方法；用结构类型避免在此引入具体依赖。 */
type DbLike = { pragma: ( sql: string ) => unknown };

async function doPersist(sqlite: DbLike, dbPath: string): Promise<void> {
  const s = resolveStore();
  if (!s) return;
  try {
    // 把 WAL 内容合并进主库并截断 WAL，确保上传的是完整单文件
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    const buf = await fs.readFile(dbPath);
    const bytes = new Uint8Array(buf);
    await s.set(BLOB_KEY, bytes.buffer, { metadata: { contentType: 'application/vnd.sqlite3' } });
    syncCount += 1;
    lastSyncAt = new Date().toISOString();
    lastError = null;
  } catch (err) {
    lastError = `persist: ${err instanceof Error ? err.message : String(err)}`;
  }
}

// 串行化上传，避免并发写请求产生竞态/覆盖
let queue: Promise<void> = Promise.resolve();

export function persistDb(sqlite: DbLike, dbPath: string): Promise<void> {
  queue = queue.then(() => doPersist(sqlite, dbPath));
  return queue;
}
