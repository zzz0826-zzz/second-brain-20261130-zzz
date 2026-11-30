export interface LayoutConfig {
  order: string[];
  hidden: string[];
}

export interface ModuleMeta {
  id: string;
  label: string;
  emoji: string;
}

export const DEFAULT_LAYOUT: LayoutConfig = {
  order: ['account', 'capture', 'sync', 'today', 'tasks', 'sessions', 'security', 'data'],
  hidden: [],
};

/** 归一化：过滤未知 id、补齐缺失模块、去重，保证渲染永远有完整模块集合。 */
export function normalizeLayout(raw: unknown): LayoutConfig {
  const defaults = { order: [...DEFAULT_LAYOUT.order], hidden: [] as string[] };
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as { order?: unknown; hidden?: unknown };
  const known = new Set(DEFAULT_LAYOUT.order);
  const order = Array.isArray(obj.order)
    ? obj.order.filter((x): x is string => typeof x === 'string' && known.has(x))
    : [];
  const unique = [...new Set(order)];
  for (const id of DEFAULT_LAYOUT.order) if (!unique.includes(id)) unique.push(id);
  const hidden = Array.isArray(obj.hidden)
    ? [...new Set(obj.hidden.filter((x): x is string => typeof x === 'string' && known.has(x)))]
    : [];
  return { order: unique, hidden };
}

export function isVisible(cfg: LayoutConfig, id: string): boolean {
  return !cfg.hidden.includes(id);
}
