import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildQrMatrix } from '../web/src/services/qrcode';

// 纠错级别 M 的标准格式信息（ISO/IEC 18004 附录 C）
const M_FORMAT: Record<number, string> = {
  0: '101010000010010', 1: '101000100100101', 2: '101111001111100', 3: '101101101001011',
  4: '100010111111001', 5: '100000011001110', 6: '100111110010111', 7: '100101010100000',
};

function formatBits(m: boolean[][]): number {
  let bits = 0;
  const put = (i: number, v: boolean) => { if (v) bits |= 1 << i; };
  for (let i = 0; i <= 5; i++) put(i, m[i]![8]!);
  put(6, m[7]![8]!);
  put(7, m[8]![8]!);
  put(8, m[8]![7]!);
  for (let i = 9; i < 15; i++) put(i, m[8]![14 - i]!);
  return bits;
}

describe('S6 零依赖二维码', () => {
  it('短链接与长链接生成合法版本，定位图案完整', () => {
    const short = buildQrMatrix('http://localhost:3000/');
    const long = buildQrMatrix('https://a-very-long-domain.example.com/online/workbench/index.html?from=qr&user=1234567890');
    expect(short.length).toBe(25); // version 2
    expect(long.length).toBe(41);  // version 6
    for (const m of [short, long]) {
      const n = m.length;
      for (const { cx, cy } of [{ cx: 3, cy: 3 }, { cx: n - 4, cy: 3 }, { cx: 3, cy: n - 4 }]) {
        for (let dy = -3; dy <= 3; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const dist = Math.max(Math.abs(dx), Math.abs(dy));
            expect(m[cy + dy]![cx + dx]).toBe(dist !== 2);
          }
        }
      }
    }
  });

  it('格式信息是标准 BCH 码（纠错级别 M + 所选掩码）', () => {
    for (const mask of [0, 2, 4, 6]) {
      const m = buildQrMatrix('http://localhost:3000/', mask);
      expect(formatBits(m).toString(2).padStart(15, '0')).toBe(M_FORMAT[mask]);
    }
  });

  it('同内容结果确定，超长内容明确报错而不是画出坏码', () => {
    const a = buildQrMatrix('https://example.com/');
    const b = buildQrMatrix('https://example.com/');
    expect(a).toEqual(b);
    expect(() => buildQrMatrix('').length).toThrow();
    expect(() => buildQrMatrix('https://example.com/' + 'x'.repeat(2000))).toThrow(/链接过长/);
  });
});

describe('S6 PWA 静态资源', () => {
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'web/public/manifest.json'), 'utf8'));
  const sw = fs.readFileSync(path.join(root, 'web/public/sw.js'), 'utf8');

  it('manifest 声明 standalone、主题色与两种图标', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512']);
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(root, 'web/public', icon.src.replace(/^\//, '')))).toBe(true);
    }
  });

  it('SW 只缓存静态资源，API/WS 永不进入缓存', () => {
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain("url.pathname === '/ws'");
    expect(sw).toContain('caches.delete(k)');       // 版本变化时清理旧缓存
    expect(sw).toContain('SKIP_WAITING');          // 支持强制刷新
    expect(sw).toContain('__BUILD_ID__');          // 构建时注入版本
  });
});
