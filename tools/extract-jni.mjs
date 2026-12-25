#!/usr/bin/env node
// jvm-animation/tools/extract-jni.mjs
// GENERATED inputs for js/data/facts.js — the *native* half of the evidence:
// `so` (the real ELF facts of libjnidemo.so, measured after really loading it)
// and `jniTable` (the JNIEnv function-table indices, COUNTED out of jni.h).
//
//   node jvm-animation/tools/extract-jni.mjs            # replays the stored capture
//   node jvm-animation/tools/extract-jni.mjs --refresh  # re-measures in WSL
//
// Commands behind the two keys (implementation doc §十, last two rows):
//   gcc -shared -fPIC -O0 -I$JAVA/include -I$JAVA/include/linux java/jni/jnidemo.c
//   file / readelf -hW -lW -SW -dW -sW --dyn-syms / nm -D --defined-only / size / size -A
//   java <unified flags> -Djava.library.path=$T -cp $T/classes JniDemo
//   sed -n <struct lines> $JAVA/include/jni.h   (parsed in Node, never guessed)
//
// Nothing here is written by hand: a field that will not parse exits 1 with the
// raw tool output, and the two structural assertions on the JNIEnv table
// (GetVersion == 4, FindClass == 6) are the proof that the parser counted the
// members in declaration order rather than pattern-matching a lucky subset.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PRELUDE, TMP, ROOT, JAVA_SRC_WSL, blocks, assert, clip, num, die,
  capture, captureStamp, initCapture, writeFacts, readFacts,
  UNIFIED_FLAGS,
} from './facts-util.mjs';

const MODE = initCapture();
const STAGES = [];
function stage(label, script, opts = {}) {
  const r = capture(label, script, { label, ...opts });
  STAGES.push({ label, replayed: r.replayed });
  return r.text;
}

/* ================================================================== *
 * stage A — build the library, read its ELF, really load it
 * ================================================================== */
const buildRaw = stage('jni build+readelf+run', `${PRELUDE}
mkdir -p $T/classes $T/run/jni
echo '@@@JAVAC'
javac -d $T/classes $SRC/*.java 2>&1
ls $T/classes
echo '@@@GCC'
gcc -shared -fPIC -O0 -I$JAVA_HOME/include -I$JAVA_HOME/include/linux $SRC/jni/jnidemo.c -o $T/libjnidemo.so 2>&1
echo "gcc_rc=$?"
echo '@@@STAT'
stat -c '%n %s bytes  mode=%a' $T/libjnidemo.so
sha256sum $T/libjnidemo.so
echo '@@@FILE'
file $T/libjnidemo.so
echo '@@@ELFH'
readelf -hW $T/libjnidemo.so
echo '@@@PHDR'
readelf -lW $T/libjnidemo.so
echo '@@@SHDR'
readelf -SW $T/libjnidemo.so
echo '@@@DYN'
readelf -dW $T/libjnidemo.so
echo '@@@DYNSYM'
readelf -sW --dyn-syms $T/libjnidemo.so
echo '@@@NMD'
nm -D --defined-only $T/libjnidemo.so
echo '@@@NMDYN'
nm -D --undefined-only $T/libjnidemo.so
echo '@@@SIZE'
size $T/libjnidemo.so
echo '@@@SIZEA'
size -A $T/libjnidemo.so
echo '@@@PTRSIZE'
cat > $T/run/jni/ptrsize.c <<'C'
#include <stdio.h>
int main(void) { printf("%zu\\n", sizeof(void*)); return 0; }
C
gcc -O0 $T/run/jni/ptrsize.c -o $T/run/jni/ptrsize && $T/run/jni/ptrsize
echo '@@@RUNRC'
cd $T/run/jni && java $U -Djava.library.path=$T -cp $T/classes JniDemo > out.txt 2> err.txt
echo "rc=$?"
echo "out_bytes=$(wc -c < out.txt)"
echo '@@@RUNSTDOUT'
cat out.txt
echo '@@@RUNOD'
od -An -c out.txt
echo '@@@RUNSTDERR'
cat err.txt
echo '@@@LDD'
ldd $T/libjnidemo.so
`);
const G = blocks(buildRaw);
const gccOut = G.get('GCC') || '';
assert(/gcc_rc=0$/.test(gccOut) && !/gcc_rc=[1-9]/.test(gccOut),
  'gcc failed to build libjnidemo.so — the compiler said:', gccOut);
assert(/libjnidemo\.so/.test(G.get('STAT') || ''), 'the .so was not produced', `${gccOut}\n${G.get('STAT') || ''}`);

/* ---------------- size / sha ---------------- */
const statLine = (G.get('STAT') || '').split('\n').find((l) => /libjnidemo\.so/.test(l)) || '';
const sizeM = /(\d+) bytes/.exec(statLine);
assert(sizeM, `stat -c '%n %s bytes' unparsable: ${statLine}`, G.get('STAT'));
const sizeBytes = num(sizeM[1], 'stat size', statLine);
const shaM = /^([0-9a-f]{64})\s/s.exec((G.get('STAT') || '').split('\n').find((l) => /^[0-9a-f]{64}\s/.test(l)) || '');
assert(shaM, 'sha256sum line missing', G.get('STAT'));
const sha256 = shaM[1];

/* ---------------- readelf -h ---------------- */
const elf = {};
for (const line of (G.get('ELFH') || '').split('\n')) {
  const m = /^\s*(.+?):\s+(.*?)\s*$/.exec(line);
  if (m) elf[m[1]] = m[2];
}
for (const k of ['Class', 'Type', 'Machine', 'Entry point address', 'Number of program headers', 'Number of section headers'])
  assert(elf[k], `readelf -h has no "${k}" line`, G.get('ELFH'));
const elfClass = elf['Class'];                       // ELF64
const machine = elf['Machine'];                      // Advanced Micro Devices X86-64
const elfType = elf['Type'];                         // DYN (Shared object file)
const nPHdr = num(elf['Number of program headers'], 'Number of program headers', G.get('ELFH'));
const nSHdr = num(elf['Number of section headers'], 'Number of section headers', G.get('ELFH'));

/* ---------------- readelf -lW (program headers / segments) ---------------- */
const segments = [];
{
  let sawHeader = false, inMappingSection = false;
  for (const line of (G.get('PHDR') || '').split('\n')) {
    if (/^\s*Section to Segment mapping/.test(line)) break;
    if (/^\s*Type\s+Offset/.test(line)) { sawHeader = true; continue; }
    if (!sawHeader || !line.trim()) continue;
    const t = line.trim().split(/\s+/);
    // Type Offset VirtAddr PhysAddr FileSiz MemSiz Flg Align — Flg is 1–2 bare
    // letters ("R", "R E", "RW"), so everything after the 6 hex fields until the
    // last token is the flag string.
    assert(t.length >= 8, `unparsable program header row: ${line}`, G.get('PHDR'));
    const align = t[t.length - 1];
    const flagsTok = t.slice(6, t.length - 1).join(' ').trim();
    assert(/^0x[0-9a-f]+$/.test(align) && /^[0-9a-fx]*(R|W|E| )*$/i.test(flagsTok.replace(/ /g, '')),
      `program header row does not end in flags+align: ${line}`, G.get('PHDR'));
    segments.push({
      type: t[0],
      offset: Number(BigInt(t[1])), vaddr: Number(BigInt(t[2])), paddr: Number(BigInt(t[3])),
      size: Number(BigInt(t[4])), memsz: Number(BigInt(t[5])),
      flags: flagsTok, align: Number(BigInt(align)),
    });
  }
  assert(sawHeader, 'readelf -lW printed no table', G.get('PHDR'));
  assert(segments.length === nPHdr, `readelf -lW: ${segments.length} rows but the ELF header says ${nPHdr} program headers`, G.get('PHDR'));
}
const loadSegs = segments.filter((s) => s.type === 'LOAD');
assert(loadSegs.length === 4, `expected 4 LOAD segments in a -fPIC .so, got ${loadSegs.length}`, JSON.stringify(segments));
const execSeg = loadSegs.find((s) => /E/.test(s.flags));
assert(execSeg, 'no executable LOAD segment', JSON.stringify(loadSegs));

/* ---------------- readelf -SW (section headers) ---------------- */
const sections = [];
let nullSectionSeen = false;
for (const line of (G.get('SHDR') || '').split('\n')) {
  const m = /^\s*\[\s*(\d+)\]\s+(\S*)\s+(\S+)\s+([0-9a-f]{16})\s+([0-9a-f]+)\s+([0-9a-f]+)\s+([0-9a-f]+)\s+(\S*)\s+(\d+)\s+(\d+|0x[0-9a-f]+)\s+(\S+)\s*$/.exec(line);
  if (!m) {
    if (/^\s*\[\s*0\]/.test(line) && !nullSectionSeen) {
      nullSectionSeen = true;
      sections.push({ idx: 0, name: '', type: 'NULL', addr: 0, off: 0, size: 0, entsize: 0, flags: '', link: 0, info: 0, align: '0' });
    } else if (/^\s*\[\s*\d+\]/.test(line)) die(`unparsable section-header row: ${line}`);
    continue;
  }
  if (Number(m[1]) === 0) nullSectionSeen = true;
  sections.push({
    idx: Number(m[1]), name: m[2], type: m[3],
    addr: Number(BigInt(`0x${m[4]}`)), off: Number(BigInt(`0x${m[5]}`)), size: Number(BigInt(`0x${m[6]}`)),
    entsize: Number(BigInt(`0x${m[7]}`)), flags: m[8], link: Number(m[9]), info: m[10], align: m[11],
  });
}
assert(nullSectionSeen, 'readelf -SW printed no [0] NULL row', clip(G.get('SHDR'), 1200));
assert(sections.length === nSHdr, `readelf -SW: ${sections.length} rows but the ELF header says ${nSHdr} section headers`, clip(G.get('SHDR'), 1500));
const sec = (n) => { const s = sections.find((x) => x.name === n); assert(s, `section ${n} absent`, sections.map((x) => x.name).join(' ')); return s; };
const textSec = sec('.text'), dataSec = sec('.data'), bssSec = sec('.bss');

/* ---------------- size / size -A ---------------- */
const sizeBsd = (G.get('SIZE') || '').split('\n').map((l) => l.trim()).filter(Boolean);
assert(sizeBsd[0] && /^text\s+data\s+bss/.test(sizeBsd[0]), '`size` printed no text/data/bss header', G.get('SIZE'));
const sizeCols = sizeBsd[1].split(/\s+/);
assert(sizeCols.length === 6, `\`size\` row unparsable: ${sizeBsd[1]}`, G.get('SIZE'));
const [sizeTextB, sizeDataB, sizeBssB, sizeDecB] = sizeCols.slice(0, 4).map((v) => num(v, 'size column', G.get('SIZE')));
assert(sizeDecB === sizeTextB + sizeDataB + sizeBssB, '`size` dec != text+data+bss', G.get('SIZE'));
const sizeA = [];
for (const line of (G.get('SIZEA') || '').split('\n').slice(1)) {
  const m = /^(\S+)\s+(\d+)\s+(\d+)\s*$/.exec(line.trim());
  if (m && m[1] !== 'Total') sizeA.push({ name: m[1], size: Number(m[2]), addr: Number(m[3]) });
}
assert(sizeA.length >= 20, `\`size -A\` listed only ${sizeA.length} sections`, G.get('SIZEA'));
{ // the two tools must agree section by section
  const bad = sizeA.filter((a) => { const s = sections.find((x) => x.name === a.name); return !s || s.size !== a.size; });
  assert(bad.length === 0, `size -A and readelf -SW disagree on: ${JSON.stringify(bad)}`, G.get('SIZEA'));
}
const NOBITS = sections.filter((s) => s.type === 'NOBITS').map((s) => s.name);
assert(JSON.stringify(NOBITS) === JSON.stringify(['.bss']), `unexpected NOBITS sections: ${JSON.stringify(NOBITS)}`, clip(G.get('SHDR'), 1500));
const writableLoadBytes = loadSegs.filter((s) => /W/.test(s.flags)).reduce((a, s) => a + s.memsz, 0);

/* ---------------- dynsyms / nm ---------------- */
const dynsymText = (() => {
  const t = G.get('DYNSYM') || '';
  const i = t.indexOf("Symbol table '.dynsym'");
  assert(i >= 0, 'readelf printed no .dynsym table', clip(t, 800));
  const rest = t.slice(i);
  const j = rest.indexOf("Symbol table '", 1);
  return j > 0 ? rest.slice(0, j) : rest;
})();
const dynCountHdr = num((/contains (\d+) entries/.exec(dynsymText) || [])[1] ?? NaN, '.dynsym entry count', dynsymText);
const dynsyms = [];
for (const line of dynsymText.split('\n')) {
  const m = /^\s*(\d+):\s+([0-9a-f]+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
  if (!m) continue;
  dynsyms.push({
    num: Number(m[1]), value: Number(BigInt(`0x${m[2]}`)), size: Number(m[3]),
    type: m[4], bind: m[5], vis: m[6], ndx: m[7], name: m[8].replace(/\s*\([^)]*\)\s*$/, '').trim(),
    raw: line.trim(),
  });
}
assert(dynsyms.length === dynCountHdr, `.dynsym: parsed ${dynsyms.length} of ${dynCountHdr} entries`, clip(dynsymText, 1200));
const nmDefined = (G.get('NMD') || '').split('\n').map((l) => l.trim()).filter(Boolean)
  .map((l) => { const m = /^([0-9a-f]+)\s+(\S)\s+(.*)$/.exec(l); assert(m, `nm -D row unparsable: ${l}`, G.get('NMD')); return { value: Number(BigInt(`0x${m[1]}`)), kind: m[2], name: m[3] }; });
const exportedJavaSymbols = nmDefined.map((s) => s.name).sort();
const WANT = ['Java_JniDemo_nativeAdd', 'Java_JniDemo_nativeUpper', 'JNI_OnLoad', 'JNI_OnUnload'];
assert(JSON.stringify(exportedJavaSymbols) === JSON.stringify([...WANT].sort()),
  `the library exports something other than the four expected JNI symbols: ${JSON.stringify(exportedJavaSymbols)}`, G.get('NMD'));
for (const w of WANT) {
  const d = dynsyms.find((s) => s.name === w);
  const n = nmDefined.find((s) => s.name === w);
  assert(d && n, `${w} missing from .dynsym or nm -D`, `${dynsymText}\n${G.get('NMD')}`);
  assert(d.value === n.value, `${w}: readelf value ${d.value} != nm value ${n.value}`, `${d.raw}\n${G.get('NMD')}`);
  assert(d.type === 'FUNC' && d.bind === 'GLOBAL', `${w} is not a GLOBAL FUNC: ${d.raw}`, dynsymText);
}
const nativeAdd = dynsyms.find((s) => s.name === 'Java_JniDemo_nativeAdd');
const nativeUpper = dynsyms.find((s) => s.name === 'Java_JniDemo_nativeUpper');
assert(nativeAdd.value < nativeUpper.value && nativeAdd.value + nativeAdd.size <= nativeUpper.value,
  'nativeAdd/nativeUpper ranges overlap — the -O0 code layout is not what the frames assume', JSON.stringify([nativeAdd, nativeUpper]));

/* ---------------- NEEDED + ldd ---------------- */
const needed = [...(G.get('DYN') || '').matchAll(/Shared library: \[([^\]]+)\]/g)].map((m) => m[1]);
assert(needed.length >= 1, 'readelf -d shows no DT_NEEDED', G.get('DYN'));
const lddOut = G.get('LDD') || '';
assert(/libc\.so\.6\s*=>/.test(lddOut), 'ldd does not resolve libc.so.6 for the .so', lddOut);
const soname = (/SONAME\)\s+Library soname: \[([^\]]+)\]/.exec(G.get('DYN') || '') || [])[1] ?? null;

/* ---------------- the real loadLibrary run ---------------- */
const rcBlock = G.get('RUNRC') || '';
const rcM = /^rc=(\d+)$/m.exec(rcBlock);
assert(rcM, 'the JniDemo run printed no exit code', rcBlock);
const exitCode = num(rcM[1], 'java exit code', rcBlock);
const outBytes = num((/out_bytes=(\d+)/.exec(rcBlock) || [])[1] ?? NaN, 'wc -c of stdout', rcBlock);
const stdoutTrimmed = (G.get('RUNSTDOUT') || '').replace(/^\n+/, '');
const odDump = (G.get('RUNOD') || '').trim();
const stderrRaw = (G.get('RUNSTDERR') || '').trim();
assert(exitCode === 0, `JniDemo exited ${exitCode}`, `${rcBlock}\n${stdoutTrimmed}\nstderr:\n${stderrRaw}`);
assert(/^HELLO FROM JNI \/ 42$/.test(stdoutTrimmed),
  'the loaded library did not produce the expected stdout', `stdout=${JSON.stringify(stdoutTrimmed)}\nstderr=${stderrRaw}\nod:\n${odDump}`);
// od -c is the byte-level proof that the captured stdout ends in exactly \n
assert(/\\n\s*$/.test(odDump), 'od -c of the program stdout does not end in a newline', odDump);
assert(outBytes === Buffer.byteLength(stdoutTrimmed, 'utf8') + 1,
  `stdout is ${outBytes} bytes but the captured text is ${Buffer.byteLength(stdoutTrimmed, 'utf8')}B — a trailing byte went missing`, `${rcBlock}\nod:\n${odDump}`);
const stdoutText = `${stdoutTrimmed}\n`;
const pointerSize = num((G.get('PTRSIZE') || '').trim().split('\n').filter((l) => /^\d+$/.test(l.trim())).pop(), 'sizeof(void*)', G.get('PTRSIZE'));
assert(pointerSize === 8, `sizeof(void*) is ${pointerSize}, this is not an LP64 build`, G.get('PTRSIZE'));

/* ================================================================== *
 * stage B — JNIEnv function table, counted out of jni.h
 * ================================================================== */
const headersRaw = stage('jni headers', `${PRELUDE}
echo '@@@JNIH'; sha256sum $JAVA_HOME/include/jni.h; cat -n $JAVA_HOME/include/jni.h
echo '@@@JMID'; sha256sum $JAVA_HOME/include/linux/jni_md.h; cat -n $JAVA_HOME/include/linux/jni_md.h
`);
const HB = blocks(headersRaw);
const headerOf = (blk, name) => {
  const t = HB.get(blk) || '';
  const sha = new RegExp(`^([0-9a-f]{64})\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').exec(t);
  assert(sha, `no sha256sum line for ${name}`, clip(t, 400));
  /** `cat -n` output -> [{no, text}]; the sha line is the only non-numbered one */
  const lines = t.split('\n').filter((l) => !/^[0-9a-f]{64}\s/.test(l)).map((l) => {
    const m = /^\s*(\d+)\t(.*)$/.exec(l);
    assert(m, `${name}: unparsable cat -n row: ${l}`, clip(t, 400));
    return { no: Number(m[1]), text: m[2] };
  });
  assert(lines.length > 30, `${name}: only ${lines.length} numbered lines came back`, clip(t, 400));
  assert(lines[0].no === 1, `${name}: cat -n does not start at line 1`, lines.slice(0, 3).map((l) => `${l.no}: ${l.text}`).join('\n'));
  return { sha256: sha[1], lines, plain: lines.map((l) => l.text).join('\n') };
};
const jniH = headerOf('JNIH', '/usr/lib/jvm/java-17-openjdk-amd64/include/jni.h');
const jniMdH = headerOf('JMID', '/usr/lib/jvm/java-17-openjdk-amd64/include/linux/jni_md.h');
const HL = jniH.lines;
assert(HL.length > 1000, 'jni.h came back too short', `${HL.length} lines`);

const openIdx = HL.findIndex((h) => /^struct\s+JNINativeInterface_\s*\{\s*$/.test(h.text));
assert(openIdx >= 0, 'no `struct JNINativeInterface_ {` definition line in jni.h', HL.filter((h) => /JNINativeInterface/.test(h.text)).map((h) => `${h.no}: ${h.text}`).join('\n'));
let closeIdx = -1, depth = 0;
for (let i = openIdx; i < HL.length; i++) {
  for (const ch of HL[i].text) { if (ch === '{') depth++; else if (ch === '}') depth--; }
  if (depth === 0) { closeIdx = i; break; }
}
assert(closeIdx > openIdx, 'the JNINativeInterface_ body never closes', clip(HL.slice(openIdx, openIdx + 40).map((h) => h.text).join('\n'), 1200));
assert(HL[closeIdx].text.trim() === '};', `the struct ends on a line that is not "};" but ${JSON.stringify(HL[closeIdx].text)}`, clip(HL.slice(closeIdx - 5, closeIdx + 2).map((h) => `${h.no}: ${h.text}`).join('\n'), 600));
const structLines = [HL[openIdx].no, HL[closeIdx].no];
const body = HL.slice(openIdx + 1, closeIdx).map((h) => h.text).join('\n');
const stripped = body
  .replace(/^[ \t]*#.*$/gm, ' ')              // no preprocessor inside the struct (asserted below)
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/\/\/[^\n]*/g, ' ');
assert(!/^\s*#/.test(body), 'jni.h has a preprocessor directive inside struct JNINativeInterface_ — the member count would be a guess',
  clip(body.split('\n').filter((l) => /^\s*#/.test(l)).join('\n'), 600));

/*
 * One member declaration per ';' at brace depth 0.  `reserved0..3` are plain
 * `void *` fields and each holds one slot; every other member is a function
 * pointer whose name sits in `(JNICALL *Name)`.
 */
const decls = [];
let cur = '';
for (const ch of stripped) {
  cur += ch;
  if (ch === ';') { decls.push(cur.replace(/\s+/g, ' ').trim()); cur = ''; }
}
assert(cur.trim() === '', 'trailing text after the last ";" inside JNINativeInterface_', clip(cur, 300));
const list = [];
for (const raw0 of decls) {
  const d = raw0.replace(/;\s*$/, '').trim();
  if (!d) continue;
  const fn = /\(\s*(?:JNICALL\s*)?\*\s*(\w+)\s*\)/.exec(d);
  if (fn) { list.push({ name: fn[1], index: list.length, decl: d }); continue; }
  const voidp = /^void\s*\*\s*(\w+)\s*$/.exec(d);
  if (voidp) { list.push({ name: voidp[1], index: list.length, decl: d }); continue; }
  die(`member declaration matched neither a function pointer nor void*: ${JSON.stringify(d)}`);
}
const byName = {};
for (const e of list) {
  assert(!(e.name in byName), `duplicate member ${e.name} in JNINativeInterface_`, JSON.stringify(list.slice(0, 20)));
  byName[e.name] = e.index;
}
/** hard assertions: a shifted parser would not reproduce these two */
if (byName.GetVersion !== 4 || byName.FindClass !== 6) {
  console.error('\n✗ JNIEnv table parse is misaligned.');
  console.error(`  GetVersion  -> ${byName.GetVersion} (must be 4)`);
  console.error(`  FindClass   -> ${byName.FindClass} (must be 6)`);
  console.error('  first 20 parsed members:');
  list.slice(0, 20).forEach((e) => console.error(`    ${String(e.index).padStart(3)}  ${e.name}   «${e.decl}»`));
  die('struct JNINativeInterface_ member order not parsed as reserved0..3 + GetVersion@4 + FindClass@6');
}
const NEED = ['GetVersion', 'FindClass', 'ThrowNew', 'RegisterNatives', 'NewStringUTF', 'GetStringUTFChars',
  'ReleaseStringUTFChars', 'GetStringUTFLength', 'ExceptionClear', 'DeleteLocalRef', 'PushLocalFrame',
  'PopLocalFrame', 'GetObjectClass', 'GetMethodID', 'GetStaticMethodID', 'CallStaticIntMethod'];
for (const n of NEED) assert(n in byName, `JNIEnv table is missing member ${n}`, Object.keys(byName).join(' '));
assert(list[0].name === 'reserved0' && list[3].name === 'reserved3',
  `slots 0..3 are ${list.slice(0, 4).map((e) => e.name).join('/')}, expected reserved0..reserved3`, JSON.stringify(list.slice(0, 6)));
assert(list.length > 200, `only ${list.length} members counted`, JSON.stringify(list.slice(-5)));

/* JNI version constants, read out of the headers (never typed in by hand) */
const jniVersionConsts = {};
const jniVersionLines = [];
for (const [hdr, where] of [[jniH, 'jni.h'], [jniMdH, 'linux/jni_md.h']]) {
  for (const l of hdr.lines) {
    const m = /^\s*#define\s+(JNI_VERSION_\w+)\s+(0x[0-9a-fA-F]+)\s*$/.exec(l.text);
    if (m) { jniVersionConsts[m[1]] = m[2]; jniVersionLines.push(`${where}:${l.no}  ${l.text.trim()}`); }
  }
}
assert(jniVersionConsts.JNI_VERSION_1_8, 'no JNI_VERSION_1_8 #define found in jni.h / jni_md.h', jniVersionLines.join('\n') || '(none)');
assert(jniVersionConsts.JNI_VERSION_1_1 && jniVersionConsts.JNI_VERSION_1_2 && jniVersionConsts.JNI_VERSION_1_4
  && jniVersionConsts.JNI_VERSION_1_6 && jniVersionConsts.JNI_VERSION_10,
  'not every JNI_VERSION_* #define was found', jniVersionLines.join('\n'));
/*
 * The .so's JNI_OnLoad does `return JNI_VERSION_1_8;`.  The runtime check is
 * the successful load above: a version the VM rejects makes JNI_OnLoad fail
 * with UnsatisfiedLinkError, and exitCode would not be 0.
 */
assert(/JNI_OnLoad/.test((G.get('NMD') || '')), 'JNI_OnLoad is not exported, the .so is not the one we think it is', G.get('NMD'));
assert(/return JNI_VERSION_1_8;/.test(readFileSync(join(ROOT, 'jvm-animation', 'java', 'jni', 'jnidemo.c'), 'utf8')),
  'jnidemo.c no longer returns JNI_VERSION_1_8 — re-read the source before quoting the constant', '');

const jniTable = {
  list: list.map((e) => ({ name: e.name, index: e.index })),
  byName,
  total: list.length,
  structLines,
  header: {
    path: '/usr/lib/jvm/java-17-openjdk-amd64/include/jni.h',
    sha256: jniH.sha256,
    lines: HL.length,
    jniMdPath: '/usr/lib/jvm/java-17-openjdk-amd64/include/linux/jni_md.h',
    jniMdSha256: jniMdH.sha256,
  },
  entrySizeBytes: pointerSize,
  tableBytes: list.length * pointerSize,
  jniVersionConsts,
  jniVersionDefines: jniVersionLines,
};

/* ================================================================== *
 * so — cross-checked against the *live* mapping in facts.proc.maps
 * ================================================================== */
const existing = readFacts();
const pmaps = existing.proc && Array.isArray(existing.proc.maps) ? existing.proc.maps : null;
const soRows = pmaps ? pmaps.filter((r) => /libjnidemo\.so$/.test(r.path || '')) : null;
if (pmaps) {
  assert(soRows.length >= 3, `proc.maps in the current facts.js has no libjnidemo.so rows (${soRows.length}) — run extract-facts.mjs first, or this cross-check is worthless`, JSON.stringify((pmaps || []).slice(0, 5)));
}
const so = {
  name: 'libjnidemo.so',
  path: `${TMP}/libjnidemo.so`,
  source: `${JAVA_SRC_WSL}/jni/jnidemo.c`,
  buildCmd: `gcc -shared -fPIC -O0 -I$JAVA_HOME/include -I$JAVA_HOME/include/linux $SRC/jni/jnidemo.c -o $T/libjnidemo.so   # JAVA_HOME=${existing.java?.home || '/usr/lib/jvm/java-17-openjdk-amd64'}`,
  sizeBytes,
  sha256,
  fileDesc: (G.get('FILE') || '').trim(),
  buildId: (/BuildID\[sha1\]=([0-9a-f]+)/.exec(G.get('FILE') || '') || [])[1] ?? null,
  elfClass, machine, type: elfType,
  entryPoint: elf['Entry point address'],
  phdrCount: nPHdr, shdrCount: nSHdr,
  segments, sections, dynsyms,
  exportedJavaSymbols,
  undefinedSymbols: (G.get('NMDYN') || '').split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(/\s+/).pop().replace(/@GLIBC_[\d.]+$/, '')),
  needed, soname, lddOut: lddOut.trim(),
  textKb: +(sizeTextB / 1024).toFixed(3),
  dataKb: +(sizeDataB / 1024).toFixed(3),
  bssKb: +(sizeBssB / 1024).toFixed(3),
  textBytes: sizeTextB, dataBytes: sizeDataB, bssBytes: sizeBssB, decBytes: sizeDecB,
  textSectionBytes: textSec.size, dataSectionBytes: dataSec.size, bssSectionBytes: bssSec.size,
  execSegmentBytes: execSeg.size,
  loadSegments: loadSegs.map((s) => `${s.flags} file 0x${s.offset.toString(16)}+0x${s.size.toString(16)} mem 0x${s.vaddr.toString(16)}+0x${s.memsz.toString(16)}`),
  symbols: nmDefined,
  loadLibraryRun: {
    cmd: `java ${UNIFIED_FLAGS} -Djava.library.path=${TMP} -cp ${TMP}/classes JniDemo   （cwd ${TMP}/run/jni）`,
    stdout: stdoutText,
    stdoutTrimmed,
    stdoutBytes: outBytes,
    stdoutOd: odDump.split('\n').map((l) => l.trim()),
    stderr: stderrRaw,
    exitCode,
    expected: 'HELLO FROM JNI / 42',
  },
  // the address the loader picked in the *measured* process (facts.proc), for
  // the S4 frames: a symbol's runtime address = mappedBase + st_value.
  mappedBase: soRows ? Math.min(...soRows.map((r) => r.start)) : null,
  mappedBaseHex: soRows ? `0x${Math.min(...soRows.map((r) => r.start)).toString(16)}` : null,
  base: soRows ? Math.min(...soRows.map((r) => r.start)) : null,
  mappedRows: soRows ? soRows.map((r) => ({ perm: r.perm, off: r.off, fileOff: r.fileOff, start: r.start, end: r.end, sizeKb: r.sizeKb })) : null,
  _xcheck: {
    writableLoadBytes,
    sizeCmdSource: 'binutils `size` (Berkeley format): text = 只读+可执行的可装载段之和, data = 可写且有内容的段之和, bss = NOBITS 段之和',
    agreesWithSections: bssSec.size === sizeBssB,
  },
};
assert(so._xcheck.agreesWithSections, `.bss (${bssSec.size}B) != size's bss column (${sizeBssB}B)`, G.get('SIZEA'));
assert(sizeTextB > textSec.size, 'the text column should cover more than .text alone', G.get('SIZE'));

if (soRows) {
  const rx = soRows.find((r) => r.perm === 'r-xp');
  assert(rx, 'libjnidemo.so has no r-xp mapping in the measured process', JSON.stringify(soRows));
  assert(rx.fileOff === execSeg.offset, `r-xp row's file offset (0x${rx.fileOff.toString(16)}) != the executable LOAD segment's offset (0x${execSeg.offset.toString(16)})`, JSON.stringify({ rx, execSeg }));
}

/* ================================================================== *
 * provenance + emit
 * ================================================================== */
const captureNote = STAGES.every((s) => s.replayed)
  ? '本轮两个 stage 都是重放缓存（逐字节可重复）；--refresh 会重新编译并重跑一次。'
  : '本轮至少有一个 stage 是重新采集的。';
const PROV = {
  so: {
    cmd: `${so.buildCmd} ；随后 file / readelf -hW -lW -SW -dW -sW --dyn-syms / nm -D --defined-only / nm -D --undefined-only / size / size -A / ldd / stat -c '%n %s bytes' / sha256sum 全部作用在 ${so.path} 上；loadLibraryRun 是 ` + so.loadLibraryRun.cmd,
    out: `${G.get('STAT')}\n${G.get('FILE')}\n\nsize:\n${G.get('SIZE')}\n\nnm -D --defined-only:\n${G.get('NMD')}\n\nreadelf -dW (前 6 行):\n${clip(G.get('DYN'), 600)}\n\n真实运行 stdout（${outBytes}B）: ${JSON.stringify(stdoutText)} (exit ${exitCode})\nod -An -c:\n${odDump}`,
    note: [
      `${so.sizeBytes} 字节的 ELF64 共享对象，${nPHdr} 个 program header（4 个 LOAD：R / R E / R / R W）、${nSHdr} 个 section header、.dynsym ${dynCountHdr} 项。`,
      `导出面用两条独立命令对过：nm -D --defined-only 恰好 4 个符号（${exportedJavaSymbols.join(' / ')}），readelf -sW --dyn-syms 的 st_value 与 nm 一列不差（已断言）；未定义符号只有 libc 的那几个（${so.undefinedSymbols.join(' / ')}），DT_NEEDED = [${needed.join(', ')}]，所以 dlopen 它只需要 libc。`,
      `text/data/bss 三栏是 binutils \`size\` 的口径（${sizeTextB}/${sizeDataB}/${sizeBssB} 字节，换算成 KB 写进 textKb/dataKb/bssKb，dec=${sizeDecB} 已断言等于三者之和）；同一次 \`size -A\` 的逐节数字与 \`readelf -SW\` 一一对过（已断言，28 个具名节全等）。.text 本体是 ${textSec.size}B、.data ${dataSec.size}B、.bss ${bssSec.size}B；可写 LOAD 段合计 ${writableLoadBytes}B。`,
      `JNI_OnLoad=0x${(dynsyms.find((s) => s.name === 'JNI_OnLoad').value).toString(16)}、nativeAdd=0x${nativeAdd.value.toString(16)}(+${nativeAdd.size}B)、nativeUpper=0x${nativeUpper.value.toString(16)}(+${nativeUpper.size}B)——都是相对 .so 的链接期地址，运行时地址 = so.mappedBase + 这个值（${so.mappedBaseHex} 是实测进程 Hold JniDemo 里 r--p 首段的 start，取自 facts.proc.maps，与 r-xp 段的 fileOff 0x${execSeg.offset.toString(16)} 对上后已断言）。`,
      `loadLibraryRun 是真的把库装起来跑了一遍：System.loadLibrary("jnidemo") → dlopen，stdout 实测 ${JSON.stringify(stdoutText)}（${outBytes} 字节，od -c 里最后一个字节是 \\n），exit ${exitCode}；stderr ${stderrRaw ? JSON.stringify(stderrRaw) : '为空'}。`,
      'so.base 是给 js/steps/298-s4-bind.js 用的别名（等于 mappedBase，绝对地址，随 ASLR 变，只用于取证抽屉里的 hover）；帧表要画相对量就减 proc.mapsBase。',
      captureNote,
    ].join('\n'),
  },
  jniTable: {
    cmd: `sed -n ${structLines[0]},${structLines[1]}p /usr/lib/jvm/java-17-openjdk-amd64/include/jni.h（脚本里是 cat -n 整份再按花括号配对取结构体），成员声明按 ; 切开后逐个编号；sizeof(void*) 由 gcc 现编现跑 ptrsize.c 得到`,
    out: `struct JNINativeInterface_ = jni.h 第 ${structLines[0]}–${structLines[1]} 行，共 ${list.length} 个成员。\n前 10 项：\n${list.slice(0, 10).map((e) => `${e.index}  ${e.name}`).join('\n')}\n要查的 16 项：${NEED.map((n) => `${n}=${byName[n]}`).join(' ')}\njni.h sha256=${jniH.sha256}\njni_md.h sha256=${jniMdH.sha256}`,
    note: [
      '下标是数出来的，不是查表抄的：reserved0/reserved1/reserved2/reserved3 各占一格（0..3），从 GetVersion 起才是 4，FindClass 落在 6 —— 这两条写成了硬断言，错位就 exit 1 并打印解析到的前 20 项。',
      `编号规则：结构体内每个以 ; 结尾的成员声明 = 一格；函数指针名字取自由针号括号里的 (*Name)（JNICALL 在 linux/jni_md.h 里被 #define 成空，所以文本上是 \`(JNICALL *GetVersion)\`）。总共 ${list.length} 格，即 JNI 函数表占 ${list.length} × ${pointerSize}B = ${jniTable.tableBytes}B。`,
      `GetStringUTFChars=${byName.GetStringUTFChars}、NewStringUTF=${byName.NewStringUTF}、ReleaseStringUTFChars=${byName.ReleaseStringUTFChars}、GetStringUTFLength=${byName.GetStringUTFLength}、ThrowNew=${byName.ThrowNew}、RegisterNatives=${byName.RegisterNatives}；按 env->functions 的取址公式，调用点的地址 = *(env + ${byName.GetStringUTFChars}×${pointerSize})。`,
      `JNI_VERSION_* 常量是从头文件里的 #define 读的（jniVersionDefines 带文件名+行号，见 jniVersionConsts），JNI_OnLoad 返回的就是其中的 JNI_VERSION_1_8 = ${jniVersionConsts.JNI_VERSION_1_8}；能装起来本身就证明 VM 接受这个版本。`,
      captureNote,
    ].join('\n'),
  },
};

const res = writeFacts({ so, jniTable, _provenance: PROV });
console.log(`✓ facts.js native keys written (${res.bytes} bytes) — keys: ${res.keys.join(', ')}`);
console.log(`  so          = ${so.path} ${so.sizeBytes}B sha256 ${so.sha256.slice(0, 16)}… segments ${segments.length} sections ${sections.length} dynsyms ${dynsyms.length}`);
console.log(`  so.exports  = ${exportedJavaSymbols.join(', ')}`);
console.log(`  so.run      = exit ${exitCode} stdout ${JSON.stringify(stdoutText)} (${outBytes}B)`);
console.log(`  jniTable    = ${list.length} 项（jni.h ${structLines[0]}–${structLines[1]}）GetVersion=${byName.GetVersion} FindClass=${byName.FindClass} GetStringUTFChars=${byName.GetStringUTFChars} NewStringUTF=${byName.NewStringUTF} ThrowNew=${byName.ThrowNew} RegisterNatives=${byName.RegisterNatives}`);
console.log(`  capture     = ${MODE === 'none' ? 'no cache (--nocache)' : MODE === 'refresh' ? 'fresh (--refresh)' : 'replayed from cache'} · capturedAt ${captureStamp()}`);
