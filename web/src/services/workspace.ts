/**
 * 工作台名称的单一来源：全站显示位都从这里取值，不允许各处拼字符串。
 * 数据来自 preferences.data.workspace，经 /api/v1/workspace 与同步协议下发。
 */
export interface WorkspaceConfig {
  name: string;
  subtitle?: string;
  emoji?: string;
}

export const DEFAULT_WORKSPACE: WorkspaceConfig = { name: '我的工作台' };
export const PRODUCT_NAME = '拾光 · 知识';

/** 名称过长时按字符截断加省略号，避免撑破侧边栏与顶栏。 */
export function displayName(cfg: WorkspaceConfig | null | undefined, max = 20): string {
  const name = (cfg?.name || DEFAULT_WORKSPACE.name).trim() || DEFAULT_WORKSPACE.name;
  const chars = Array.from(name);
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : name;
}

/** emoji 标识，带默认值。 */
export function displayEmoji(cfg: WorkspaceConfig | null | undefined): string {
  return (cfg?.emoji || '拾').slice(0, 8);
}

/**
 * document.title 组合规则：登录页用「页面名 · 工作台名」；
 * 工作台内用「页面名 · 工作台名」；未登录壳页只显示工作台名。
 */
export function pageTitle(page: string | null, cfg: WorkspaceConfig | null | undefined): string {
  const name = displayName(cfg);
  return page ? `${page} · ${name}` : name;
}

/** 应用内自称（用工作台名）。通用文案保留产品名，用 PRODUCT_NAME。 */
export function selfText(cfg: WorkspaceConfig | null | undefined, template: string): string {
  return template.replace(/\{name\}/g, displayName(cfg));
}

/** 文件名清洗：去路径穿越、Windows 非法字符、控制字符，控制长度。 */
export function safeFileName(name: string, fallback = '我的工作台'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '')
    .replace(/^[.\s]+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 20);
  return cleaned || fallback;
}

/** 导出文件名：<工作台名>-导出-<日期>.json，本地日期（UTC 存储，边界按本地时区）。 */
export function exportFileName(cfg: WorkspaceConfig | null | undefined, now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${safeFileName(displayName(cfg))}-导出-${y}${m}${d}.json`;
}
