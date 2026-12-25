// 规范章节号体检：抓"引用了一个不存在的节号"这类错误（评审 RC-3，约 55 条 MAJOR 的主力）。
// 用法：node jvm-animation/tools/check-cites.mjs [--all]   （--all 连"没标书名、按 JVMS 处理"的也逐条打出来）
//
// 判据来源（2026-09-21 逐条从官方目录抄录，别凭记忆改）：
//   JVMS  = docs.oracle.com/javase/specs/jvms/se17/html/ 的目录（第 2/3/4/5/6 章全部小节）
//   JLS   = 只放行第 17 章（本项目只引过 17.3/17.4，等监视器与 wait/notify）
//   JNI   = docs.oracle.com/en/java/javase/17/docs/specs/jni/ 的目录
// 内部文档引用（spec:ui §5.3 / spec:impl §3.2 / design §四）不查，但要认得出来别错当成规范。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const JVMS = new Set([
  '1', '1.1', '1.2', '1.3', '1.4', '1.5',
  '2', '2.1', '2.2', '2.3', '2.3.1', '2.3.2', '2.3.3', '2.3.4', '2.4',
  '2.5', '2.5.1', '2.5.2', '2.5.3', '2.5.4', '2.5.5', '2.5.6',
  '2.6', '2.6.1', '2.6.2', '2.6.3', '2.6.4', '2.6.5',
  '2.7', '2.8', '2.9', '2.9.1', '2.9.2', '2.9.3', '2.10',
  '2.11', '2.11.1', '2.11.2', '2.11.3', '2.11.4', '2.11.5', '2.11.6', '2.11.7', '2.11.8', '2.11.9', '2.11.10',
  '2.12', '2.13',
  '3', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10', '3.11', '3.12', '3.13', '3.14', '3.15', '3.16',
  '4', '4.1', '4.2', '4.2.1', '4.2.2', '4.2.3', '4.3', '4.3.1', '4.3.2', '4.3.3',
  '4.4', '4.4.1', '4.4.2', '4.4.3', '4.4.4', '4.4.5', '4.4.6', '4.4.7', '4.4.8', '4.4.9', '4.4.10', '4.4.11', '4.4.12',
  '4.5', '4.6',
  '4.7', '4.7.1', '4.7.2', '4.7.3', '4.7.4', '4.7.5', '4.7.6', '4.7.7', '4.7.8', '4.7.9', '4.7.9.1',
  '4.7.10', '4.7.11', '4.7.12', '4.7.13', '4.7.14', '4.7.15', '4.7.16', '4.7.16.1', '4.7.17', '4.7.18', '4.7.19',
  '4.7.20', '4.7.20.1', '4.7.20.2', '4.7.21', '4.7.22', '4.7.23', '4.7.24', '4.7.25', '4.7.26', '4.7.27', '4.7.28', '4.7.29', '4.7.30', '4.7.31',
  '4.8', '4.9', '4.9.1', '4.9.2',
  '4.10', '4.10.1', '4.10.1.1', '4.10.1.2', '4.10.1.3', '4.10.1.4', '4.10.1.5', '4.10.1.6', '4.10.1.7', '4.10.1.8', '4.10.1.9',
  '4.10.2', '4.10.2.1', '4.10.2.2', '4.10.2.3', '4.10.2.4', '4.10.2.5', '4.11',
  '5', '5.1', '5.2', '5.3', '5.3.1', '5.3.2', '5.3.3', '5.3.4', '5.3.5', '5.3.6',
  '5.4', '5.4.1', '5.4.2', '5.4.3', '5.4.3.1', '5.4.3.2', '5.4.3.3', '5.4.3.4', '5.4.3.5', '5.4.3.6',
  '5.4.4', '5.4.5', '5.4.6', '5.5', '5.6', '5.7',
  '6', '6.1', '6.2', '6.3', '6.4', '6.5', '7',
]);
const JLS = new Set(['17', '17.1', '17.2', '17.2.1', '17.2.2', '17.2.3', '17.2.4', '17.3', '17.4',
  '17.4.1', '17.4.2', '17.4.3', '17.4.4', '17.4.5', '17.4.6', '17.4.7', '17.4.8', '17.4.9',
  '17.5', '17.5.1', '17.5.2', '17.5.3', '17.5.4', '17.6', '17.7']);
const JNI = new Set([
  '1', '1.1', '1.2', '1.3', '1.4', '1.5',
  '2', '2.1', '2.2', '2.2.1', '2.2.2', '2.3', '2.3.1', '2.3.2', '2.4', '2.4.1', '2.4.2',
  '2.5', '2.6', '2.6.1', '2.6.2', '2.6.3',
  '3', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6',
  '4', '4.1', '4.2', '4.3', '4.3.1', '4.3.2', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '4.10', '4.11',
  '4.12', '4.13', '4.14', '4.15', '4.16', '4.17', '4.18', '4.19', '4.20',
  '5', '5.1', '5.2', '5.2.3', '5.2.4', '5.2.5', '5.2.6', '5.3',
]);
const BOOKS = { JVMS, JLS, JNI };
// 内部文档的引用形态：spec:ui §5.3、spec:impl §3.2、design §四 —— 不是规范，不查。
const INTERNAL = /(spec:ui|spec:impl|spec:design|design\s*§|§\s*[一二三四五六七八九十])/;

// "编号存在但语境用错"的一类：JVMS §5.4.3.x 六兄弟最容易被混引（RC-3 复核时抓到 13 处）。
// 命中关键词时，该句里的 §5.4.3.k 只许落在 ok 列里； ldc/字符串常量 属 §5.4.3 本体，不给小节号。
const RESOLVE_OK = [
  { re: /方法解析|invokespecial|invokestatic|invokevirtual/, ok: ['5.4.3.3'], why: '方法解析 = §5.4.3.3（.2 是字段、.4 是接口方法）' },
  { re: /字段解析|getstatic|putstatic|getfield|putfield/, ok: ['5.4.3.2'], why: '字段解析 = §5.4.3.2' },
  { re: /接口方法|invokeinterface/, ok: ['5.4.3.4'], why: '接口方法解析 = §5.4.3.4' },
  { re: /类解析/, ok: ['5.4.3.1'], why: '类与接口解析 = §5.4.3.1' },
  { re: /字符串常量|ldc/, ok: ['5.4.3'], why: 'CONSTANT_String 的解析在 §5.4.3 本体；§5.4.3.1 只讲类与接口' },
];
function topicMismatch(num, clause) {
  if (!/^5\.4\.3(\.[1-6])?$/.test(num)) return null;
  const hit = RESOLVE_OK.filter(t => t.re.test(clause));
  if (!hit.length) return null;
  const allowed = [].concat(...hit.map(t => t.ok));
  if (allowed.indexOf(num) >= 0) return null;
  return hit.map(t => t.why).join('；');
}

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|md)$/.test(p)) out.push(p);
  }
  return out;
}

const files = walk(path.join(ROOT, 'js'), []);
if (statSync(path.join(ROOT, 'README.md'))) files.push(path.join(ROOT, 'README.md'));
// --docs：连三份设计/UI/实现文档一起查（评审 RC-9：文档里也抄错过节号）
if (process.argv.includes('--docs')) {
  const SPEC = path.resolve(ROOT, '..', 'docs', 'superpowers', 'specs');
  walk(SPEC, []).filter(f => /2026-09-21-jvm-animation-.*\.md$/.test(f)).forEach(f => files.push(f));
}

const bad = [], bare = [];
let total = 0;
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    if (line.indexOf('§') < 0) return;
    // 一句一句切：cite 里用 ；、, 分隔，各句的书名只管自己那段
    line.split(/[；;]/).forEach(clause => {
      const refs = clause.match(/§\s*[0-9][0-9.]*/g) || [];
      if (!refs.length) return;
      let book = null;
      if (INTERNAL.test(clause)) return;           // 内部文档引用，跳过
      [...clause.matchAll(/§\s*[0-9][0-9.]*/g)].forEach(({ 0: raw, index }) => {
        // 书名以"最近的前置标记"为准：一句里同时出现 JNI 与 JVMS 时不能整句都算 JNI
        const head = clause.slice(0, index);
        const lastPos = (re) => { let m, pos = -1; while ((m = re.exec(head))) pos = m.index; re.lastIndex = 0; return pos; };
        const marks = [['JNI', /JNI\s*规范|JNI Spec|the JNI\b/gi], ['JLS', /\bJLS\b/g], ['JVMS', /\bJVMS\b/g]]
          .map(([name, re]) => ({ name, pos: lastPos(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) }))
          .filter(m => m.pos >= 0).sort((a, b) => b.pos - a.pos);
        book = marks.length ? marks[0].name : null;
        // 内部文档（docs/superpowers/specs）里的裸 § 多半是自家章节互引，只有标了书名的才当规范查
        if (!book && /docs[/\\]superpowers[/\\]specs/.test(f)) return;
        const num = raw.replace(/§\s*/, '').replace(/\.$/, '');
        total++;
        if (!book) { bare.push([f, idx + 1, num, clause.trim().slice(0, 60)]); book = 'JVMS'; }
        const set = BOOKS[book];
        if (!set.has(num)) {
          const near = [...set].filter(k => num.startsWith(k.split('.')[0] + '.') || k === num.split('.')[0])
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
          bad.push({ at: path.relative(ROOT, f) + ':' + (idx + 1), book, ref: num, clause: clause.trim().slice(0, 90),
            candidates: near.slice(-6).join(' ') });
        } else if (book === 'JVMS' && topicMismatch(num, clause)) {
          bad.push({ at: path.relative(ROOT, f) + ':' + (idx + 1), book, ref: num, clause: clause.trim().slice(0, 90),
            candidates: '语境错：' + topicMismatch(num, clause) });
        }
      });
    });
  });
}

const showAll = process.argv.includes('--all');
if (process.argv.includes('--tsv')) { bad.forEach(b => console.log([b.at, b.book, b.ref].join('\t'))); process.exit(bad.length ? 1 : 0); }
console.log(`章节号体检：${total} 处外部规范引用 · ${bad.length} 处节号不存在`);
for (const b of bad) {
  console.log(`  ✗ ${b.at}\n      ${b.book} §${b.ref}  ← 「${b.clause}」\n      第 ${b.ref.split('.')[0]} 章里有的：${b.candidates}`);
}
if (showAll && bare.length) {
  console.log(`  · 未标书名、按 JVMS 处理的 ${bare.length} 处：`);
  bare.forEach(([f, l, n]) => console.log(`      ${path.relative(ROOT, f)}:${l} §${n}`));
}
process.exit(bad.length ? 1 : 0);
