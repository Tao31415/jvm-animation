// 在 Node 里跑浏览器那套帧表自检，不需要 DOM。
// usage: node jvm-animation/tools/check.mjs
//
// 造一个 window === globalThis 的假环境，按 index.html 里 <script src> 的顺序求值；
// 磁盘上不存在的脚本（sources.js / facts.js 还没交付时）打一行警告后跳过。
import { readFileSync, existsSync } from 'node:fs';
import { Script } from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const B = (...p) => path.join(ROOT, 'jvm-animation', ...p);

globalThis.window = globalThis;

const tags = readFileSync(B('index.html'), 'utf8')
  .match(/<script src="(js\/[^"]+)"><\/script>/g)
  .map((s) => /src="([^"]+)"/.exec(s)[1]);

let loaded = 0, skippedDom = 0, missing = [];
const syntaxBad = [];
for (const rel of tags) {
  if (!existsSync(B(...rel.split('/')))) {
    missing.push(rel);
    console.warn(`  ⚠ 跳过不存在的脚本：${rel}（数据文件未交付时属正常）`);
    continue;
  }
  const src = readFileSync(B(...rel.split('/')), 'utf8');
  if (rel.startsWith('js/player.js') || rel.startsWith('js/ui-')) {
    // 这 8 个脚本要 DOM，Node 里跑不起来 —— 但语法至少能解析。评审 A5 实测：往 ui-jvm.js 塞语法错、
    // 把 ui-term.js 的标识符改坏，check.mjs 当时照样报 0 失败（1994 行无人求值）。
    skippedDom++;
    try { new Script(src, { filename: rel }); }
    catch (e) { syntaxBad.push(rel + ' → ' + e.message); }
    continue;
  }
  (0, eval)(src);
  loaded++;
}

const JVM = globalThis.JVM;
JVM.assignNos();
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
    const body = readFileSync(B(...rel.split('/')), 'utf8');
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
  if (bad.length) syntaxBad.push('jni-prose ' + bad.length + ' 处');
})();

console.log(`（按 index.html 顺序求值 ${loaded} 个脚本，跳过需 DOM 的 ${skippedDom} 个只做语法解析，缺失 ${missing.length} 个）`);
if (missing.length) console.log('缺失：' + missing.join(' , '));
for (const s of syntaxBad) (console.error || console.log)(' ✗ 语法 ' + s);
process.exit(failures.length || syntaxBad.length ? 1 : 0);
