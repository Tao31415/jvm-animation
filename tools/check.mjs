// node tools/check.mjs — compile DOM scripts and validate the frame model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, tags, loadFrames } from './load-frames.mjs';

const { JVM, dom } = loadFrames();
const failures = JVM.runVerify();
// 散文里手抄的 JNI 表号对账（含帧表文件的注释——verify.js 只看帧对象，够不着注释）。
// 名字到数字之间不许跨顿号/括号，否则「实测第 4 项、FindClass」会被错配成一对（第一版就误报过）。
(function jniProse() {
  const JT = JVM.FACTS && JVM.FACTS.jniTable, byName = (JT && JT.byName) || {};
  const names = Object.keys(byName).sort((a, b) => b.length - a.length);
  if (!names.length) { console.log('  · JNI 表号对账：facts.jniTable 未就绪，跳过'); return; }
  const ALT = names.join('|'), N = '(\\d{1,3})', GAP = '[^。；、，\\n）（]{0,40}?';
  const RES = [[new RegExp('第\\s*' + N + '\\s*项' + GAP + '\\b(' + ALT + ')\\b', 'g'), 1, 2],
               [new RegExp('\\b(' + ALT + ')\\b' + GAP + '第\\s*' + N + '\\s*项', 'g'), 2, 1],
               [new RegExp('functions\\[' + N + '\\]' + GAP + '\\b(' + ALT + ')\\b', 'g'), 1, 2],
               [new RegExp('\\b(' + ALT + ')\\b' + GAP + 'functions\\[' + N + '\\]', 'g'), 2, 1]];
  let n = 0, bad = [];
  for (const rel of tags) {
    if (!/^js\/steps\//.test(rel)) continue;
    const body = readFileSync(join(root, rel), 'utf8');
    for (const [re, iNum, iName] of RES) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(body))) {
        n++;
        if (byName[m[iName]] !== +m[iNum])
          bad.push(`${rel}：「${m[0].replace(/\s+/g, ' ').slice(0, 44)}」写 ${m[iNum]}，facts.jniTable.byName.${m[iName]} = ${byName[m[iName]]}`);
      }
    }
  }
  for (const s of bad) (console.error || console.log)(' ✗ JNI 表号 ' + s);
  console.log(`  · JNI 表号对账（帧表全文，含注释）：${n} 处「第 N 项 / functions[N]」，${bad.length ? bad.length + ' 处与 facts 不符' : '全部与 facts.jniTable 相符'}`);
  if (bad.length) process.exitCode = 1;
})();

console.log(`（按 index.html 顺序求值 ${tags.length - dom} 个脚本，需 DOM 的 ${dom} 个只做语法解析，缺失 0 个）`);
if (failures.length) process.exitCode = 1;
