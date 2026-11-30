// 中文快速记录解析：纯本地规则，不调用任何 NLP / 大模型服务。
// 相对日期以调用方传入的本地今天为准（YYYY-MM-DD），避免服务端时区把"明天"算错一天。

export interface ParsedCapture {
  kind: 'task' | 'note';
  title: string;
  content: string;
  dueDate: string | null;
  priority: 'low' | 'medium' | 'high';
  category: '想法' | '备忘' | '偏好' | '其他';
  tags: string[];
  dateText: string | null;
}

const CN: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};
const WEEK: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
  '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0,
};

function cnNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  if (raw.startsWith('十')) return 10 + (CN[raw.slice(1)] ?? 0);
  if (raw.includes('十')) {
    const [a, b] = raw.split('十');
    return (CN[a ?? ''] ?? 0) * 10 + (CN[b ?? ''] ?? 0);
  }
  return CN[raw] ?? null;
}

function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function extractDate(text: string, localToday: string): { text: string; date: string | null; matched: string | null } {
  let out = text;
  let date: string | null = null;
  let matched: string | null = null;

  const relative: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, 大后天: 3 };
  for (const word of Object.keys(relative)) {
    if (out.includes(word)) {
      date = addDays(localToday, relative[word] ?? 0);
      matched = word;
      out = out.split(word).join(' ');
      break;
    }
  }

  if (!date) {
    const week = out.match(/(下下周|下星期|下周|本周|这周|星期|周|礼拜)([一二三四五六日天1-7])/);
    if (week) {
      const target = WEEK[week[2] ?? ''] ?? 1;
      const baseDay = new Date(`${localToday}T00:00:00Z`).getUTCDay();
      let delta = (target - baseDay + 7) % 7;
      if (/下周|下星期/.test(week[1] ?? '')) delta += 7;
      if (/下下周/.test(week[1] ?? '')) delta += 14;
      date = addDays(localToday, delta);
      matched = week[0] ?? null;
      out = out.replace(week[0] ?? '', ' ');
    }
  }

  if (!date) {
    const md = out.match(/(\d{1,2}|[一二三四五六七八九十]{1,3})[月/-](\d{1,2}|[一二三四五六七八九十]{1,3})[日号]?/);
    if (md) {
      const month = cnNumber(md[1] ?? '');
      const day = cnNumber(md[2] ?? '');
      if (month && day && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const year = localToday.slice(0, 4);
        const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (isValidDate(candidate)) {
          date = candidate;
          matched = md[0] ?? null;
          out = out.replace(md[0] ?? '', ' ');
        }
      }
    }
  }

  return { text: out.replace(/\s+/g, ' ').trim(), date, matched };
}

function classify(text: string): ParsedCapture['category'] {
  if (/想法|点子|灵感|idea/i.test(text)) return '想法';
  if (/备忘|提醒|记得|待查|注意/.test(text)) return '备忘';
  if (/喜欢|偏好|口味|不爱|讨厌/.test(text)) return '偏好';
  return '其他';
}

/** 解析一条快速记录。localToday 必须是前端本地日期 YYYY-MM-DD。 */
export function parseCapture(input: string, localToday: string): ParsedCapture {
  const raw = (input ?? '').trim();
  let text = raw;
  let kind: ParsedCapture['kind'] = 'note';
  let bang = false;

  if (/^[!！]\s/.test(text)) {
    // ! 开头 = 高优先级待办
    kind = 'task';
    bang = true;
    text = text.replace(/^[!！]\s*/, '');
  } else if (/^#\s/.test(text)) {
    kind = 'task';
    text = text.replace(/^#\s*/, '');
  } else if (/^@\s?/.test(text)) {
    // @ 开头 = 带时间的待办
    kind = 'task';
    text = text.replace(/^@\s*/, '');
  }

  const tags: string[] = [];
  text = text.replace(/(^|\s)#([^\s#]+)/g, (_m, before: string, tag: string) => {
    tags.push(tag);
    return before;
  });

  let priority: ParsedCapture['priority'] = 'medium';
  if (bang || /(^|\s)[!！](\s|$)/.test(text) || /重要|加急|紧急|马上|尽快/.test(text)) {
    priority = 'high';
  }
  text = text
    .replace(/(^|\s)(重要|加急|紧急|马上|尽快)\s*/g, '$1')
    .replace(/(^|\s)[!！]\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  const parsedDate = extractDate(text, localToday);
  text = parsedDate.text;

  if (!text) text = raw;
  const category = classify(text);

  return {
    kind,
    title: text.slice(0, 300),
    content: text,
    dueDate: parsedDate.date,
    priority,
    category,
    tags,
    dateText: parsedDate.matched,
  };
}
