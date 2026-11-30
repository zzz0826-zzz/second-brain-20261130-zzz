// 前端本地解析：与后端 parseCapture 同规则，用于离线预览与离线草稿。
export interface Parsed {
  kind: 'task' | 'note';
  title: string;
  dueDate: string | null;
  priority: 'low' | 'medium' | 'high';
  category: '想法' | '备忘' | '偏好' | '其他';
  tags: string[];
}

const WEEK: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parse(text: string, today = localToday()): Parsed {
  let out = text.trim();
  let kind: Parsed['kind'] = 'note';
  let priority: Parsed['priority'] = 'medium';
  if (/^[!！]\s/.test(out)) { kind = 'task'; priority = 'high'; out = out.replace(/^[!！]\s*/, ''); }
  else if (/^#\s/.test(out)) { kind = 'task'; out = out.replace(/^#\s*/, ''); }
  else if (/^@\s?/.test(out)) { kind = 'task'; out = out.replace(/^@\s*/, ''); }

  const tags: string[] = [];
  out = out.replace(/(^|\s)#([^\s#]+)/g, (_m, before: string, tag: string) => { tags.push(tag); return before; });
  if (/重要|加急|紧急|马上|尽快/.test(out)) priority = 'high';
  out = out.replace(/(^|\s)(重要|加急|紧急|马上|尽快)\s*/g, '$1').replace(/\s+/g, ' ').trim();

  let dueDate: string | null = null;
  const rel: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, 大后天: 3 };
  for (const word of Object.keys(rel)) {
    if (out.includes(word)) { dueDate = addDays(today, rel[word] ?? 0); out = out.split(word).join(' '); break; }
  }
  if (!dueDate) {
    const week = out.match(/(下星期|下周|星期|周|礼拜)([一二三四五六日天])/);
    if (week) {
      const target = WEEK[week[2] ?? ''] ?? 1;
      const baseDay = new Date(`${today}T00:00:00Z`).getUTCDay();
      let delta = (target - baseDay + 7) % 7;
      if (/下周|下星期/.test(week[1] ?? '')) delta += 7;
      dueDate = addDays(today, delta);
      out = out.replace(week[0] ?? '', ' ');
    }
  }
  if (!dueDate) {
    const md = out.match(/(\d{1,2})月(\d{1,2})[日号]?/);
    if (md) {
      const m = Number(md[1]), d = Number(md[2]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        dueDate = `${today.slice(0, 4)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        out = out.replace(md[0] ?? '', ' ');
      }
    }
  }
  out = out.replace(/\s+/g, ' ').trim() || text.trim();
  let category: Parsed['category'] = '其他';
  if (/想法|点子|灵感|idea/i.test(out)) category = '想法';
  else if (/备忘|提醒|记得|待查|注意/.test(out)) category = '备忘';
  else if (/喜欢|偏好|口味|不爱|讨厌/.test(out)) category = '偏好';
  return { kind, title: out.slice(0, 300), dueDate, priority, category, tags };
}
