import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNetlifyDoctor, type NetlifyCheckResult, type NetlifyCategory } from '../src/services/doctor-netlify';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const symbol: Record<NetlifyCheckResult['status'], string> = { PASS: '✅', WARN: '⚠️ ', FAIL: '❌' };
const categories: NetlifyCategory[] = ['必须改', '建议改', '平台限制'];

const report = await runNetlifyDoctor({ root, env: process.env });

console.log(`\nsecond-brain · Netlify 部署前预检 v${report.version}`);
console.log('说明：✅ 通过  ⚠️  平台限制或需人工确认（不算通过）  ❌ 未满足，部署前必须处理\n');

for (const category of categories) {
  const items = report.results.filter((r) => r.category === category);
  console.log(`── ${category} ─────────────────────────────`);
  for (const r of items) {
    console.log(`${symbol[r.status]} ${r.title}：${r.detail}`);
    if (r.status !== 'PASS' && r.fix) console.log(`    处理：${r.fix}`);
  }
  console.log('');
}

console.log(`汇总：通过 ${report.pass}，警告 ${report.warn}，失败 ${report.fail}`);
if (report.ok) {
  console.log('门禁结论：没有硬失败，可进入 Netlify 部署；平台限制项请在交付文档中如实说明。');
} else {
  console.log('门禁结论：当前未达到 Netlify 部署条件。先清理上面的 ❌，警告项可随交付文档说明接受。');
  process.exitCode = 1;
}
