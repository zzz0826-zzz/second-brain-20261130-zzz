import { describe, expect, it } from 'vitest';
import { parseCapture } from '../src/services/capture';

const TODAY = '2026-11-30'; // 周一

describe('Capture 中文解析', () => {
  it('! 明天 交方案 #工作 → 高优先级任务 + 日期 + 标签', () => {
    const p = parseCapture('! 明天 交方案 #工作', TODAY);
    expect(p.kind).toBe('task');
    expect(p.title).toBe('交方案');
    expect(p.dueDate).toBe('2026-12-01');
    expect(p.priority).toBe('high');
    expect(p.tags).toEqual(['工作']);
  });

  it('# 开头为任务，@ 开头为带时间的待办', () => {
    expect(parseCapture('# 买牛奶', TODAY).kind).toBe('task');
    const p = parseCapture('@周五 团队会议', TODAY);
    expect(p.kind).toBe('task');
    expect(p.title).toBe('团队会议');
    expect(p.dueDate).toBe('2026-12-04');
  });

  it('口语日期：今天 / 后天 / 下周一 / 12月25日', () => {
    expect(parseCapture('今天 交周报', TODAY).dueDate).toBe(TODAY);
    expect(parseCapture('后天 体检', TODAY).dueDate).toBe('2026-12-02');
    expect(parseCapture('下周一 复盘', TODAY).dueDate).toBe('2026-12-07');
    expect(parseCapture('12月25日 生日', TODAY).dueDate).toBe('2026-12-25');
  });

  it('记忆按句意选分类，其余为记忆不是任务', () => {
    expect(parseCapture('记个想法：周末去爬山', TODAY).category).toBe('想法');
    expect(parseCapture('记得带伞', TODAY).category).toBe('备忘');
    expect(parseCapture('我偏好靠窗座位', TODAY).category).toBe('偏好');
    const plain = parseCapture('随手记一句', TODAY);
    expect(plain.kind).toBe('note');
    expect(plain.category).toBe('其他');
  });

  it('重要/加急自动置高优先级，标题不残留标记', () => {
    const p = parseCapture('加急 今晚提交报价', TODAY);
    expect(p.priority).toBe('high');
    expect(p.title).not.toContain('加急');
  });

  it('空输入不抛错，本地日期格式错误也不影响解析', () => {
    expect(() => parseCapture('', TODAY)).not.toThrow();
    expect(parseCapture('随便写点', 'bad-date').dueDate).toBeNull();
  });
});
