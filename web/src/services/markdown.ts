// 轻量 Markdown 预览：先转义 HTML，再白名单替换。不渲染原始 HTML，不走外部 sanitize 服务。
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderMarkdown(value: string): string {
  const escaped = escapeHtml(value ?? '');
  const lines = escaped.split('\n');
  const out: string[] = [];
  let list = false;
  for (const line of lines) {
    if (/^\s*[-*]\s+/.test(line)) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li>${line.replace(/^\s*[-*]\s+/, '')}</li>`);
      continue;
    }
    if (list) { out.push('</ul>'); list = false; }
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      const level = (heading[1] ?? '#').length;
      out.push(`<h${level}>${heading[2] ?? ''}</h${level}>`);
      continue;
    }
    out.push(`<p>${line}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('')
    .replace(/\[\[([^\]]+)\]\]/g, '<span class="wikilink">[[$1]]</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}
