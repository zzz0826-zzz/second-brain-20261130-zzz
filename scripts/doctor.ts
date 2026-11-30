import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDoctor, type CheckResult } from '../src/services/doctor';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const deploy = process.argv.includes('--deploy');
const symbol: Record<CheckResult['status'], string> = { PASS: '✅', WARN: '⚠️ ', FAIL: '❌' };

const report = await runDoctor({ root, env: process.env, deploy });

console.log(`\n第二大脑 · 上线体检${deploy ? '（部署强校验模式）' : '（本地体检模式）'} v${report.version}`);
console.log('说明：✅ 通过  ⚠️  不适用或需人工确认（不算通过）  ❌ 失败\n');
for (const r of report.results) {
  console.log(`${symbol[r.status]} ${r.title}：${r.detail}`);
  if (r.status !== 'PASS' && r.fix) console.log(`    修复：${r.fix}`);
}
console.log(`\n汇总：通过 ${report.pass}，警告 ${report.warn}，失败 ${report.fail}`);
if (report.ok) {
  console.log(deploy
    ? '门禁结论：没有硬失败，可继续部署；警告项请在上线清单中逐条确认。'
    : '本地体检完成。上线前请在服务器执行 npm run doctor -- --deploy。');
} else {
  console.log('门禁结论：存在失败项，部署已停止。请按上面的修复建议处理后再试。');
  process.exitCode = 1;
}
