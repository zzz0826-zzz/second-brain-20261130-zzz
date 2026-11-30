import 'dotenv/config';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function privateIPv4(ip: string): boolean {
  if (!net.isIPv4(ip)) return false;
  const v = ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
  return (
    (v & 0xff000000) >>> 0 === 0x0a000000 ||
    (v & 0xfff00000) >>> 0 === 0xac100000 ||
    (v & 0xffff0000) >>> 0 === 0xc0a80000 ||
    (v & 0xffff0000) >>> 0 === 0xa9fe0000
  );
}

const addresses: string[] = [];
for (const list of Object.values(os.networkInterfaces())) {
  for (const item of list ?? []) {
    if (item.family === 'IPv4' && !item.internal && privateIPv4(item.address)) addresses.push(item.address);
  }
}
if (!addresses.length) {
  console.error('未找到可用的内网 IPv4 地址，无法启动局域网试用模式。');
  process.exit(1);
}

const port = Number(process.env.PORT ?? 3000);
const host = addresses[0]!;
process.env.HOST = '0.0.0.0';
process.env.PORT = String(port);
process.env.NODE_ENV = 'development';
process.env.LAN_MODE = 'true';
process.env.PUBLIC_ORIGIN = `http://${host}:${port}`;
process.env.FORCE_HTTPS = 'false';
process.env.TRUST_PROXY = 'false';

const { buildQrMatrix } = await import('../web/src/services/qrcode');
const { loadConfig } = await import('../src/config');
const { buildApp } = await import('../src/app');
const { createDb } = await import('../src/db/client');
const { applyMigrations } = await import('../src/db/migrate');

const url = `http://${host}:${port}/`;
const matrix = buildQrMatrix(url);

function terminalQr(m: boolean[][]): string {
  const quiet = 2;
  const lines: string[] = [];
  for (let y = -quiet; y < m.length + quiet; y++) {
    let line = '';
    for (let x = -quiet; x < m.length + quiet; x++) {
      const dark = y >= 0 && y < m.length && x >= 0 && x < m.length && m[y]![x]!;
      line += dark ? '██' : '  ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

// 零依赖 PNG 编码：只写 png 必需的 IHDR/IDAT/IEND 块，供手机直接扫码。
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function pngQr(m: boolean[][], scale = 6, quiet = 4): Buffer {
  const size = (m.length + quiet * 2) * scale;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const dark = mx >= 0 && my >= 0 && mx < m.length && my < m.length && m[my]![mx]!;
      const p = rowStart + 1 + x * 4;
      raw[p] = dark ? 24 : 255;
      raw[p + 1] = dark ? 30 : 255;
      raw[p + 2] = dark ? 38 : 255;
      raw[p + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngPath = path.resolve(root, 'backups', `lan-qr-${host.replace(/\./g, '-')}.png`);
fs.mkdirSync(path.dirname(pngPath), { recursive: true });
fs.writeFileSync(pngPath, pngQr(matrix));

console.log('\n=== 局域网试用模式已启动 ===');
console.log(`绑定地址：0.0.0.0:${port}`);
console.log(`访问地址：${url}`);
for (const ip of addresses) console.log(`  http://${ip}:${port}/`);
console.log(`二维码图片：${pngPath}`);
console.log('\n扫码内容：');
console.log(terminalQr(matrix));
console.log('\n⚠️ 这是非加密 http 连接，仅供功能与跨端同步验证，不要在公共 WiFi 下使用。');
console.log('⚠️ 局域网 http 下 PWA 安装、语音识别、系统通知不可用；正式使用需 https 部署。');
console.log(`⚠️ 注册策略：INVITE_ONLY=${process.env.INVITE_ONLY ?? 'false'}；如需限制请设 INVITE_ONLY=true 或准备邀请码。`);
console.log('安全边界：Session、隔离、限流照旧；仅对来自私网 TCP 对端的请求放宽 Cookie Secure。\n');

const config = loadConfig();
const { db, sqlite } = createDb(config.DATABASE_URL);
const applied = applyMigrations(sqlite);
if (applied.length) console.log(`[migrate] 已应用: ${applied.join(', ')}`);
const app = await buildApp({ config, db, withStatic: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    sqlite.close();
    process.exit(0);
  });
}
await app.listen({ port: config.PORT, host: config.HOST });
