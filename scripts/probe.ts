import 'dotenv/config';
import { runProbe } from '../src/services/probe';

const baseUrl = process.env.PROBE_URL ?? 'http://127.0.0.1:3000';
const origin = process.env.PUBLIC_ORIGIN ?? '';
const skipPublic = process.argv.includes('--local') || !origin.startsWith('https://');
const report = await runProbe({ baseUrl, origin, skipPublic });

console.log(`\n部署后探活：本机 ${baseUrl}${skipPublic ? '（公网项跳过）' : ` / 公网 ${origin}`}\n`);
for (const item of [...report.local, ...report.public]) {
  console.log(`${item.ok ? '✅' : '❌'} ${item.title}：${item.detail}`);
}
console.log(report.ok ? '\n探活结论：全部通过。' : '\n探活结论：失败，服务未达到可上线状态。');
if (!report.ok) process.exitCode = 1;
