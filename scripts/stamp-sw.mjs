/** 构建后按产物内容计算版本 ID 注入 Service Worker：产物变了缓存名就变，旧缓存自动清理。 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'web', 'dist');
const source = path.join(root, 'web', 'public', 'sw.js');
const target = path.join(dist, 'sw.js');
if (!fs.existsSync(dist) || !fs.existsSync(source)) {
  throw new Error('构建产物或 SW 源不存在，请先运行 vite build');
}

const hash = createHash('sha256');
const assetsDir = path.join(dist, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const file of fs.readdirSync(assetsDir).sort()) {
    hash.update(fs.readFileSync(path.join(assetsDir, file)));
  }
}
hash.update(fs.readFileSync(path.join(dist, 'index.html')));
const buildId = hash.digest('hex').slice(0, 12);
fs.writeFileSync(target, fs.readFileSync(source, 'utf8').replaceAll('__BUILD_ID__', buildId));
console.log(`Service Worker 版本: wb-static-${buildId}`);
