// jvm-animation/tools/facts-util.mjs
// Shared helpers for extract-facts.mjs / extract-jni.mjs.
// Zero npm dependencies. Runs on Windows Node; shells out to wsl.exe for Linux.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
/** repo root, seen from Windows */
export const ROOT = join(HERE, '..', '..');
/** repo root, seen from inside WSL */
export const REPO_WSL = '/mnt/d/Dev/Tools/linux-0.11-docker';
export const JAVA_SRC_WSL = `${REPO_WSL}/jvm-animation/java`;
/** scratch dir inside WSL — every intermediate artifact stays out of the repo */
export const TMP = '/tmp/jvm-facts';
export const WSL_DISTRO = process.env.JVM_FACTS_WSL || 'Ubuntu-24.04';
export const FACTS_JS = join(ROOT, 'jvm-animation', 'js', 'data', 'facts.js');

/**
 * The one parameter set every measured JVM gets (implementation doc §十).
 * Deviations from the doc's literal string are recorded in `_provenance.cmd`
 * and in docs/superpowers/notes/2026-09-21-jvm-facts.md:
 *   · the three -Xlog configs cannot be comma-joined into one argument
 *     (HotSpot: "Invalid decorator 'os+loading=debug'"), so they are three
 *     separate -Xlog options;
 *   · tag `loading` does not exist in 17 -> `library` (the tag set that really
 *     logs "Loaded library …");
 *   · tag `thread_start` does not exist in 17 -> `os+thread`.
 */
export const UNIFIED_FLAGS = '-Xms64m -Xmx64m -XX:-UseAdaptiveSizePolicy -XX:NativeMemoryTracking=summary';
export const UNIFIED_LOGS =
  '-Xlog:gc+heap+coops=debug:file=gc.log:uptime ' +
  '-Xlog:library=debug:file=mmap.log:uptime ' +
  '-Xlog:os+thread=debug:file=thr.log:uptime';
export const UNIFIED_CMD = `java ${UNIFIED_FLAGS} ${UNIFIED_LOGS} -Djava.library.path=${TMP} -cp ${TMP}/classes <Main>`;

/** Common bash prelude for every stage script. */
export const PRELUDE = [
  'set -u',
  'export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64',
  'export PATH=$JAVA_HOME/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  'export LC_ALL=C',
  `T=${TMP}`,
  `SRC=${JAVA_SRC_WSL}`,
  `U='${UNIFIED_FLAGS}'`,
  `XLOG='${UNIFIED_LOGS}'`,
  'mkdir -p $T/classes $T/raw $T/run',
  '',
].join('\n');

/**
 * Run `script` with `bash -s` inside WSL.  Everything (including the heredocs
 * holding the probe sources) goes in through stdin, which sidesteps every
 * MSYS/cmd.exe quoting problem seen with `bash -lc '…'`.
 */
export function wsl(script, { timeout = 600000, label = 'wsl' } = {}) {
  const r = spawnSync('wsl.exe', ['-d', WSL_DISTRO, '--', 'bash', '-s'], {
    input: Buffer.from(script, 'utf8'),
    maxBuffer: 512 * 1024 * 1024,
    timeout,
  });
  if (r.error) die(`${label}: cannot spawn wsl.exe: ${r.error.message}`);
  const out = decode(r.stdout);
  const err = decode(r.stderr);
  if (r.status !== 0) {
    process.stderr.write(`\n--- ${label}: bash exit ${r.status} ---\nstderr:\n${err}\nstdout tail:\n${tail(out)}\n`);
    die(`${label} failed (exit ${r.status})`);
  }
  if (err.trim() !== '') process.stderr.write(`--- ${label}: stderr ---\n${err}\n`);
  return out;
}

function decode(buf) {
  if (!buf || buf.length === 0) return '';
  let s;
  // wsl.exe may emit UTF-16LE, with or without BOM, or mixed with NUL padding.
  if (buf[0] === 0xff && buf[1] === 0xfe) s = buf.toString('utf16le');
  else if (buf.indexOf(0) >= 0 && buf.length % 2 === 0) s = buf.toString('utf16le');
  else s = buf.toString('utf8');
  return s.replace(/\r\n/g, '\n').replace(/\u0000/g, '').replace(/^/, '');
}

/** Split a stage's stdout on `@@@NAME` markers. */
export function blocks(out) {
  const map = new Map();
  let cur = null;
  for (const line of out.split('\n')) {
    const m = /^@@@([A-Za-z0-9_.-]+)\s*$/.exec(line);
    if (m) {
      cur = m[1];
      map.set(cur, []);
      continue;
    }
    if (cur) map.get(cur).push(line);
  }
  const trimmed = new Map();
  for (const [k, v] of map) trimmed.set(k, v.join('\n').replace(/^\n+/, '').replace(/\s+$/, ''));
  return trimmed;
}

/** Fetch one raw artifact back out of WSL as text (for the notes doc). */
export function wslCat(path, { label = 'cat' } = {}) {
  return wsl(`cat ${path}\n`, { label });
}

/* ------------------------------------------------------------------ *
 * capture cache — the only way "re-run ⇒ byte-identical facts.js" can
 * be true at all: every measured number below comes out of a live JVM,
 * so a *fresh* capture always moves ASLR base, PIDs, thread tids, NMT
 * counters.  Re-running the extractor therefore replays the stored raw
 * stage output instead of re-measuring, unless `--refresh` is given.
 *   cache dir:  <os.tmpdir()>/jvm-facts-capture/<label>.txt   (never in the repo)
 *   <label>.t  holds a fixed mtime so the recorded capture stamp is stable.
 * ------------------------------------------------------------------ */
export const CAPTURE_DIR = join(tmpdir(), 'jvm-facts-capture');
let captureMode = 'replay';
const TOUCHED = new Set();

/** `node tool.mjs --refresh` re-measures everything; default replays the cache. */
export function initCapture(argv = process.argv) {
  if (argv.includes('--refresh')) captureMode = 'refresh';
  if (argv.includes('--cache')) captureMode = 'replay';
  if (argv.includes('--nocache')) captureMode = 'none';
  return captureMode;
}
export function captureModeNow() { return captureMode; }

const slug = (s) => s.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * Run a stage through `wsl()` once, then keep its stdout.  Returns
 * `{ text, replayed }` — the flag lets the caller print an honest
 * "⟲ replayed capture" line instead of implying a fresh measurement.
 */
export function capture(key, script, opts = {}) {
  const file = join(CAPTURE_DIR, `${slug(key)}.txt`);
  if (captureMode !== 'refresh' && captureMode !== 'none' && existsSync(file)) {
    TOUCHED.add(file);
    return { text: readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), replayed: true };
  }
  const text = wsl(script, opts);
  if (captureMode !== 'none') {
    mkdirSync(CAPTURE_DIR, { recursive: true });
    writeFileSync(file, text, 'utf8');
    TOUCHED.add(file);
  }
  return { text, replayed: false };
}

/** `capture()` for callers that just want the text (the old `wsl()` shape). */
export function captureText(key, script, opts = {}) {
  return capture(key, script, opts).text;
}

/** Newest mtime among the stages this run used = when the evidence was taken. */
export function captureStamp() {
  let best = 0;
  for (const f of TOUCHED) {
    try { best = Math.max(best, statSync(f).mtimeMs); } catch { /* ignore */ }
  }
  return best ? new Date(best).toISOString() : null;
}

export function die(msg) {
  console.error(`\n✗ extract aborted: ${msg}`);
  process.exit(1);
}

/** Assertion that prints the raw output it choked on — never a silent 0. */
export function assert(cond, what, raw) {
  if (cond) return;
  console.error(`\n✗ parse failed: ${what}`);
  if (raw !== undefined) console.error(`--- raw output starts here ---\n${clip(String(raw), 4000)}\n--- raw output ends ---`);
  process.exit(1);
}

export function clip(s, n) {
  return s.length <= n ? s : `${s.slice(0, n)}\n…[truncated ${s.length - n} chars]`;
}

export function tail(s, n = 40) {
  const l = s.split('\n');
  return l.slice(-n).join('\n');
}

export function num(v, what, raw) {
  assert(v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)), `expected a number, got ${JSON.stringify(v)} for ${what}`, raw);
  return Number(v);
}

/** hex string (0x…) -> JS number; assert on failure */
export function hex(s, what, raw) {
  const m = /0x([0-9a-fA-F]{1,15})/.exec(s);
  assert(m, `expected a hex address in ${JSON.stringify(s)} (${what})`, raw);
  return Number(BigInt(`0x${m[1]}`));
}

/* ------------------------------------------------------------------ *
 * facts.js I/O — both scripts merge into the same file.
 *   body = pure JSON, so the file is both a valid browser script and
 *   machine-readable by the sibling script (text slice + JSON.parse).
 * ------------------------------------------------------------------ */

const HEADER = [
  '// GENERATED BY tools/extract-facts.mjs + tools/extract-jni.mjs — DO NOT EDIT',
  '// 复跑：node jvm-animation/tools/extract-facts.mjs && node jvm-animation/tools/extract-jni.mjs',
  '//   （顺序无要求：两个脚本各自读出 facts.js 里的对象、并入自己的键、整体写回）',
  '// 复跑默认重放 <tmp>/jvm-facts-capture 里的原始采集 ⇒ 逐字节相同的 facts.js；',
  '//   加 --refresh 才重新量一遍（那时 ASLR/PID 类字段会变，见 proc.baseChosen 与 generated.capturedAt）。',
  '// 环境：WSL Ubuntu-24.04 / OpenJDK 17.0.20+8。每个顶层键的取值命令见 _provenance。',
].join('\n');

/** canonical key order of the emitted object */
export const KEY_ORDER = [
  'java', 'cmd', 'mem', 'heap', 'nmt', 'pools', 'flags', 'threads', 'proc',
  'so', 'jniTable', 'objSizes', 'modules', 'launcher', 'syscallSeq', '_provenance',
];

export function readFacts(file = FACTS_JS) {
  if (!existsSync(file)) return {};
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const i = text.indexOf('window.JVM_FACTS =');
  if (i < 0) die(`${file} exists but has no \`window.JVM_FACTS =\` assignment — refusing to overwrite it`);
  const open = text.indexOf('{', i);
  const close = text.lastIndexOf('}');
  if (open < 0 || close <= open) die(`${file}: cannot locate the object literal`);
  let obj;
  try {
    obj = JSON.parse(text.slice(open, close + 1));
  } catch (e) {
    die(`${file}: existing object is not JSON-parseable (${e.message}) — delete it and re-run both extractors`);
  }
  return obj;
}

export function writeFacts(partial, file = FACTS_JS) {
  const existing = existsSync(file) ? readFacts(file) : {};
  const merged = { ...existing, ...partial };
  if (existing._provenance || partial._provenance) {
    merged._provenance = { ...(existing._provenance || {}), ...(partial._provenance || {}) };
  }
  const ordered = {};
  for (const k of KEY_ORDER) if (k in merged) ordered[k] = merged[k];
  for (const k of Object.keys(merged)) if (!(k in ordered)) ordered[k] = merged[k];
  const body = JSON.stringify(ordered, null, 2);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${HEADER}\nwindow.JVM_FACTS = ${body};\n`, 'utf8');
  return { bytes: Buffer.byteLength(body, 'utf8') + HEADER.length + 24, keys: Object.keys(ordered) };
}

/* -------------------------------------------------------------- *
 * /proc parsing (shared shape; used by extract-facts.mjs)
 * -------------------------------------------------------------- */

/** `/proc/<pid>/maps` -> rows with numeric addresses. */
export function parseMaps(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]+)-([0-9a-f]+) (\r|-{1}[w-]{1})(p|x|-)(x|-)(p|-) ([0-9a-f]+) (\S+) (\d+)\s*(.*)$/.exec(line);
    if (!m) {
      const m2 = /^([0-9a-f]+)-([0-9a-f]+) (\S{4}) ([0-9a-f]+) (\S+) (\d+)\s*(.*)$/.exec(line);
      if (!m2) {
        if (/^[0-9a-f]+-[0-9a-f]+ /.test(line)) die(`unparsable /proc/maps line: ${line}`);
        continue;
      }
      rows.push({
        start: Number(BigInt(`0x${m2[1]}`)), end: Number(BigInt(`0x${m2[2]}`)),
        perm: m2[3], off: Number(BigInt(`0x${m2[4]}`)), dev: m2[5], inode: Number(m2[6]),
        path: m2[7].trim(),
      });
      continue;
    }
    rows.push({
      start: Number(BigInt(`0x${m[1]}`)), end: Number(BigInt(`0x${m[2]}`)),
      perm: m[3] + m[4] + m[5] + m[6], off: Number(BigInt(`0x${m[7]}`)), dev: m[8],
      inode: Number(m[9]), path: m[10].trim(),
    });
  }
  return rows;
}

/** `/proc/<pid>/smaps` -> { 'start-end': { Rss, Pss, Size } } keyed by start address. */
export function parseSmaps(text) {
  const byStart = new Map();
  let cur = null;
  for (const line of text.split('\n')) {
    const h = /^([0-9a-f]+)-([0-9a-f]+) (\S{4}) /.exec(line);
    if (h) {
      cur = Number(BigInt(`0x${h[1]}`));
      byStart.set(cur, { start: cur, end: Number(BigInt(`0x${h[2]}`)), perm: h[3] });
      continue;
    }
    if (!cur && cur !== 0) continue;
    const kv = /^(\w+):\s+(\d+) kB/.exec(line);
    if (kv && cur !== null) byStart.get(cur)[kv[1]] = Number(kv[2]);
  }
  return byStart;
}

export function parseKbList(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = /^(\w+):\s+(\d+) kB/.exec(line);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}
