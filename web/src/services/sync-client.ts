import { api, type ApiError } from '../api';

export interface Task {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  note: string | null;
  projectId?: string | null;
  parentId?: string | null;
  sortOrder?: number;
  recurrence?: string | null;
  completedAt?: string | null;
  tags?: string[];
  children?: string[];
  updatedAt: string;
  rev: number;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  category: string;
  noteDate: string | null;
  tags?: string[];
  links?: string[];
  updatedAt: string;
  rev: number;
}

export interface Habit {
  id: string;
  name: string;
  rule: string | null;
  target: number | null;
  updatedAt: string;
  rev: number;
}

export interface HabitCheckin {
  id: string;
  habitId: string;
  day: string;
  updatedAt: string;
  rev: number;
}

export interface AppNotification {
  id: string;
  type: string;
  payload: string | null;
  dueAt: string | null;
  readAt: string | null;
  updatedAt: string;
  rev: number;
}

export interface Conflict {
  entity: string;
  id: string;
  clientOpId: string;
  server: Record<string, unknown>;
  client: Record<string, unknown>;
  fields: string[];
  // 内容摘要：让两端差异一眼可见（标题 + 时间 + 来源设备）。
  serverSummary?: string;
  clientSummary?: string;
  device?: string;
  at?: string;
}

export interface QueueOp {
  opId: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body: unknown;
  entityId?: string;
  createdAt: number;
  retries?: number;
  lastError?: string;
}

interface SyncItem {
  entity: string;
  id: string;
  updatedAt: string;
  rev: number;
  deleted: boolean;
  data: Record<string, unknown>;
}

interface WriteResponse {
  status?: string;
  item?: Record<string, unknown> | null;
  server?: Record<string, unknown>;
  client?: Record<string, unknown>;
  fields?: string[];
}

interface ConflictBody {
  status?: string;
  server?: Record<string, unknown>;
  client?: Record<string, unknown>;
  fields?: string[];
}

interface ChangeMessage {
  type: string;
  payload: { entity?: string; action?: string; id?: string; updatedAt?: string };
}

const QUEUE_KEY = 'wb_offline_queue_v1';
const CURSOR_KEY = 'wb_sync_cursor_v1';
const BASE_KEY = 'wb_sync_base_v1';
const TASKS_KEY = 'wb_tasks_v1';
const NOTES_KEY = 'wb_notes_v1';
const HABITS_KEY = 'wb_habits_v1';
const CHECKINS_KEY = 'wb_checkins_v1';
const NOTIFICATIONS_KEY = 'wb_notifications_v1';
const PREFS_KEY = 'wb_preferences_synced_v1';

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 存储不可用时降级为纯内存，不影响本次会话
  }
}

// 与服务端 sync.encodeCursor 同格式：base64url(JSON{updatedAt,id})
function encodeCursor(updatedAt: string, id: string): string {
  return btoa(JSON.stringify({ updatedAt, id }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

type Listener = () => void;

export class SyncClient {
  tasks: Task[] = [];
  notes: Note[] = [];
  habits: Habit[] = [];
  habitCheckins: HabitCheckin[] = [];
  notifications: AppNotification[] = [];
  preferences: Record<string, unknown> = {};
  status: 'online' | 'offline' | 'syncing' | 'reconnecting' = 'online';
  lastSync: string | null = null;
  pending = 0;
  conflicts: Conflict[] = [];
  notice = '';
  /** 断线原因：'network' 表示网络断开；'ws' 表示在线但 WS 未连上，正在退避重试。 */
  pauseReason: 'none' | 'network' | 'ws' = 'none';
  /** 恢复时补齐的条数，供「另一端更新了 N 条」提示。 */
  recovered = 0;

  private queue: QueueOp[] = [];
  private cursor: string | null = null;
  private base: Record<string, { updatedAt: string; values: Record<string, unknown> }> = {};
  private ws: WebSocket | null = null;
  private retry = 1;
  private retryTimer: number | null = null;
  private pollTimer: number | null = null;
  private listeners = new Set<Listener>();

  constructor() {
    this.queue = readJson<QueueOp[]>(QUEUE_KEY, []);
    this.cursor = readJson<string | null>(CURSOR_KEY, null);
    this.base = readJson(BASE_KEY, {});
    this.tasks = readJson<Task[]>(TASKS_KEY, []);
    this.notes = readJson<Note[]>(NOTES_KEY, []);
    this.habits = readJson<Habit[]>(HABITS_KEY, []);
    this.habitCheckins = readJson<HabitCheckin[]>(CHECKINS_KEY, []);
    this.notifications = readJson<AppNotification[]>(NOTIFICATIONS_KEY, []);
    this.preferences = readJson<Record<string, unknown>>(PREFS_KEY, {});
    this.pending = this.queue.length;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    // 游标推进后下次只拉增量，必须把已对齐的任务缓存下来，刷新才不会丢历史。
    writeJson(TASKS_KEY, this.tasks);
    writeJson(NOTES_KEY, this.notes);
    writeJson(HABITS_KEY, this.habits);
    writeJson(CHECKINS_KEY, this.habitCheckins);
    writeJson(NOTIFICATIONS_KEY, this.notifications);
    for (const fn of this.listeners) fn();
  }

  private setNotice(text: string): void {
    this.notice = text;
    this.emit();
  }

  async init(): Promise<void> {
    this.bindEvents();
    this.connect();
    await this.pull();
    await this.flush();
    this.pollTimer = window.setInterval(() => void this.pull(), 30_000);
  }

  destroy(): void {
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    if (this.pollTimer) window.clearInterval(this.pollTimer);
    this.ws?.close();
    this.ws = null;
  }

  private bindEvents(): void {
    window.addEventListener('online', () => {
      this.status = 'online';
      this.connect();
      void this.flush();
      void this.pull();
      this.emit();
    });
    window.addEventListener('offline', () => {
      this.status = 'offline';
      this.ws?.close();
      this.ws = null;
      this.emit();
    });
    // 桌面端窗口失焦再聚焦：主动拉一次增量，不依赖 30s 轮询兜底。
    window.addEventListener('focus', () => {
      if (!navigator.onLine || document.hidden) return;
      void this.pull();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        // 移动端切后台主动断开 WS 省电；记录断点，回前台先补齐再重连。
        this.ws?.close();
        this.ws = null;
        this.pauseReason = 'network';
      } else {
        // 关键顺序：先用 HTTP 增量补齐断线期间的变更，再 flush 本地队列，最后才重连 WS。
        // 若先连 WS，change 广播可能与本地旧缓存交错，导致回前台仍是旧数据。
        void this.pull().then((n) => {
          this.recovered = n;
          if (n > 0) this.setNotice(`回到前台，已补齐 ${n} 条更新`);
          void this.flush().finally(() => {
            this.pauseReason = 'none';
            this.connect();
          });
        });
      }
    });
  }

  private connect(): void {
    if (this.ws || !navigator.onLine) return;
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    // 在线但 WS 尚未连上：顶栏显示「实时同步已暂停 · 正在重试」。
    if (this.status !== 'syncing') {
      this.status = 'reconnecting';
      if (this.pauseReason === 'none') this.pauseReason = 'ws';
    }
    try {
      const ws = new WebSocket(`${scheme}//${location.host}/ws`);
      this.ws = ws;
      ws.onopen = () => {
        this.retry = 1;
        this.status = 'online';
        this.pauseReason = 'none';
        this.emit();
      };
      ws.onmessage = (event) => {
        let msg: ChangeMessage;
        try {
          msg = JSON.parse(String(event.data)) as ChangeMessage;
        } catch {
          return;
        }
        if (msg.type === 'change') {
          void this.pull().then((n) => {
            if (n > 0) this.setNotice(`另一端刚更新了 ${n} 条`);
          });
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!navigator.onLine) {
          this.status = 'offline';
          this.pauseReason = 'network';
        } else {
          this.status = 'reconnecting';
          this.pauseReason = 'ws';
          const delay = Math.min(30_000, 1000 * this.retry);
          this.retry = Math.min(30, this.retry * 2);
          this.retryTimer = window.setTimeout(() => this.connect(), delay);
        }
        this.emit();
      };
    } catch {
      this.ws = null;
    }
  }

  async pull(): Promise<number> {
    if (!navigator.onLine) return 0;
    try {
      // 本地没有任务缓存时强制全量拉取，避免游标已推进但缓存丢失造成空白页。
      const hasCache = this.tasks.length || this.notes.length || this.habits.length ||
        this.habitCheckins.length || this.notifications.length;
      const since = hasCache ? (this.cursor ?? '') : '';
      const res = await api<{
        items: SyncItem[];
        nextCursor: string | null;
        serverTime: string;
      }>(`/sync?since=${encodeURIComponent(since)}&limit=200`);
      let changed = 0;
      const pendingIds = new Set(this.queue.map((q) => q.entityId).filter(Boolean));
      for (const item of res.items) {
        if (pendingIds.has(item.id)) continue;
        if (item.entity === 'task') {
          const before = this.tasks.find((t) => t.id === item.id);
          const isNew = !before || before.rev !== item.rev;
          this.applyTask(item);
          if (isNew) changed++;
        } else if (item.entity === 'note') {
          const before = this.notes.find((n) => n.id === item.id);
          const isNew = !before || before.rev !== item.rev;
          this.applyNote(item);
          if (isNew) changed++;
        } else if (item.entity === 'habit') {
          const before = this.habits.find((h) => h.id === item.id);
          const isNew = !before || before.rev !== item.rev;
          this.applyHabit(item);
          if (isNew) changed++;
        } else if (item.entity === 'habitCheckin') {
          const before = this.habitCheckins.find((c) => c.id === item.id);
          const isNew = !before || before.rev !== item.rev;
          this.applyCheckin(item);
          if (isNew) changed++;
        } else if (item.entity === 'notification') {
          const before = this.notifications.find((n) => n.id === item.id);
          const isNew = !before || before.rev !== item.rev;
          this.applyNotification(item);
          if (isNew) changed++;
        } else if (item.entity === 'preference') {
          const raw = item.data.data;
          if (typeof raw === 'string') {
            try {
              const parsed = JSON.parse(raw);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                this.preferences = parsed as Record<string, unknown>;
                if (parsed.theme) changed++;
                writeJson(PREFS_KEY, this.preferences);
              }
            } catch {
              // 忽略损坏的偏好数据
            }
          }
        }
      }
      // 服务端 nextCursor 为 null 表示本页拉完，用最后一条推进游标，
      // 否则下次仍从旧游标拉全量，"另一端更新 N 条"会虚高。
      const last = res.items[res.items.length - 1];
      this.cursor = res.nextCursor ?? (last ? encodeCursor(last.updatedAt, last.id) : this.cursor);
      writeJson(CURSOR_KEY, this.cursor);
      this.lastSync = res.serverTime;
      this.status = 'online';
      this.emit();
      return changed;
    } catch {
      this.status = navigator.onLine ? 'online' : 'offline';
      this.emit();
      return 0;
    }
  }

  private applyTask(item: SyncItem): void {
    const idx = this.tasks.findIndex((t) => t.id === item.id);
    if (item.deleted) {
      if (idx >= 0) this.tasks.splice(idx, 1);
      return;
    }
    const data = item.data;
    const task: Task = {
      id: item.id,
      title: String(data.title ?? ''),
      status: String(data.status ?? 'todo'),
      priority: String(data.priority ?? 'medium'),
      dueDate: (data.dueDate as string | null) ?? null,
      note: (data.note as string | null) ?? null,
      updatedAt: item.updatedAt,
      rev: item.rev,
    };
    if (idx >= 0) this.tasks[idx] = task;
    else this.tasks.push(task);
    this.base[item.id] = {
      updatedAt: item.updatedAt,
      values: {
        title: task.title,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate,
        note: task.note,
      },
    };
    writeJson(BASE_KEY, this.base);
  }

  private applyNote(item: SyncItem): void {
    const idx = this.notes.findIndex((n) => n.id === item.id);
    if (item.deleted) {
      if (idx >= 0) this.notes.splice(idx, 1);
      return;
    }
    const data = item.data;
    const note: Note = {
      id: item.id,
      title: String(data.title ?? ''),
      content: String(data.content ?? ''),
      category: String(data.category ?? '其他'),
      noteDate: (data.noteDate as string | null) ?? null,
      updatedAt: item.updatedAt,
      rev: item.rev,
    };
    if (idx >= 0) this.notes[idx] = note;
    else this.notes.push(note);
    this.base[item.id] = {
      updatedAt: item.updatedAt,
      values: { title: note.title, content: note.content, category: note.category, noteDate: note.noteDate },
    };
    writeJson(BASE_KEY, this.base);
  }

  private applyHabit(item: SyncItem): void {
    const idx = this.habits.findIndex((h) => h.id === item.id);
    if (item.deleted) {
      if (idx >= 0) this.habits.splice(idx, 1);
      this.habitCheckins = this.habitCheckins.filter((c) => c.habitId !== item.id);
      return;
    }
    const data = item.data;
    const habit: Habit = {
      id: item.id,
      name: String(data.name ?? ''),
      rule: (data.rule as string | null) ?? null,
      target: (data.target as number | null) ?? null,
      updatedAt: item.updatedAt,
      rev: item.rev,
    };
    if (idx >= 0) this.habits[idx] = habit;
    else this.habits.push(habit);
    this.base[item.id] = { updatedAt: item.updatedAt, values: { name: habit.name, rule: habit.rule, target: habit.target } };
    writeJson(BASE_KEY, this.base);
  }

  private applyCheckin(item: SyncItem): void {
    const idx = this.habitCheckins.findIndex((c) => c.id === item.id);
    if (item.deleted) {
      if (idx >= 0) this.habitCheckins.splice(idx, 1);
      return;
    }
    const data = item.data;
    const checkin: HabitCheckin = {
      id: item.id,
      habitId: String(data.habitId ?? ''),
      day: String(data.day ?? ''),
      updatedAt: item.updatedAt,
      rev: item.rev,
    };
    if (idx >= 0) this.habitCheckins[idx] = checkin;
    else this.habitCheckins.push(checkin);
    this.base[item.id] = { updatedAt: item.updatedAt, values: { habitId: checkin.habitId, day: checkin.day } };
    writeJson(BASE_KEY, this.base);
  }

  private applyNotification(item: SyncItem): void {
    const idx = this.notifications.findIndex((n) => n.id === item.id);
    if (item.deleted) {
      if (idx >= 0) this.notifications.splice(idx, 1);
      return;
    }
    const data = item.data;
    const notification: AppNotification = {
      id: item.id,
      type: String(data.type ?? ''),
      payload: (data.payload as string | null) ?? null,
      dueAt: (data.dueAt as string | null) ?? null,
      readAt: (data.readAt as string | null) ?? null,
      updatedAt: item.updatedAt,
      rev: item.rev,
    };
    if (idx >= 0) this.notifications[idx] = notification;
    else this.notifications.push(notification);
    this.base[item.id] = {
      updatedAt: item.updatedAt,
      values: { type: notification.type, payload: notification.payload, dueAt: notification.dueAt, readAt: notification.readAt },
    };
    writeJson(BASE_KEY, this.base);
  }

  async syncNow(): Promise<void> {
    this.status = 'syncing';
    this.emit();
    await this.flush();
    await this.pull();
  }

  async createTask(title: string, extra: Partial<Task> = {}): Promise<void> {
    const opId = uid();
    const tempId = `local-${opId}`;
    const draft: Task = {
      id: tempId,
      title,
      status: 'todo',
      priority: 'medium',
      dueDate: null,
      note: null,
      updatedAt: new Date().toISOString(),
      rev: 0,
      ...extra,
    };
    this.tasks.unshift(draft);
    this.emit();
    await this.send({
      opId,
      method: 'POST',
      path: '/tasks',
      body: {
        clientOpId: opId, title,
        status: draft.status, priority: draft.priority, dueDate: draft.dueDate,
        projectId: draft.projectId ?? null, parentId: draft.parentId ?? null,
        sortOrder: draft.sortOrder ?? 0, recurrence: draft.recurrence ?? null,
      },
      entityId: tempId,
    });
  }

  async createNote(title: string, content: string, category = '其他', noteDate: string | null = null): Promise<void> {
    const opId = uid();
    const tempId = `local-${opId}`;
    const draft: Note = {
      id: tempId, title, content, category, noteDate, updatedAt: new Date().toISOString(), rev: 0,
    };
    this.notes.unshift(draft);
    this.emit();
    await this.send({
      opId, method: 'POST', path: '/notes',
      body: { clientOpId: opId, title, content, category, noteDate },
      entityId: tempId,
    });
  }

  async updateNote(id: string, fields: Record<string, unknown>): Promise<void> {
    const opId = uid();
    const note = this.notes.find((n) => n.id === id);
    if (note) Object.assign(note, fields);
    this.emit();
    await this.send({
      opId, method: 'PATCH', path: `/notes/${encodeURIComponent(id)}`,
      body: { clientOpId: opId, base: this.base[id] ?? { updatedAt: new Date().toISOString(), values: {} }, fields },
      entityId: id,
    });
  }

  async deleteNote(id: string): Promise<void> {
    const opId = uid();
    this.notes = this.notes.filter((n) => n.id !== id);
    this.emit();
    await this.send({
      opId, method: 'DELETE', path: `/notes/${encodeURIComponent(id)}`,
      body: { clientOpId: opId }, entityId: id,
    });
  }

  async updateTask(id: string, fields: Record<string, unknown>): Promise<void> {
    const opId = uid();
    const base = this.base[id] ?? { updatedAt: new Date().toISOString(), values: {} };
    const task = this.tasks.find((t) => t.id === id);
    if (task) Object.assign(task, fields);
    this.emit();
    await this.send({
      opId,
      method: 'PATCH',
      path: `/tasks/${encodeURIComponent(id)}`,
      body: { clientOpId: opId, base, fields },
      entityId: id,
    });
  }

  async deleteTask(id: string): Promise<void> {
    const opId = uid();
    this.tasks = this.tasks.filter((t) => t.id !== id);
    this.emit();
    await this.send({
      opId,
      method: 'DELETE',
      path: `/tasks/${encodeURIComponent(id)}`,
      body: { clientOpId: opId },
      entityId: id,
    });
  }

  async createHabit(name: string, rule: string | null = null, target: number | null = null): Promise<void> {
    const opId = uid();
    const tempId = `local-${opId}`;
    this.habits.unshift({
      id: tempId, name, rule, target, updatedAt: new Date().toISOString(), rev: 0,
    });
    this.emit();
    await this.send({
      opId, method: 'POST', path: '/habits',
      body: { clientOpId: opId, name, rule, target }, entityId: tempId,
    });
  }

  async deleteHabit(id: string): Promise<void> {
    const opId = uid();
    this.habits = this.habits.filter((h) => h.id !== id);
    this.habitCheckins = this.habitCheckins.filter((c) => c.habitId !== id);
    this.emit();
    await this.send({
      opId, method: 'DELETE', path: `/habits/${encodeURIComponent(id)}`,
      body: { clientOpId: opId }, entityId: id,
    });
  }

  async toggleCheckin(habitId: string, day: string, done: boolean): Promise<void> {
    const opId = uid();
    const tempId = `local-${opId}`;
    if (done) {
      this.habitCheckins.push({
        id: tempId, habitId, day, updatedAt: new Date().toISOString(), rev: 0,
      });
    } else {
      this.habitCheckins = this.habitCheckins.filter((c) => !(c.habitId === habitId && c.day === day));
    }
    this.emit();
    await this.send({
      opId, method: 'POST',
      path: `/habits/${encodeURIComponent(habitId)}/checkin`,
      body: { clientOpId: opId, day, done }, entityId: tempId,
    });
    await this.pull();
  }

  async markNotificationRead(id: string): Promise<void> {
    const opId = uid();
    const readAt = new Date().toISOString();
    const item = this.notifications.find((n) => n.id === id);
    if (item) item.readAt = readAt;
    this.emit();
    await this.send({
      opId, method: 'PATCH', path: `/notifications/${encodeURIComponent(id)}`,
      body: {
        clientOpId: opId,
        base: this.base[id] ?? { updatedAt: new Date().toISOString(), values: {} },
        fields: { readAt },
      },
      entityId: id,
    });
  }

  /** 通用软删除：通知中心等组件按实体名删除记录，复用离线队列。 */
  async deleteEntity(entity: 'notification', id: string): Promise<void> {
    const opId = uid();
    this.notifications = this.notifications.filter((n) => n.id !== id);
    this.emit();
    await this.send({
      opId, method: 'DELETE', path: `/notifications/${encodeURIComponent(id)}`,
      body: { clientOpId: opId }, entityId: id,
    });
  }

  private replaceDraft(entityId: string, serverTask: Task): void {
    let idx = this.tasks.findIndex((t) => t.id === entityId);
    if (idx < 0) idx = this.tasks.findIndex((t) => t.id === serverTask.id);
    if (idx < 0 && this.tasks.some((t) => t.id === serverTask.id)) return;
    if (idx >= 0) this.tasks[idx] = serverTask;
    else this.tasks.push(serverTask);
    this.base[serverTask.id] = {
      updatedAt: serverTask.updatedAt,
      values: {
        title: serverTask.title,
        status: serverTask.status,
        priority: serverTask.priority,
        dueDate: serverTask.dueDate,
        note: serverTask.note,
      },
    };
    writeJson(BASE_KEY, this.base);
    this.emit();
  }

  private replaceNoteDraft(entityId: string, serverNote: Note): void {
    let idx = this.notes.findIndex((n) => n.id === entityId);
    if (idx < 0) idx = this.notes.findIndex((n) => n.id === serverNote.id);
    if (idx < 0 && this.notes.some((n) => n.id === serverNote.id)) return;
    if (idx >= 0) this.notes[idx] = serverNote;
    else this.notes.push(serverNote);
    this.emit();
  }

  private applyWriteResult(op: QueueOp, res: WriteResponse, realId?: string): void {
    const kind = op.path.includes('/checkin') ? 'checkin'
      : op.path.startsWith('/notifications') ? 'notification'
      : op.path.startsWith('/habits') ? 'habit'
      : op.path.startsWith('/notes') ? 'note'
      : 'task';

    if (res.item?.id) {
      const server = res.item as unknown as Record<string, unknown>;
      const idx = kind === 'checkin'
        ? this.habitCheckins.findIndex((c) => c.id === op.entityId)
        : kind === 'notification'
          ? this.notifications.findIndex((n) => n.id === op.entityId)
          : kind === 'habit'
            ? this.habits.findIndex((h) => h.id === op.entityId)
            : -1;
      if (idx >= 0) {
        const next = {
          ...server,
          id: String(server.id),
          updatedAt: String(server.updatedAt ?? ''),
          rev: Number(server.rev ?? 0),
        };
        if (kind === 'checkin') this.habitCheckins[idx] = next as unknown as HabitCheckin;
        else if (kind === 'notification') this.notifications[idx] = next as unknown as AppNotification;
        else if (kind === 'habit') this.habits[idx] = next as unknown as Habit;
      } else if (kind === 'note') this.replaceNoteDraft(op.entityId ?? '', res.item as unknown as Note);
      else if (kind === 'habit') this.habits.push(res.item as unknown as Habit);
      else if (kind === 'notification') this.notifications.push(res.item as unknown as AppNotification);
      else if (kind === 'checkin') this.habitCheckins.push(res.item as unknown as HabitCheckin);
      else this.replaceDraft(op.entityId ?? '', res.item as unknown as Task);
    }
    if (op.method === 'DELETE' && realId) {
      if (kind === 'note') this.notes = this.notes.filter((n) => n.id !== realId);
      else if (kind === 'habit') {
        this.habits = this.habits.filter((h) => h.id !== realId);
        this.habitCheckins = this.habitCheckins.filter((c) => c.habitId !== realId);
      } else if (kind === 'notification') this.notifications = this.notifications.filter((n) => n.id !== realId);
      else if (kind === 'checkin') this.habitCheckins = this.habitCheckins.filter((c) => c.id !== realId);
      else this.tasks = this.tasks.filter((t) => t.id !== realId);
      this.emit();
    }
  }

  private pushConflict(op: QueueOp, body: ConflictBody): void {
    const entity = op.path.includes('/checkin') ? 'habitCheckin'
      : op.path.startsWith('/notifications') ? 'notification'
      : op.path.startsWith('/habits') ? 'habit'
      : op.path.startsWith('/notes') ? 'note'
      : 'task';
    const server = body.server ?? {};
    const client = body.client ?? {};
    const summary = (v: Record<string, unknown>): string => {
      const title = String(v.title ?? v.name ?? v.content ?? '').slice(0, 40);
      const time = v.updatedAt ? String(v.updatedAt).slice(0, 16).replace('T', ' ') : '时间未知';
      return `${title || '（无标题）'} · ${time}`;
    };
    this.conflicts.push({
      entity,
      id: op.entityId ?? '',
      clientOpId: op.opId,
      server,
      client,
      fields: body.fields ?? [],
      serverSummary: summary(server),
      clientSummary: summary(client),
      // 来源设备：服务端版本来自另一设备，本地版本来自本机；具体设备名由服务端 409 响应携带时为最佳。
      device: String(server.device ?? client.device ?? '另一台设备'),
      at: new Date().toISOString(),
    });
    this.emit();
  }

  private async send(input: Omit<QueueOp, 'createdAt'>): Promise<void> {
    const op: QueueOp = { ...input, createdAt: Date.now() };
    if (!navigator.onLine) {
      this.enqueue(op);
      return;
    }
    try {
      const res = await api<WriteResponse>(op.path, {
        method: op.method,
        body: JSON.stringify(op.body),
      });
      this.applyWriteResult(op, res);
    } catch (err) {
      const body = (err as ApiError).body as ConflictBody | undefined;
      if (body?.status === 'conflict') {
        this.pushConflict(op, body);
        return;
      }
      this.enqueue(op);
    }
  }

  private enqueue(op: QueueOp): void {
    this.queue.push(op);
    this.pending = this.queue.length;
    writeJson(QUEUE_KEY, this.queue);
    this.status = 'offline';
    this.emit();
  }

  /** 离线队列明细，供界面展开查看与单独操作。返回浅拷贝，避免外部直接改内部状态。 */
  get queueItems(): ReadonlyArray<QueueOp> {
    return this.queue.map((op) => ({ ...op }));
  }

  /** 单独重试一条失败操作。成功则从队列移除，失败则记录原因。 */
  async retryOne(opId: string): Promise<void> {
    const idx = this.queue.findIndex((q) => q.opId === opId);
    if (idx < 0) return;
    const op = this.queue[idx]!;
    if (!navigator.onLine) {
      op.lastError = '当前离线，无法重试';
      this.emit();
      return;
    }
    try {
      await api<WriteResponse>(op.path, { method: op.method, body: JSON.stringify(op.body) });
      this.queue.splice(idx, 1);
      this.pending = this.queue.length;
      writeJson(QUEUE_KEY, this.queue);
      this.setNotice('该条已成功同步');
      await this.pull();
    } catch (e) {
      op.retries = (op.retries ?? 0) + 1;
      op.lastError = e instanceof Error ? e.message.slice(0, 120) : '同步失败';
      writeJson(QUEUE_KEY, this.queue);
      this.emit();
    }
  }

  /** 单独删除一条待同步操作（丢弃本地改动）。 */
  removeOne(opId: string): void {
    this.queue = this.queue.filter((q) => q.opId !== opId);
    this.pending = this.queue.length;
    writeJson(QUEUE_KEY, this.queue);
    this.emit();
  }

  async flush(): Promise<void> {
    if (!navigator.onLine || !this.queue.length) return;
    const remaining: QueueOp[] = [];
    // 离线新建的任务只有 local- 临时 id；后续更新/删除必须改用服务端返回的真实 id。
    const idMap = new Map<string, string>();
    for (const op of this.queue) {
      const realId = op.entityId && idMap.has(op.entityId) ? idMap.get(op.entityId)! : op.entityId;
      const path =
        realId && op.entityId && realId !== op.entityId
          ? op.path.replace(`/${encodeURIComponent(op.entityId)}`, `/${encodeURIComponent(realId)}`)
          : op.path;
      try {
        const res = await api<WriteResponse>(path, {
          method: op.method,
          body: JSON.stringify(op.body),
        });
        if (op.entityId?.startsWith('local-') && res.item?.id) {
          idMap.set(op.entityId, String(res.item.id));
        }
        this.applyWriteResult(op, res, realId);
      } catch (err) {
        const apiErr = err as ApiError;
        const body = apiErr.body as ConflictBody | undefined;
        if (body?.status === 'conflict') {
          this.pushConflict(op, body);
          continue;
        }
        // 目标已被另一端删除，本地已无对应记录：视为完成，不再无限重试
        if (apiErr.status === 404 && op.method !== 'POST') continue;
        if (apiErr.status === 429) this.setNotice('已达配额上限，剩余操作保留在本地');
        remaining.push(op);
      }
    }
    this.queue = remaining;
    this.pending = remaining.length;
    writeJson(QUEUE_KEY, this.queue);
    this.emit();
    await this.pull();
  }

  async resolveConflict(index: number, choice: 'server' | 'client'): Promise<void> {
    const conflict = this.conflicts[index];
    if (!conflict) return;
    try {
      await api('/sync/resolve', {
        method: 'POST',
        body: JSON.stringify({
          entity: conflict.entity,
          id: conflict.id,
          clientOpId: conflict.clientOpId,
          choice,
          fields: choice === 'client' ? conflict.client : undefined,
        }),
      });
      this.conflicts.splice(index, 1);
      this.emit();
      await this.pull();
    } catch (e) {
      this.setNotice(e instanceof Error ? e.message : '冲突处理失败');
    }
  }
}

export const syncClient = new SyncClient();
