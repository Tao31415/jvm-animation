#!/usr/bin/env node
/*
 * jvm-animation/tools/extract-javap.mjs
 *
 * 离线抽取脚本：把四个被测程序（+ 动画要走进的 JDK 17 库类）的
 *   真实字节码 / 常量池 / LineNumberTable / LocalVariableTable / StackMapTable / 异常表
 * 烘成一个纯数据文件 js/data/sources.js。
 * 这是全项目字节码数值的唯一来源 —— 动画里不许手打任何一条指令。
 *
 * 用法：
 *   node jvm-animation/tools/extract-javap.mjs                 # 默认：WSL Ubuntu-24.04 的 javac/javap
 *   node jvm-animation/tools/extract-javap.mjs --out <path>    # 覆盖输出路径
 *   node jvm-animation/tools/extract-javap.mjs --jdk win       # 退回 Windows 本机 JDK（字节码与平台无关）
 *   node jvm-animation/tools/extract-javap.mjs --distro <名>   # 换 WSL 发行版
 *   node jvm-animation/tools/extract-javap.mjs --keep-tmp      # 保留临时 class 目录
 *
 * 口径（对齐 docs/superpowers/specs/2026-09-21-jvm-animation-implementation.md §一/§5.1/§5.4 与
 *       2026-09-21-jvm-animation-design.md §四/§七）：
 *  1) 事实基线钉在 WSL Ubuntu-24.04 的 OpenJDK 17.0.20+8，与 extract-facts.mjs 同一份 JVM。
 *  2) 被测程序一律用 **默认 javac**（= -g:lines,source）编译：class 体积与常量池项数才能跟
 *     §四/§七 的实测值对账（Hello 422B / CP 28 项 / major 61 / this_class #21 / fields 0 / methods 2）。
 *     javac -g 会往常量池里塞局部变量名 ⇒ 体积飘掉。LocalVariableTable 另外从 **javac -g** 的
 *     同一批源码里取（-g 只多属性、不改 Code 数组），两个构建的指令序列与 LineNumberTable
 *     必须逐条一致，否则 exit 1。
 *  3) javap 的原始 stdout 全量剪到 tools/.javap-raw/（中间产物，已追加进 .gitignore，可删）。
 *     .class 不落进仓库：临时目录在 WSL 的 /tmp（或本机 %TEMP%），跑完就 rm -rf。
 *  4) 每个 class 另外按 **原始字节** 解析 class 文件头 + 字段表 + 方法表，交叉验证 javap 的文本
 *     （magic / minor / major / access / this_class / super_class / 三个 count / 每个方法的
 *      flags 与 code_length）。对不上 → exit 1 并打印差异，绝不静默写 0。
 *
 * bciToLine 补全规则（写死在这里，渲染层不许再猜）：
 *   javac 不给每条指令都标行号；某条指令的行号 = 「start_bci ≤ 该 bci 的最大 start_bci 所属行」。
 *   例：Hello.main 的 javap -l 只有 line 3:0 / line 4:3 / line 5:10，
 *       2: astore_1 落在 0 与 3 之间 ⇒ 归 line 3 ⇒ bciToLine = {0:3, 2:3, 3:4, 6:4, 7:4, 10:5}。
 *   补完必须反向自证：LineNumberTable 里显式出现的每条 line N: bci 都要满足 bciToLine[bci] === N；
 *   同一个 bci 被标到两个不同行（javac 理论上不会这样，真出现就是 javap 格式变了）也 exit 1。
 *
 * 指令 size（该指令占的字节数）= opcode 1 字节 + 操作数宽度（表见 OPCODE_OPERAND_BYTES）。
 *   tableswitch / lookupswitch / wide 是变长（含 0~3 字节对齐填充），**不去解码字节码流**，
 *   它们的 size 直接从 javap 给的偏移表读：size = 下一条指令的 bci − 本条 bci；
 *   方法最后一条用 code_length − bci（code_length 来自 class 原始字节）。
 *   其余指令按宽度表算，并且断言「相邻两条 bci 之差 == 前一条 size」与「Σsize == code_length」。
 *   ⇒ 输出里 instrs[].size 恒为数字，不会出现 null。
 *
 * native / abstract 方法没有 Code 属性：codeLength:0、instrs:[]、maxStack/maxLocals:null、
 *   行号表/局部表/异常表为空、native/abstract 标志为 true —— JniDemo.nativeAdd 与
 *   Thread.start0 就是这个形状，不许为了凑数据编指令。
 *
 * Multi.java 的 lambda：invokedynamic 的目标类 Multi$$Lambda$NNN 由 LambdaMetafactory 运行时生成，
 *   class 文件里不存在 ⇒ 不伪造，只在条目上留 notes，动画侧自己标 inferred。
 *
 * 为什么 .javap-raw 里的文件名用 '-' 不用 '$'：wsl.exe 传参时会过一层 shell，
 *   `Shapes$Circle.class` 里的 `$Circle` 被当变量展开吃掉（实测退化成 Shapes.class）。
 *   所以 class 先复制成扁化名再喂 javap，中间产物也叫 <flat(key)>.javap.txt / .javap-g.txt /
 *   .class.b64（flat = key 里的 '$' 换成 '-'）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/* ==================================================================== 配置 */

const HERE = path.dirname(fileURLToPath(import.meta.url));   // <root>/jvm-animation/tools
const APP = path.dirname(HERE);                              // <root>/jvm-animation
const REPO = path.dirname(APP);
const JAVA_DIR = path.join(APP, 'java');
const RAW_DIR = path.join(HERE, '.javap-raw');
const DEFAULT_OUT = path.join(APP, 'js', 'data', 'sources.js');

/** 被测程序：一个 class 文件一条目（嵌套类各占一条，共享同一份 .java 源码行）。 */
const OURS = [
  { key: 'Hello.java', cls: 'Hello.class', src: 'Hello.java' },
  { key: 'Shapes.java', cls: 'Shapes.class', src: 'Shapes.java' },
  { key: 'Shapes$Shape.java', cls: 'Shapes$Shape.class', src: 'Shapes.java' },
  { key: 'Shapes$Circle.java', cls: 'Shapes$Circle.class', src: 'Shapes.java' },
  { key: 'Shapes$Square.java', cls: 'Shapes$Square.class', src: 'Shapes.java' },
  { key: 'Shapes$Resolvable.java', cls: 'Shapes$Resolvable.class', src: 'Shapes.java' },
  { key: 'Multi.java', cls: 'Multi.class', src: 'Multi.java',
    notes: 'lambda 目标由 LambdaMetafactory 运行时生成，字节码不在 class 文件里' },
  { key: 'JniDemo.java', cls: 'JniDemo.class', src: 'JniDemo.java' },
];

/** S4 的 C 源码：kind:'c'，只有源码行（.so 的段表/符号是 facts.js 的活）。 */
const CSRC = [{ key: 'jnidemo.c', file: path.join('jni', 'jnidemo.c') }];

/**
 * 要烘进来的运行时镜像类。methods = **方法名白名单**（同名全部重载都收，null = 全收），
 * 覆盖动画下钻链：PrintStream.println → writeln → write / ensureOpen / newLine / flushBuffer。
 */
const LIBS = [
  { key: 'java.io.PrintStream', jrt: 'java.base/java/io/PrintStream.class',
    methods: ['println', 'print', 'write', 'writeln', 'writeBytes', 'newLine', 'ensureOpen', 'flush'] },
  // JDK 17 的 PrintStream 里没有 flushBuffer —— writeln() 调的是 BufferedWriter.flushBuffer /
  // OutputStreamWriter.flushBuffer，下钻链要落到 java.io.BufferedWriter 这一层。
  // 同理 BufferedWriter 自己没有 write(String)，那是父类 java.io.Writer 的方法 ⇒ 一并烘进来。
  { key: 'java.io.BufferedWriter', jrt: 'java.base/java/io/BufferedWriter.class',
    methods: ['write', 'newLine', 'flushBuffer', 'ensureOpen', 'flush'] },
  { key: 'java.io.Writer', jrt: 'java.base/java/io/Writer.class',
    methods: ['write', 'newLine', 'flush', 'close'] },
  { key: 'java.lang.String', jrt: 'java.base/java/lang/String.class', methods: ['valueOf'] },
  { key: 'java.lang.System', jrt: 'java.base/java/lang/System.class', methods: ['<clinit>', 'setOut0', 'loadLibrary'] },
  { key: 'java.lang.Thread', jrt: 'java.base/java/lang/Thread.class', methods: ['start', 'run', 'join', 'start0', 'exit'] },
  { key: 'java.lang.Object', jrt: 'java.base/java/lang/Object.class', methods: ['<init>'] },
  { key: 'java.lang.Runnable', jrt: 'java.base/java/lang/Runnable.class', methods: null },
  { key: 'java.lang.invoke.LambdaMetafactory', jrt: 'java.base/java/lang/invoke/LambdaMetafactory.class', methods: ['metafactory'] },
];

/** 设计文档 §四 / §七 已实测的数：不一致就 exit 1 并打印差异。 */
const EXPECTED = {
  'Hello.java': {
    bytes: 422, cpItems: 28, thisClass: 21, major: 61, fields: 0, methods: 2, instrs: 9,
    'main:([Ljava/lang/String;)V': {
      instrs: 6, maxStack: 2, maxLocals: 2,
      ops: 'ldc astore_1 getstatic aload_1 invokevirtual return',
      lnt: [[3, 0], [4, 3], [5, 10]],
      bciToLine: { 0: 3, 2: 3, 3: 4, 6: 4, 7: 4, 10: 5 },
      lineToBci: { 3: [0, 2], 4: [3, 6, 7], 5: [10] },
    },
  },
  'Shapes.java': { bytes: 1382, instrs: 47 },
  'Shapes$Shape.java': { bytes: 857, instrs: 7 },
  'Shapes$Circle.java': { bytes: 470, instrs: 16 },
  'Shapes$Square.java': { bytes: 460, instrs: 14 },
  'Multi.java': { bytes: 1429, instrs: 58 },
  'JniDemo.java': {
    methods: 5,
    'nativeAdd:(II)I': { native: true, instrs: 0 },
    'nativeUpper:(Ljava/lang/String;)Ljava/lang/String;': { native: true, instrs: 0 },
  },
};

/* ============================================== 指令宽度表（JVMS §6.5 各助记符） */

const OPCODE_OPERAND_BYTES = (() => {
  const t = Object.create(null);
  const set = (names, n) => { for (const x of names) t[x] = n; };
  set([
    'nop', 'aconst_null',
    'iconst_m1', 'iconst_0', 'iconst_1', 'iconst_2', 'iconst_3', 'iconst_4', 'iconst_5',
    'lconst_0', 'lconst_1', 'fconst_0', 'fconst_1', 'fconst_2', 'dconst_0', 'dconst_1',
    'aaload', 'baload', 'caload', 'saload', 'iastore', 'lastore', 'fastore', 'dastore',
    'aastore', 'bastore', 'castore', 'sastore',
    'pop', 'pop2', 'dup', 'dup_x1', 'dup_x2', 'dup2', 'dup2_x1', 'dup2_x2', 'swap',
    'iadd', 'ladd', 'fadd', 'dadd', 'isub', 'lsub', 'fsub', 'dsub', 'imul', 'lmul', 'fmul', 'dmul',
    'idiv', 'ldiv', 'fdiv', 'ddiv', 'irem', 'lrem', 'frem', 'drem',
    'ineg', 'lneg', 'fneg', 'dneg', 'ishl', 'lshl', 'ishr', 'lshr', 'iushr', 'lushr',
    'iand', 'land', 'ior', 'lor', 'ixor', 'lxor',
    'i2l', 'i2f', 'i2d', 'l2i', 'l2f', 'l2d', 'f2i', 'f2l', 'f2d', 'd2i', 'd2l', 'd2f',
    'lcmp', 'fcmpl', 'fcmpg', 'dcmpl', 'dcmpg',
    'ireturn', 'lreturn', 'freturn', 'dreturn', 'areturn', 'return',
    'arraylength', 'athrow', 'monitorenter', 'monitorexit',
    // i2b/i2c/i2s 不在 JVMS 17 §6.5 里，是 17.0.x CPU 构建的 JDK 类里出现的精确窄化指令
    // （Ubuntu 的 17.0.20+8 编 java.lang.String 时就用上了）；1 字节、无操作数。
    'i2b', 'i2c', 'i2s',
  ], 0);
  for (const p of ['i', 'l', 'f', 'd', 'a']) {
    for (let n = 0; n < 4; n++) { set([`${p}load_${n}`, `${p}store_${n}`], 0); }
    set([`${p}load`, `${p}store`], 1);
    set([`${p}load_w`, `${p}store_w`], 2);          // javac 不发，宽度照样登记
  }
  set(['bipush', 'ldc', 'newarray', 'ret'], 1);
  set(['sipush', 'ldc_w', 'ldc2_w', 'iinc',
    'getstatic', 'putstatic', 'getfield', 'putfield',
    'invokevirtual', 'invokespecial', 'invokestatic',
    'new', 'anewarray', 'checkcast', 'instanceof',
    'ifeq', 'ifne', 'iflt', 'ifge', 'ifgt', 'ifle', 'ifnull', 'ifnonnull',
    'if_icmpeq', 'if_icmpne', 'if_icmplt', 'if_icmpge', 'if_icmpgt', 'if_icmple',
    'if_acmpeq', 'if_acmpne', 'if_acmplt', 'if_acmpge', 'if_acmpgt', 'if_acmple',
    'goto', 'jsr'], 2);
  set(['invokeinterface', 'invokedynamic'], 4);      // index u2 + count/0 u1 + 0 u1
  set(['multianewarray'], 3);                        // index u2 + dimensions u1
  set(['tableswitch', 'lookupswitch', 'wide'], 'v'); // 变长 ⇒ size 从 javap 偏移表读
  return t;
})();

const VARIABLE_SIZE = new Set(['tableswitch', 'lookupswitch', 'wide']);
const BRANCH_OPS = new Set(['goto', 'jsr',
  'ifeq', 'ifne', 'iflt', 'ifge', 'ifgt', 'ifle', 'ifnull', 'ifnonnull',
  'if_icmpeq', 'if_icmpne', 'if_icmplt', 'if_icmpge', 'if_icmpgt', 'if_icmple',
  'if_acmpeq', 'if_acmpne', 'if_acmplt', 'if_acmpge', 'if_acmpgt', 'if_acmple']);
const SWITCH_OPS = new Set(['tableswitch', 'lookupswitch']);
const CP_KIND_TAG = {
  Utf8: 1, Integer: 3, Float: 4, Long: 5, Double: 6, Class: 7, String: 8,
  Fieldref: 9, Methodref: 10, InterfaceMethodref: 11, NameAndType: 12,
  MethodHandle: 15, MethodType: 16, Dynamic: 17, InvokeDynamic: 18, Module: 19, Package: 20,
};
const TAG_NAME = Object.fromEntries(Object.entries(CP_KIND_TAG).map(([k, v]) => [v, k]));
const KNOWN_CODE_BLOCKS = new Set(['LineNumberTable', 'LocalVariableTable', 'LocalVariableTypeTable',
  'Exception table', 'StackMapTable', 'CharacterNumbers table']);

/* ========================================================== CLI 与断言工具 */

const PROBLEMS = [];
const WARN = [];
function fail(msg) {                                   // 立刻退出：解析不了/格式漂移
  if (PROBLEMS.length) { report(); }
  process.stderr.write(`\n[extract-javap] FAIL: ${msg}\n`);
  process.exit(1);
}
function check(cond, msg) { if (!cond) PROBLEMS.push(msg); return !!cond; }
function report() {
  const uniq = [...new Set(PROBLEMS)];
  process.stderr.write(`\n[extract-javap] ${uniq.length} 处对账失败：\n`);
  for (const p of uniq) process.stderr.write(`  ✗ ${p}\n`);
}
function die() { if (PROBLEMS.length) { report(); process.exit(1); } }

const argv = process.argv.slice(2);
const OPTS = { out: DEFAULT_OUT, jdk: 'wsl', distro: 'Ubuntu-24.04', keepTmp: false, parseOnly: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--out') OPTS.out = path.resolve(argv[++i]);
  else if (a === '--jdk') OPTS.jdk = argv[++i];
  else if (a === '--win') OPTS.jdk = 'win';
  else if (a === '--distro') OPTS.distro = argv[++i];
  else if (a === '--keep-tmp') OPTS.keepTmp = true;
  else if (a === '--parse-only') OPTS.parseOnly = true;
  else if (a === '--help' || a === '-h') {
    process.stdout.write('用法: node tools/extract-javap.mjs [--out <path>] [--jdk wsl|win] [--distro <名>] [--keep-tmp] [--parse-only]\n');
    process.exit(0);
  } else fail(`未知参数 ${a}（--help 看用法）`);
}
if (!['wsl', 'win'].includes(OPTS.jdk)) fail(`--jdk 只能是 wsl|win，收到 ${OPTS.jdk}`);

const flat = (s) => s.replace(/\$/g, '-');
const shq = (s) => s.replace(/[`"\\$]/g, (c) => '\\' + c);            // bash 双引号内安全
const toMnt = (p) => {
  const q = p.replace(/\\/g, '/');
  const m = /^([A-Za-z]):\/(.*)$/.exec(q);
  if (!m) fail(`无法把 Windows 路径转成 /mnt 形式：${p}`);
  if (m[2].includes("'")) fail(`路径里有单引号，bash 传参会崩：${p}`);
  return `/mnt/${m[1][0].toLowerCase()}/${m[2]}`;
};

const JAVAP_ARGS = ['-v', '-p', '-l'];     // -v 已含 -c；-l 出 LineNumberTable/LocalVariableTable

/* ================================================== 采集：javac + javap + class 字节 */

const JRT_HELPER = `// 中间产物（可删）：从 jrt:/ 里把类的原始字节 base64 打到 stdout，一行一个。
import java.net.URI;
import java.nio.file.*;
import java.util.Base64;
public class JrtB64 {
  public static void main(String[] a) throws Exception {
    FileSystem fs = FileSystems.getFileSystem(URI.create("jrt:/"));
    for (String p : a) {
      byte[] b = Files.readAllBytes(fs.getPath("/modules/" + p));
      System.out.println(p + "\\t" + b.length + "\\t" + Base64.getEncoder().withoutPadding().encodeToString(b));
    }
  }
}
`;

function collectWsl() {
  fs.writeFileSync(path.join(RAW_DIR, 'JrtB64.java'), JRT_HELPER, 'utf8');
  const W = `/tmp/jvm-extract-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  const RAW = toMnt(RAW_DIR), SRC = toMnt(JAVA_DIR);
  const s = [];
  s.push('#!/bin/bash');
  s.push('# 中间产物（tools/.javap-raw/ 下都可删），由 extract-javap.mjs 自动生成并执行。');
  s.push('set -u');
  s.push(`W="${shq(W)}"`);
  s.push(`RAW="${shq(RAW)}"`);
  s.push(`SRC="${shq(SRC)}"`);
  s.push('rm -rf "$W"; mkdir -p "$W/plain" "$W/g" "$W/flat" "$W/flatg" || exit 3');
  s.push('cd "$SRC" || exit 3');
  s.push('set -e -o pipefail');
  s.push('echo "JDKVER=$(javap -version 2>&1 | head -1)"');
  s.push('javac -d "$W/plain" Hello.java Shapes.java Multi.java JniDemo.java');
  s.push('javac -g -d "$W/g" Hello.java Shapes.java Multi.java JniDemo.java');
  for (const o of OURS) {
    s.push(`cp "$W/plain/${shq(o.cls)}" "$W/flat/${shq(flat(o.cls))}"`);
    s.push(`cp "$W/g/${shq(o.cls)}" "$W/flatg/${shq(flat(o.cls))}"`);
    s.push(`base64 -w0 "$W/plain/${shq(o.cls)}" > "$RAW/${shq(flat(o.key))}.class.b64"`);
    s.push(`javap ${JAVAP_ARGS.join(' ')} "$W/flat/${shq(flat(o.cls))}" > "$RAW/${shq(flat(o.key))}.javap.txt"`);
    s.push(`javap ${JAVAP_ARGS.join(' ')} "$W/flatg/${shq(flat(o.cls))}" > "$RAW/${shq(flat(o.key))}.javap-g.txt"`);
  }
  s.push(`java "$RAW/JrtB64.java" ${LIBS.map((l) => l.jrt).join(' ')} > "$RAW/libs.b64.tsv"`);
  for (const l of LIBS) s.push(`javap ${JAVAP_ARGS.join(' ')} ${l.key} > "$RAW/${shq(flat(l.key))}.javap.txt"`);
  s.push('rm -rf "$W"');
  s.push('echo "  [wsl] 采集完成"');
  const script = path.join(RAW_DIR, '_extract.sh');
  fs.writeFileSync(script, s.join('\n') + '\n', 'utf8');                  // 只写 LF
  if (/['\s]/.test(toMnt(script))) process.stdout.write('[extract-javap] 注意：仓库路径含空格/引号，已按引号传给 bash\n');
  const r = spawnSync('wsl.exe', ['-d', OPTS.distro, '--', 'bash', '-c', `bash '${toMnt(script)}'`],
    { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.error && r.error.code === 'ENOENT') fail('找不到 wsl.exe；无 WSL 就用 --jdk win');
  if (r.error || r.status !== 0) {
    process.stderr.write(`--- wsl bash 退出码 ${r.status} ${r.error ? r.error.message : ''} ---\n${r.stdout || ''}\n${r.stderr || ''}\n`);
    fail('WSL 里的 javac/javap 跑失败了（或发行版名不对）');
  }
  if (r.stdout) process.stdout.write(r.stdout);
  const ver = /JDKVER=(.*)/.exec(String(r.stdout));
  const tag = `WSL ${OPTS.distro} / javap ${ver ? ver[1].trim() : '?'}`;
  fs.writeFileSync(path.join(RAW_DIR, 'jdkver.txt'), tag + '\n', 'utf8');
  return tag;
}

function collectWin() {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'jvm-extract-'));
  const run = (cmd, args, outFile) => {
    const r = spawnSync(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 26, cwd: JAVA_DIR });
    if (r.error) fail(`${cmd} 起不来：${r.error.message}（有 WSL 就别用 --jdk win）`);
    if (r.status !== 0) {
      process.stderr.write(String(r.stderr || r.stdout || '').slice(0, 4000));
      fail(`${cmd} ${args.join(' ')} 退出码 ${r.status}`);
    }
    if (outFile) fs.writeFileSync(outFile, r.stdout);
    return r.stdout;
  };
  fs.mkdirSync(path.join(W, 'plain'));
  fs.mkdirSync(path.join(W, 'g'));
  run('javac', ['-d', path.join(W, 'plain'), 'Hello.java', 'Shapes.java', 'Multi.java', 'JniDemo.java']);
  run('javac', ['-g', '-d', path.join(W, 'g'), 'Hello.java', 'Shapes.java', 'Multi.java', 'JniDemo.java']);
  for (const o of OURS) {
    fs.writeFileSync(path.join(RAW_DIR, `${flat(o.key)}.class.b64`),
      fs.readFileSync(path.join(W, 'plain', o.cls)).toString('base64'), 'ascii');
    run('javap', [...JAVAP_ARGS, path.join(W, 'plain', o.cls)], path.join(RAW_DIR, `${flat(o.key)}.javap.txt`));
    run('javap', [...JAVAP_ARGS, path.join(W, 'g', o.cls)], path.join(RAW_DIR, `${flat(o.key)}.javap-g.txt`));
  }
  const helper = path.join(RAW_DIR, 'JrtB64.java');
  fs.writeFileSync(helper, JRT_HELPER, 'utf8');
  run('java', [helper, ...LIBS.map((l) => l.jrt)], path.join(RAW_DIR, 'libs.b64.tsv'));
  for (const l of LIBS) run('javap', [...JAVAP_ARGS, l.key], path.join(RAW_DIR, `${flat(l.key)}.javap.txt`));
  if (!OPTS.keepTmp) fs.rmSync(W, { recursive: true, force: true });
  const v = spawnSync('javap', ['-version'], { encoding: 'utf8' });
  const tag = `本机 Windows JDK / javap ${String(v.stdout || v.stderr).trim()}`;
  fs.writeFileSync(path.join(RAW_DIR, 'jdkver.txt'), tag + '\n', 'utf8');
  return tag;
}

/* ==================================== class 原始字节解析（结构与 javap 文本互证） */

function parseClassFile(buf, key) {
  let p = 0;
  const take = (n, what) => {
    if (p + n > buf.length) fail(`${key}: class 截断于 ${what}（${p}+${n} > ${buf.length}）`);
    const s = buf.subarray(p, p + n); p += n; return s;
  };
  const u1 = () => take(1, 'u1').readUInt8(0);
  const u2 = () => take(2, 'u2').readUInt16BE(0);
  const u4 = () => take(4, 'u4').readUInt32BE(0);
  const u16at = (pos) => { if (pos + 2 > buf.length) fail(`${key}: class 越界`); return buf.readUInt16BE(pos); };
  const u32at = (pos) => { if (pos + 4 > buf.length) fail(`${key}: class 越界`); return buf.readUInt32BE(pos); };

  const magic = u4();
  if (magic !== 0xcafebabe) fail(`${key}: magic=0x${magic.toString(16)}，不是 CAFEBABE`);
  const minor = u2(), major = u2(), cpCount = u2();
  const cp = new Array(cpCount).fill(null);
  for (let i = 1; i < cpCount; i++) {
    const tag = u1();
    const rec = { idx: i, tag, start: p };
    switch (tag) {
      case 1: { const n = u2(); rec.utf8 = Buffer.from(take(n, 'Utf8')).toString('utf8'); break; }
      case 3: case 4: take(4, 'Integer/Float'); break;
      case 5: case 6: take(8, 'Long/Double'); rec.wide = true; cp[i] = rec; i++; continue;
      case 7: case 8: case 16: case 19: case 20: take(2, '单索引'); break;
      case 9: case 10: case 11: case 12: case 17: case 18: take(4, '双索引'); break;
      case 15: take(3, 'MethodHandle'); break;
      default: fail(`${key}: 常量池 #${i} 未知 tag ${tag} —— JDK 换了格式，宽度表要更新`);
    }
    cp[i] = rec;
  }
  const utf = (i) => (cp[i] && cp[i].tag === 1 ? cp[i].utf8 : `<#${i}>`);
  const classNameOf = (i) => (cp[i] && cp[i].tag === 7 ? utf(u16at(cp[i].start)) : `<#${i}>`);

  const access = u2(), thisClass = u2(), superClass = u2();
  const interfacesCount = u2(); take(interfacesCount * 2, 'interfaces');
  const readMembers = (n, wantCode) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const flags = u2(), name = utf(u2()), descriptor = utf(u2()), ac = u2();
      const m = { name, descriptor, flags, codeLength: null, maxStack: null, maxLocals: null };
      for (let k = 0; k < ac; k++) {
        const aname = utf(u2());
        const alen = u4();
        const body = p;
        if (wantCode && aname === 'Code') {
          m.maxStack = u16at(body);
          m.maxLocals = u16at(body + 2);
          m.codeLength = u32at(body + 4);
          const etlPos = body + 8 + m.codeLength;
          if (etlPos + 2 > body + alen) fail(`${key}: ${name}${descriptor} 的 code_length ${m.codeLength} 超出 Code 属性长度 ${alen}`);
          const etl = u16at(etlPos);
          m.exceptionTableLength = etl;
          m.codeAttributesCount = u16at(etlPos + 2 + 8 * etl);
        }
        p = body + alen;
        if (p > buf.length) fail(`${key}: 属性「${aname}」长度越界`);
      }
      out.push(m);
    }
    return out;
  };
  const fieldsCount = u2(), fields = readMembers(fieldsCount, false);
  const methodsCount = u2(), methods = readMembers(methodsCount, true);
  const attributesCount = u2();
  for (let k = 0; k < attributesCount; k++) { u2(); take(u4(), 'class 级属性'); }
  if (p !== buf.length) fail(`${key}: class 解析停在 ${p}，实际长度 ${buf.length}（结构表没跟上这个 JDK）`);
  return {
    bytes: buf.length, magic, minor, major, cpCount, access, thisClass, superClass,
    interfacesCount, fieldsCount, methodsCount, attributesCount, fields, methods,
    internal: classNameOf(thisClass), cp,
  };
}

/* ================================================== javap -v -p -l 文本解析 */

/** 把一条 javap 文本切成 [引用部分, 注释部分]：注释的分隔符是「2 个以上空格 + //」。 */
function stripComment(s) {
  const m = /\s{2,}\/\//.exec(s);
  return m ? [s.slice(0, m.index), s.slice(m.index + m[0].length - 2)] : [s, null];
}
const collapse = (s) => s.replace(/\s+/g, ' ').trim();
/** javap 在 Windows 上会把开关表写成 `\r\r\n`（实测 17.0.16），所以先把多余的回车吃掉。 */
const toLines = (text) => text.replace(/\r+\n/g, '\n').replace(/\r(?!\n)/g, '\n').split('\n');

function parseJavapHeader(lines, key) {
  const h = { minor: null, major: null, flags: '', flagsNum: null, thisClass: null, thisClassName: null,
    superClass: null, superClassName: null, counts: null, sizeFromJavap: null, compiledFrom: null, classfile: null };
  let m;
  for (const l of lines) {
    if ((m = /^Classfile (.*)$/.exec(l))) h.classfile = m[1].trim();
    else if ((m = /^  Compiled from "(.*)"$/.exec(l))) h.compiledFrom = m[1];
    else if ((m = /^  Last modified .*; size (\d+) bytes$/.exec(l))) h.sizeFromJavap = +m[1];
    else if ((m = /^  minor version: (\d+)$/.exec(l))) h.minor = +m[1];
    else if ((m = /^  major version: (\d+)$/.exec(l))) h.major = +m[1];
    else if ((m = /^  flags: \(0x([0-9a-fA-F]+)\)\s*(.*)$/.exec(l))) { h.flagsNum = parseInt(m[1], 16); h.flags = collapse(m[2]); }
    else if ((m = /^  this_class: #(\d+)(?:\s+\/\/\s*(.*))?$/.exec(l))) { h.thisClass = +m[1]; h.thisClassName = collapse(m[2] || ''); }
    else if ((m = /^  super_class: #(\d+)(?:\s+\/\/\s*(.*))?$/.exec(l))) { h.superClass = +m[1]; h.superClassName = collapse(m[2] || ''); }
    else if ((m = /^  interfaces: (\d+), fields: (\d+), methods: (\d+), attributes: (\d+)$/.exec(l)))
      h.counts = { interfacesCount: +m[1], fieldsCount: +m[2], methodsCount: +m[3], attributesCount: +m[4] };
  }
  if (!h.counts) fail(`${key}: javap 头部找不到 "interfaces: N, fields: N, methods: N, attributes: N"`);
  if (h.major === null) fail(`${key}: javap 头部找不到 "major version:"`);
  if (h.thisClass === null) fail(`${key}: javap 头部找不到 "this_class: #N"`);
  if (h.superClass === null) fail(`${key}: javap 头部找不到 "super_class: #N"`);
  if (h.sizeFromJavap === null) fail(`${key}: javap 头部找不到 "size N bytes"（javap 换了措辞）`);
  return h;
}

/** 解析 "Constant pool:" → '{' 之间的全部条目；返回 {items, endIdx}。 */
function parseConstantPool(lines, key) {
  const start = lines.indexOf('Constant pool:');
  if (start < 0) fail(`${key}: javap 输出里没有 "Constant pool:"`);
  const items = [];
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l === '{') { end = i; break; }
    if (l.trim() === '') continue;
    const m = /^\s+#(\d+) = (\S+)(.*)$/.exec(l);
    if (!m) fail(`${key}: 常量池行解析不了：${JSON.stringify(l)}`);
    const idx = +m[1], kind = m[2], rest = m[3].replace(/ +$/, '');
    if (!(kind in CP_KIND_TAG)) fail(`${key}: 常量池 #${idx} 的 kind「${kind}」不在表里（javap 换了措辞）`);
    const [refs, comment] = stripComment(rest);
    // 引用列里的空格是 javap 的对齐填充（压掉）；注释是原文（Utf8/字符串值，连空格都要留着）。
    // refs 空 ⇒ 这不是「引用 + 注释」而是值本身就以 // 开头的 Utf8/String，整段当值。
    const text = (comment === null || collapse(refs) === '')
      ? rest.replace(/^ +/, '').replace(/ +$/, '')
      : `${collapse(refs)} // ${comment.replace(/^\/\/ ?/, '').replace(/\s+$/, '')}`;
    items.push({ idx, kind, text });
  }
  if (end < 0) fail(`${key}: 常量池块找不到收尾的 "{"`);
  let prev = 0, prevWide = false;
  for (const it of items) {
    if (it.idx !== prev + (prevWide ? 2 : 1))
      fail(`${key}: 常量池 idx 不连续 —— 上一项 #${prev}${prevWide ? '（Long/Double 占两项）' : ''}，这一项 #${it.idx}`);
    prev = it.idx; prevWide = (it.kind === 'Long' || it.kind === 'Double');
  }
  return { items, end };
}

/** 解析成员块（'{' 与 '}' 之间），按 class 文件顺序返回字段+方法。 */
function parseMembers(lines, from, to, key) {
  const members = [];
  let cur = null;
  const flush = () => { if (cur) members.push(cur); cur = null; };
  let m;
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (/^  \S.*;$/.test(l)) {                                  // 成员声明行（缩进正好 2）
      flush();
      cur = { decl: l.trim(), descriptor: null, flags: null, flagsNum: null, hasCode: false, region: null,
        maxStack: null, maxLocals: null, argsSize: null, instrs: [], lnt: [], lvt: [], exTable: [],
        stackMap: [], skipped: [] };
      continue;
    }
    if (!cur) { if (l.trim() !== '') fail(`${key}: 成员块里有游离行 ${JSON.stringify(l)}`); continue; }
    if ((m = /^    descriptor: (.*)$/.exec(l))) { cur.descriptor = m[1].trim(); continue; }
    if ((m = /^    flags: \(0x([0-9a-fA-F]+)\)\s*(.*)$/.exec(l))) { cur.flagsNum = parseInt(m[1], 16); cur.flags = collapse(m[2]); continue; }
    if (/^    Code:$/.test(l)) { cur.hasCode = true; cur.region = 'code'; continue; }
    if (/^ {4}\S/.test(l)) { cur.region = null; continue; }     // 方法级其它属性 ⇒ Code 区结束
    if (!cur.hasCode) continue;
    if ((m = /^ {6}stack=(\d+), locals=(\d+), args_size=(\d+)/.exec(l)) && cur.region === 'code') {
      cur.maxStack = +m[1]; cur.maxLocals = +m[2]; cur.argsSize = +m[3]; continue;
    }
    if ((m = /^ {6}([A-Za-z][A-Za-z ]*):(.*)$/.exec(l))) {      // Code 的子属性块
      cur.region = m[1].trim();
      if (cur.region === 'StackMapTable') cur.stackMap.push(collapse(l));
      else if (!KNOWN_CODE_BLOCKS.has(cur.region)) cur.skipped.push(cur.region);
      continue;
    }
    if (cur.region === 'code' && (m = /^\s+(\d+):\s+(\S+)(.*)$/.exec(l))) {
      const ins = { bci: +m[1], op: m[2], tail: m[3], raw: l.trim() };
      if (SWITCH_OPS.has(ins.op)) {
        ins.cases = [];
        let j = i + 1, blanks = 0;
        for (; j < to; j++) {
          const c = lines[j];
          if (c.trim() === '') { if (++blanks > 4) break; continue; }      // 容忍 \r\r\n 造出的空行
          blanks = 0;
          if (/^\s*\}\s*$/.test(c)) { j++; break; }                        // 开关块的收尾 "}"：吃掉它
          const cm = /^\s*(-?\d+|default):\s*(-?\d+)\s*$/.exec(c);
          if (!cm) break;
          ins.cases.push({ key: cm[1], target: +cm[2] });
        }
        i = j - 1;
      }
      cur.instrs.push(ins);
      continue;
    }
    if (l.trim() === '') continue;
    if (cur.region === 'LineNumberTable' && (m = /^\s*line (-?\d+): (-?\d+)\s*$/.exec(l))) {
      cur.lnt.push({ line: +m[1], bci: +m[2] }); continue;
    }
    if (cur.region === 'LocalVariableTable') {
      if (/^\s*Start\s+Length\s+Slot\s+Name\s+Signature\s*$/.test(l)) continue;      // 表头
      if ((m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S.*)$/.exec(l))) {
        const start = +m[1], len = +m[2];
        cur.lvt.push({ start, slot: +m[3], name: m[4], sig: m[5].trim(), end: start + len });
        continue;
      }
    }
    if (cur.region === 'Exception table') {
      if (/^\s*from\s+to\s+target\s+type\s*$/.test(l)) continue;
      if ((m = /^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*(.*)$/.exec(l))) {
        let t = (m[4] || 'any').trim();
        if (t === '') t = 'any';
        if (t.startsWith('Class ')) t = t.slice(6).trim();          // javap: "Class java/lang/Exception"
        cur.exTable.push({ start: +m[1], end: +m[2], handler: +m[3], catchType: t === 'any' ? null : t });
        continue;
      }
    }
    if (cur.region === 'StackMapTable') { cur.stackMap.push(l.trim()); continue; }
    if (cur.region === 'LocalVariableTypeTable' || cur.region === 'CharacterNumbers table') continue;
    if (cur.region === 'code' || cur.region === 'LineNumberTable' || cur.region === 'LocalVariableTable' || cur.region === 'Exception table')
      fail(`${key}: ${cur.decl} 的「${cur.region}」里有一行解析不了：${JSON.stringify(l)}`);
  }
  flush();
  return members;
}

/* ============================================================ 真实控制流边 */

function jumpEdges(instrs, exTable, codeLength, key, mk) {
  const out = new Map();
  const add = (from, to) => {
    if (to === null || to === undefined || Number.isNaN(to)) return;
    if (to < 0 || to >= codeLength) return check(false,
      `${key}: ${mk} bci ${from} 的跳转目标 ${to} 越出 Code 数组 [0,${codeLength})`);
    if (!instrs.some((x) => x.bci === to)) return check(false,
      `${key}: ${mk} bci ${from} 跳到 ${to}，那儿不是任何指令的起始 bci`);
    const a = out.get(from) || [];
    if (!a.includes(to)) a.push(to);
    out.set(from, a);
    return true;
  };
  for (const it of instrs) {
    if (BRANCH_OPS.has(it.op)) {
      const m = /(-?\d+)\s*$/.exec(it.operand);
      if (check(m, `${key}: ${mk} ${it.op} 的操作数里没有跳转目标：${JSON.stringify(it.operand)}`)) add(it.bci, +m[1]);
    } else if (SWITCH_OPS.has(it.op)) {
      for (const c of it.cases || []) add(it.bci, c.target);
    } else if (it.op === 'athrow') {
      const hs = exTable.filter((e) => e.start <= it.bci && it.bci < e.end).map((e) => e.handler);
      if (hs.length) for (const h of hs) add(it.bci, h);
      else out.set(it.bci, []);                     // 静态上没有任何 handler 覆盖 ⇒ 只能出帧
    }
    // ret：返回地址在局部表里，静态不可知 ⇒ 不出边
  }
  for (const e of exTable) {
    if (check(instrs.some((x) => x.bci === e.start), `${key}: ${mk} 异常表 start ${e.start} 不是指令 bci`))
      add(e.start, e.handler);                       // 保守的异常边：保护范围起点 → handler
  }
  for (const [, v] of out) v.sort((a, b) => a - b);
  return out;
}

/* ============================================================== 组装条目 */

function buildEntry({ key, kind, srcText, javapText, gText, bytes, methodWhitelist, notes, srcName }) {
  const lines = toLines(javapText);
  const hdr = parseJavapHeader(lines, key);
  const cpInfo = parseConstantPool(lines, key);
  const cp = cpInfo.items;
  const raw = parseClassFile(bytes, key);
  const members = parseMembers(lines, cpInfo.end + 1, findMembersEnd(lines, cpInfo.end + 1, key), key);

  /* ---- 常量池：javap 行数 == class 里的实占槽位数，每项 kind 与 tag 一一对应 */
  const wide = cp.filter((x) => x.kind === 'Long' || x.kind === 'Double').length;
  check(cp.length + wide === raw.cpCount - 1,
    `${key}: 常量池对不上 —— javap 的 "Constant pool:" 有 ${cp.length} 行（含 Long/Double 各占两项 ${wide} 个），class 里 constant_pool_count-1 = ${raw.cpCount - 1}`);
  check(cp.length > 0 && cp[cp.length - 1].idx === raw.cpCount - 1,
    `${key}: 常量池最大 idx = ${cp.length ? cp[cp.length - 1].idx : '无'}，constant_pool_count-1 = ${raw.cpCount - 1}`);
  for (const it of cp) {
    const e = raw.cp[it.idx];
    check(!!e && e.tag === CP_KIND_TAG[it.kind],
      `${key}: 常量池 #${it.idx} javap 给 kind=${it.kind}，class 里是 ${e ? TAG_NAME[e.tag] : '空槽'}`);
  }

  /* ---- class 头：javap 文本 vs 原始字节 */
  check(hdr.major === raw.major && hdr.minor === raw.minor,
    `${key}: 版本 javap=${hdr.minor}/${hdr.major}，bytes=${raw.minor}/${raw.major}`);
  check(hdr.flagsNum === raw.access, `${key}: class access javap=0x${(hdr.flagsNum ?? -1).toString(16)}，bytes=0x${raw.access.toString(16)}`);
  check(hdr.thisClass === raw.thisClass, `${key}: this_class javap=#${hdr.thisClass}，bytes=#${raw.thisClass}`);
  check(hdr.superClass === raw.superClass, `${key}: super_class javap=#${hdr.superClass}，bytes=#${raw.superClass}`);
  check(hdr.sizeFromJavap === raw.bytes, `${key}: javap 头部写 size ${hdr.sizeFromJavap}B，文件实际 ${raw.bytes}B`);
  check(hdr.thisClassName === '' || hdr.thisClassName === raw.internal,
    `${key}: this_class 名 javap「${hdr.thisClassName}」，bytes「${raw.internal}」`);
  for (const k of ['interfacesCount', 'fieldsCount', 'methodsCount', 'attributesCount'])
    check(hdr.counts[k] === raw[k], `${key}: ${k} javap=${hdr.counts[k]}，class 字节里=${raw[k]}`);
  if (srcName) check(hdr.compiledFrom === srcName,
    `${key}: javap 说 Compiled from "${hdr.compiledFrom}"，与被测文件 ${srcName} 不符（条目配错源码了？）`);

  /* ---- 成员块顺序 == class 文件顺序 */
  const nF = raw.fields.length, nM = raw.methods.length;
  check(members.length === nF + nM,
    `${key}: javap 成员块 ${members.length} 个，class 里 fields(${nF})+methods(${nM})=${nF + nM}`);
  const fieldMembers = members.slice(0, nF);
  const methodMembers = members.slice(nF);

  const fields = [];
  for (let i = 0; i < nF && i < fieldMembers.length; i++) {
    const rf = raw.fields[i], jf = fieldMembers[i];
    check(jf.descriptor === rf.descriptor, `${key}: field[${i}] 描述符 javap=${jf.descriptor}，bytes=${rf.descriptor}（成员顺序错位）`);
    check(jf.flagsNum === rf.flags, `${key}: field ${rf.name} flags javap=0x${(jf.flagsNum ?? -1).toString(16)}，bytes=0x${rf.flags.toString(16)}`);
    fields.push({ name: rf.name, sig: rf.descriptor, flags: jf.flags });
  }

  /* ---- javac -g 构建：只为拿 LocalVariableTable，Code 必须一模一样 */
  let gMembers = null;
  if (gText) {
    const gl = toLines(gText);
    const gc = parseJavapHeader(gl, key + ' (-g)');
    const gcp = parseConstantPool(gl, key + ' (-g)');
    const gm = parseMembers(gl, gcp.end + 1, findMembersEnd(gl, gcp.end + 1, key + ' (-g)'), key + ' (-g)');
    gMembers = gm.slice(nF);
    check(gm.length === nF + nM, `${key} (-g): 成员块 ${gm.length} 个，应为 ${nF + nM}`);
    check(gcp.items.length >= cp.length,
      `${key} (-g): 常量池 ${gcp.items.length} 项反而不比默认构建（${cp.length} 项）多 —— 两个构建目录弄混了？`);
    check(gc.counts.methodsCount === nM, `${key} (-g): 方法数 ${gc.counts.methodsCount} != ${nM}`);
  }

  const methods = {};
  const entryJump = {};
  let nInstr = 0, nMethodOut = 0;
  for (let i = 0; i < nM && i < methodMembers.length; i++) {
    const rm = raw.methods[i], jm = methodMembers[i];
    const mk = `${rm.name}:${rm.descriptor}`;
    check(jm.descriptor === rm.descriptor, `${key}: method[${i}] 描述符 javap=${jm.descriptor}，bytes=${rm.descriptor}`);
    check(jm.flagsNum === rm.flags, `${key}: ${mk} flags javap=0x${(jm.flagsNum ?? -1).toString(16)}，bytes=0x${rm.flags.toString(16)}`);
    const isNative = !!(rm.flags & 0x0100), isAbstract = !!(rm.flags & 0x0400), isStatic = !!(rm.flags & 0x0008);
    const hasCode = rm.codeLength !== null;
    check(hasCode === !!jm.hasCode, `${key}: ${mk} 的 Code 属性在 class 字节与 javap 文本之间不一致`);
    check(!(hasCode && (isNative || isAbstract)), `${key}: ${mk} 既标了 native/abstract 又带 Code 属性`);
    if (!hasCode) check(jm.instrs.length === 0 && jm.lnt.length === 0, `${key}: ${mk} 没有 Code 却有指令/行号`);

    /* ---- 指令表：operand/text/line/size + 连续性 */
    const instrs = [];
    for (let k = 0; k < jm.instrs.length; k++) {
      const it = jm.instrs[k];
      const next = jm.instrs[k + 1];
      const [refs] = stripComment(it.tail);
      let operand = collapse(refs);
      let text = it.raw;
      const cases = it.cases || null;
      if (SWITCH_OPS.has(it.op)) {
        operand = `{ ${cases.map((c) => `${c.key}: ${c.target}`).join(', ')} }`;
        text = `${it.raw} ${cases.map((c) => `${c.key}: ${c.target}`).join(' ')} }`;
      }
      const w = OPCODE_OPERAND_BYTES[it.op];
      if (w === undefined) fail(`${key}: ${mk} bci ${it.bci} 的助记符「${it.op}」不在宽度表里 —— 新 opcode，去更新 OPCODE_OPERAND_BYTES`);
      let size;
      if (w === 'v') {                                              // 变长 ⇒ 读 javap 的偏移表
        size = (next ? next.bci : rm.codeLength) - it.bci;
        check(Number.isInteger(size) && size > 0,
          `${key}: ${mk} bci ${it.bci} 的 ${it.op} 推不出 size（下一条 bci=${next ? next.bci : '无'}，code_length=${rm.codeLength}）`);
      } else {
        size = 1 + w;
        if (next) check(next.bci - it.bci === size,
          `${key}: ${mk} bci ${it.bci} ${it.op} 按宽度表 size=${size}，但下一条 bci 差 ${next.bci - it.bci} —— 宽度表或 javap 格式有问题`);
        else check(rm.codeLength - it.bci === size,
          `${key}: ${mk} 最后一条 bci ${it.bci} ${it.op} size=${size}，但 code_length-bci=${rm.codeLength - it.bci}`);
      }
      instrs.push({ bci: it.bci, op: it.op, operand, text, line: null, size, cases });
    }
    if (hasCode) {
      const sum = instrs.reduce((a, b) => a + b.size, 0);
      check(sum === rm.codeLength, `${key}: ${mk} Σsize=${sum}，class 里的 code_length=${rm.codeLength}（指令 ${instrs.length} 条）`);
      for (let k = 1; k < instrs.length; k++)
        check(instrs[k].bci > instrs[k - 1].bci, `${key}: ${mk} bci 不是升序（${instrs[k - 1].bci} → ${instrs[k].bci}）`);
    }

    /* ---- LineNumberTable → 补全 bciToLine + lineToBci + 反向自证 */
    const byBci = new Map();
    for (const e of jm.lnt) {
      if (byBci.has(e.bci) && byBci.get(e.bci) !== e.line)
        fail(`${key}: ${mk} 的 LineNumberTable 把 bci ${e.bci} 同时标成 line ${byBci.get(e.bci)} 和 line ${e.line} —— 补全规则无法自证`);
      byBci.set(e.bci, e.line);
    }
    const starts = [...byBci.keys()].sort((a, b) => a - b);
    const bciToLine = new Map();
    const lineToBci = new Map();
    const holes = [];
    for (const ins of instrs) {
      let line = null;
      for (const s of starts) { if (s <= ins.bci) line = byBci.get(s); else break; }
      ins.line = line;
      if (line === null) holes.push(ins.bci);
      else {
        bciToLine.set(ins.bci, line);
        if (!lineToBci.has(line)) lineToBci.set(line, []);
        lineToBci.get(line).push(ins.bci);
      }
    }
    if (holes.length)
      WARN.push(`${key}: ${mk} 有 ${holes.length} 条指令落在 LineNumberTable 空洞里（bci ${holes.join(',')} ⇒ line=null）`);
    for (const e of jm.lnt) {
      check(bciToLine.get(e.bci) === e.line,
        `${key}: ${mk} 反向自证失败 —— javap 显式写了 line ${e.line}: ${e.bci}，补全后 bciToLine[${e.bci}]=${bciToLine.get(e.bci)}`);
    }
    for (const [ln, bcis] of lineToBci) {
      for (const b of bcis) check(instrs.some((x) => x.bci === b),
        `${key}: ${mk} lineToBci[${ln}] 含 bci ${b}，instrs 里没有这条`);
    }
    if (hasCode && jm.lnt.length === 0) WARN.push(`${key}: ${mk} 没有 LineNumberTable ⇒ bciToLine/lineToBci 全空`);
    for (const b of jm.exTable) for (const p2 of [b.start, b.end, b.handler]) {
      if (p2 > rm.codeLength) check(false, `${key}: ${mk} 异常表偏移 ${p2} > code_length ${rm.codeLength}`);
    }

    /* ---- 局部变量表：默认构建没有 ⇒ 取 -g 构建同名方法 */
    const g = gMembers ? gMembers[i] : null;
    if (g) {
      check(g.instrs.length === instrs.length && g.instrs.every((x, k) => x.bci === instrs[k].bci && x.op === instrs[k].op),
        `${key}: ${mk} 在 javac -g 构建里指令序列不同 —— -g 不该改 Code 数组`);
      check(g.lnt.length === jm.lnt.length && g.lnt.every((x, k) => x.bci === jm.lnt[k].bci && x.line === jm.lnt[k].line),
        `${key}: ${mk} 在 javac -g 构建里 LineNumberTable 不同`);
    }
    const lvt = (jm.lvt.length ? jm.lvt : (g ? g.lvt : [])).slice();
    const locals = lvt
      .map((x) => ({ slot: x.slot, name: x.name, sig: x.sig, start: x.start, end: x.end }))
      .sort((a, b) => a.slot - b.slot || a.start - b.start || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const v of locals) {
      if (!hasCode) break;
      if (v.start >= rm.codeLength || v.end > rm.codeLength || !instrs.some((x) => x.bci === v.start))
        WARN.push(`${key}: ${mk} 局部变量 ${v.name} 的 start=${v.start}/end=${v.end} 与 Code(code_length=${rm.codeLength}) 对不齐`);
    }
    for (const s of jm.skipped) WARN.push(`${key}: ${mk} 忽略了 Code 子属性块「${s}」`);

    const edges = jumpEdges(instrs, jm.exTable, hasCode ? rm.codeLength : 0, key, mk);
    if (!methodWhitelist || methodWhitelist.includes(rm.name)) {
      methods[mk] = {
        name: rm.name, descriptor: rm.descriptor, flags: jm.flags,
        abstract: isAbstract, native: isNative, static: isStatic,
        codeLength: hasCode ? rm.codeLength : 0,
        maxStack: hasCode ? jm.maxStack : null,
        maxLocals: hasCode ? jm.maxLocals : null,
        instrs,
        lineToBci, bciToLine, locals,
        lineNumberTable: jm.lnt.map((x) => ({ line: x.line, bci: x.bci })),
        stackMap: jm.stackMap.length ? jm.stackMap.join('\n') : null,
        exceptionTable: jm.exTable.map((x) => ({ start: x.start, end: x.end, handler: x.handler, catchType: x.catchType })),
        jumpTargets: edges,
      };
      if (edges.size) entryJump[mk] = edges;
      nInstr += instrs.length;
      nMethodOut++;
    }
  }

  const entry = {
    kind,
    notes: notes || undefined,
    firstLine: srcText ? 1 : 0,
    lines: srcText ? srcText.split('\n') : [],
    classFile: {
      name: raw.internal.replace(/\//g, '.'), internal: raw.internal, bytes: raw.bytes,
      magic: raw.magic, major: raw.major, minor: raw.minor, access: raw.access,
      thisClass: raw.thisClass, superClass: raw.superClass,
      interfacesCount: raw.interfacesCount, fieldsCount: raw.fieldsCount,
      methodsCount: raw.methodsCount, attributesCount: raw.attributesCount,
    },
    cp, methods, fields, jumpTargets: entryJump,
  };
  return { entry, stats: { nInstr, nMethodOut } };
}

function findMembersEnd(lines, from, key) {
  for (let i = from; i < lines.length; i++) if (lines[i] === '}') return i;
  fail(`${key}: 找不到成员块收尾的 "}"（javap 输出被截断？）`);
}

/* ================================================================= 输出 */

const j = (v) => JSON.stringify(v);

function jobj(o) {
  const parts = Object.keys(o).map((k) => {
    const v = o[k];
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return `${k}: ${v}`;
    return `${k}: ${j(v)}`;
  });
  return `{ ${parts.join(', ')} }`;
}
function jmap(map, pad) {
  const ks = [...map.keys()];
  if (!ks.length) return '{}';
  const items = ks.map((k) => {
    const v = map.get(k);
    return `${j(k)}: ${Array.isArray(v) ? `[${v.join(', ')}]` : v}`;
  });
  const oneLine = `{ ${items.join(', ')} }`;
  if (pad.length + oneLine.length <= 100) return oneLine;
  return `{\n${pad}  ${items.join(`,\n${pad}  `)}\n${pad}}`;
}
function jlist(arr, pad, one) {
  if (!arr.length) return '[]';
  if (one) return `[${arr.join(', ')}]`;                     // arr 里已是 "JS 片段"字符串，不能再加引号
  return `[\n${arr.map((x, i) => `${pad}  ${x}${i === arr.length - 1 ? '' : ','}`).join('\n')}\n${pad}]`;
}

function emitEntry(key, e, P) {
  const Q = P + '  ';
  const out = [`${P}${j(key)}: {`];
  out.push(`${Q}kind: ${j(e.kind)},`);
  if (e.notes) out.push(`${Q}notes: ${j(e.notes)},`);
  out.push(`${Q}firstLine: ${e.firstLine},`);
  if (e.lines && e.lines.length) {
    out.push(`${Q}lines: [`);
    e.lines.forEach((l, i) => out.push(`${Q}  ${j(l)}${i === e.lines.length - 1 ? '' : ','}`));
    out.push(`${Q}],`);
  } else out.push(`${Q}lines: [],`);
  if (!e.classFile) { out.push(`${Q}classFile: null,`); out.push(`${Q}cp: [],`); out.push(`${Q}methods: {},`); out.push(`${Q}fields: [],`); out.push(`${P}},`); return out; }
  out.push(`${Q}classFile: ${jobj(e.classFile)},`);
  out.push(`${Q}cp: [`);
  e.cp.forEach((c, i) => out.push(`${Q}  ${jobj(c)}${i === e.cp.length - 1 ? '' : ','}`));
  out.push(`${Q}],`);
  const mkeys = Object.keys(e.methods);
  if (mkeys.length) {
    out.push(`${Q}methods: {`);
    mkeys.forEach((mk, mi) => {
      const m = e.methods[mk];
      const R = Q + '  ', S = R + '  ';
      out.push(`${R}${j(mk)}: {`);
      out.push(`${S}name: ${j(m.name)}, descriptor: ${j(m.descriptor)}, flags: ${j(m.flags)},`);
      out.push(`${S}abstract: ${m.abstract}, native: ${m.native}, static: ${m.static},`);
      out.push(`${S}codeLength: ${m.codeLength}, maxStack: ${j(m.maxStack)}, maxLocals: ${j(m.maxLocals)},`);
      out.push(`${S}instrs: ${m.instrs.length ? '[' : '[],'}`);
      m.instrs.forEach((x, i) => out.push(`${S}  ${jobj({ bci: x.bci, op: x.op, operand: x.operand, text: x.text, line: x.line, size: x.size })}${i === m.instrs.length - 1 ? '' : ','}`));
      if (m.instrs.length) out.push(`${S}],`);
      out.push(`${S}lineToBci: ${jmap(m.lineToBci, S)},`);
      out.push(`${S}bciToLine: ${jmap(m.bciToLine, S)},`);
      out.push(`${S}locals: ${jlist(m.locals.map((l) => jobj(l)), S, false)},`);
      out.push(`${S}lineNumberTable: ${jlist(m.lineNumberTable.map((l) => jobj({ line: l.line, bci: l.bci })), S, true)},`);
      out.push(`${S}exceptionTable: ${jlist(m.exceptionTable.map((l) => jobj(l)), S, true)},`);
      out.push(`${S}stackMap: ${m.stackMap === null ? 'null' : j(m.stackMap)},`);
      out.push(`${S}jumpTargets: ${jmap(m.jumpTargets, S)},`);
      out.push(`${R}}${mi === mkeys.length - 1 ? '' : ','}`);
    });
    out.push(`${Q}},`);
  } else out.push(`${Q}methods: {},`);
  out.push(`${Q}fields: ${jlist(e.fields.map((f) => jobj(f)), Q, false)},`);
  const jtKeys = Object.keys(e.jumpTargets);
  if (jtKeys.length) {
    out.push(`${Q}jumpTargets: {`);
    jtKeys.forEach((mk, i) => out.push(`${Q}  ${j(mk)}: ${jmap(e.jumpTargets[mk], Q + '  ')}${i === jtKeys.length - 1 ? '' : ','}`));
    out.push(`${Q}},`);
  } else out.push(`${Q}jumpTargets: {},`);
  out.push(`${P}},`);
  return out;
}

/* ================================================================= 主流程 */

function main() {
  const srcFiles = [...new Set(OURS.map((o) => o.src)), ...CSRC.map((c) => c.file)];
  for (const f of srcFiles)
    if (!fs.existsSync(path.join(JAVA_DIR, f))) fail(`找不到被测源文件 ${path.join(JAVA_DIR, f)}`);
  fs.mkdirSync(RAW_DIR, { recursive: true });
  if (!OPTS.parseOnly) for (const f of fs.readdirSync(RAW_DIR)) if (/\.(txt|b64|tsv|sh|java)$/.test(f)) fs.rmSync(path.join(RAW_DIR, f));

  let jdkTag;
  if (OPTS.parseOnly) {
    process.stdout.write('[extract-javap] --parse-only：跳过 javac/javap，直接吃 tools/.javap-raw/ 里的旧采集\n');
    jdkTag = fs.existsSync(path.join(RAW_DIR, 'jdkver.txt')) ? fs.readFileSync(path.join(RAW_DIR, 'jdkver.txt'), 'utf8').trim() : '未知 JDK';
  } else {
    process.stdout.write(`[extract-javap] 采集（${OPTS.jdk === 'wsl' ? `WSL ${OPTS.distro}` : '本机 JDK'}）→ ${path.relative(REPO, RAW_DIR)}/ …\n`);
    jdkTag = OPTS.jdk === 'wsl' ? collectWsl() : collectWin();
  }
  process.stdout.write(`[extract-javap] 采集 JDK：${jdkTag}\n`);

  const readRaw = (key, suffix) => {
    const f = path.join(RAW_DIR, `${flat(key)}.${suffix}`);
    if (!fs.existsSync(f)) fail(`缺少中间产物 ${path.relative(REPO, f)} —— 采集阶段没跑成功`);
    return fs.readFileSync(f, 'utf8');
  };
  const readB64 = (key) => {
    const f = path.join(RAW_DIR, `${flat(key)}.class.b64`);
    if (!fs.existsSync(f)) fail(`缺少 ${path.relative(REPO, f)}`);
    const b = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64');
    if (!b.length) fail(`${key}: base64 解出 0 字节`);
    return b;
  };
  const libBytes = new Map();
  {
    const f = path.join(RAW_DIR, 'libs.b64.tsv');
    if (!fs.existsSync(f)) fail(`缺少 ${path.relative(REPO, f)} —— 库类的 magic/code_length 无法核对`);
    for (const line of fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n').split('\n')) {
      if (!line.trim()) continue;
      const [p, len, b64] = line.split('\t');
      if (!p || !len || !b64) fail(`libs.b64.tsv 行格式不对：${JSON.stringify(line.slice(0, 60))}`);
      const buf = Buffer.from(b64, 'base64');
      if (buf.length !== +len) fail(`${p}: 声明 ${len}B，base64 解出 ${buf.length}B`);
      libBytes.set(p, buf);
    }
  }

  const ENTRIES = new Map();
  const STATS = new Map();
  for (const o of OURS) {
    const srcText = fs.readFileSync(path.join(JAVA_DIR, o.src), 'utf8').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    const gFile = path.join(RAW_DIR, `${flat(o.key)}.javap-g.txt`);
    const { entry, stats } = buildEntry({
      key: o.key, kind: 'java', srcText, srcName: o.src,
      javapText: readRaw(o.key, 'javap.txt'),
      gText: fs.existsSync(gFile) ? fs.readFileSync(gFile, 'utf8') : null,
      bytes: readB64(o.key), notes: o.notes,
    });
    ENTRIES.set(o.key, entry); STATS.set(o.key, stats);
  }
  for (const l of LIBS) {
    const bytes = libBytes.get(l.jrt);
    if (!check(bytes, `libs.b64.tsv 里没有 ${l.jrt} 的原始字节`)) continue;
    const { entry, stats } = buildEntry({
      key: l.key, kind: 'library', srcText: null, bytes,
      javapText: readRaw(l.key, 'javap.txt'), methodWhitelist: l.methods,
    });
    ENTRIES.set(l.key, entry); STATS.set(l.key, stats);
  }
  for (const c of CSRC) {
    const srcText = fs.readFileSync(path.join(JAVA_DIR, c.file), 'utf8').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    ENTRIES.set(c.key, { kind: 'c', firstLine: 1, lines: srcText.split('\n'),
      classFile: null, cp: [], methods: {}, fields: [], jumpTargets: {} });
    STATS.set(c.key, { nInstr: 0, nMethodOut: 0 });
  }

  verifyAgainstSpec(ENTRIES);
  die();

  /* ---- 写文件（键序固定、UTF-8、\n、末尾无时间戳） */
  const order = [...OURS.map((o) => o.key), ...CSRC.map((c) => c.key), ...LIBS.map((l) => l.key)];
  for (const k of order) if (!check(ENTRIES.get(k), `条目 ${k} 没生成`)) continue;
  die();

  const body = ['window.JVM_SOURCES = {'];
  for (const key of order) body.push(...emitEntry(key, ENTRIES.get(key), '  ').map((x) => x.replace(/^  /, '')));
  body.push('};', '');

  const idx = [];
  for (const key of order) {
    const e = ENTRIES.get(key);
    if (!e || !e.classFile) continue;
    const cls = e.classFile.name;
    for (const mk of Object.keys(e.methods)) {
      idx.push(`  ${j(`${cls}.${mk}`)}: ${j(key)},`);
      idx.push(`  ${j(`${cls}::${mk}`)}: ${j(key)},`);
    }
    for (const f of e.fields) idx.push(`  ${j(`${cls}.${f.name}:${f.sig}`)}: ${j(key)},`);
  }
  body.push('window.JVM_SOURCE_INDEX = {', ...idx, '};');

  const header = [
    '// GENERATED BY tools/extract-javap.mjs — DO NOT EDIT',
    '// 复跑：node jvm-animation/tools/extract-javap.mjs        （默认走 WSL Ubuntu-24.04 的 javac/javap）',
    `// 采集 JDK：${jdkTag}`,
    '// 中间产物（javap 原始输出、class 原始字节 base64）在 tools/.javap-raw/，可随时删。',
    '// 所有数值都来自 javap -v -p -l 与 class 原始字节；bciToLine 的补全规则见 tools/extract-javap.mjs 文件头。',
    "// kind:'java' = 被测程序（lines[] 是 .java 逐行原文，含空行；firstLine=1 ⇒ 第 n 行 = lines[n-1]）。",
    "// kind:'library' = JDK 运行时镜像里的类，镜像里没有 .java ⇒ lines:[]、firstLine:0。",
    "// kind:'c' = S4 的 jnidemo.c，只有源码行（classFile/cp/methods 都是空）。",
    '// classFile.magic 是 u4 的十进制（0xCAFEBABE = 3405691582）；thisClass/superClass/access 是 class 里的原始索引/标志位。',
    '// 方法键 = "name:descriptor"；class 级 jumpTargets 再按 "name:descriptor" 分一层（一个 class 多个方法，扁平会串台）。',
    '// 每个方法另有 jumpTargets（goto/jsr/if*/tableswitch/lookupswitch 的静态边 + athrow/异常表的异常边）；ret 的返回地址静态不可知 ⇒ 不出边。',
    '// native/abstract 方法没有 Code 属性：codeLength:0、instrs:[]、maxStack/maxLocals:null、lineNumberTable:[]。',
    '',
  ];
  const text = header.concat(body).join('\n') + '\n';
  fs.mkdirSync(path.dirname(OPTS.out), { recursive: true });
  fs.writeFileSync(OPTS.out, text, { encoding: 'utf8' });
  ensureGitignore();

  let nCls = 0, nM = 0, nI = 0, nCp = 0, nJava = 0, nLib = 0, nC = 0;
  for (const key of order) {
    const e = ENTRIES.get(key);
    if (e.kind === 'java') nJava++; else if (e.kind === 'library') nLib++; else nC++;
    if (!e.classFile) continue;
    nCls++; nCp += e.cp.length;
    nM += Object.keys(e.methods).length;
    nI += (STATS.get(key) || { nInstr: 0 }).nInstr;
  }
  process.stdout.write(
    `\n[extract-javap] OK → ${path.relative(REPO, OPTS.out)}\n` +
    `  ${text.split('\n').length - 1} 行 / ${Buffer.byteLength(text, 'utf8')} 字节\n` +
    `  条目 ${order.length} 个（java ${nJava} + library ${nLib} + c ${nC}）= ${nCls} 个 class、${nM} 个方法、${nI} 条指令、${nCp} 项常量池\n` +
    (WARN.length ? `  提示（不影响产出）：\n${[...new Set(WARN)].slice(0, 20).map((w) => `    · ${w}`).join('\n')}\n` : '')
  );
}

/* --------------------------------------------------- 与设计文档的实测数对账 */

function verifyAgainstSpec(ENTRIES) {
  for (const [key, exp] of Object.entries(EXPECTED)) {
    const e = ENTRIES.get(key);
    if (!check(e, `EXPECTED 里有 ${key}，条目却没生成`)) continue;
    const total = [...Object.values(e.methods)].reduce((a, m) => a + m.instrs.length, 0);
    const cf = e.classFile;
    if (exp.bytes !== undefined) check(cf.bytes === exp.bytes, `${key}: class 体积 ${cf.bytes}B，设计文档 §四 实测 ${exp.bytes}B`);
    if (exp.cpItems !== undefined) check(e.cp.length === exp.cpItems, `${key}: 常量池 ${e.cp.length} 项（#1…#${e.cp.at(-1).idx}），§四/§七 实测 ${exp.cpItems} 项`);
    if (exp.thisClass !== undefined) check(cf.thisClass === exp.thisClass, `${key}: this_class=#${cf.thisClass}，§四 实测 #${exp.thisClass}`);
    if (exp.major !== undefined) check(cf.major === exp.major, `${key}: major=${cf.major}，§四 实测 ${exp.major}`);
    if (exp.fields !== undefined) check(cf.fieldsCount === exp.fields, `${key}: fields_count=${cf.fieldsCount}，§四 实测 ${exp.fields}`);
    if (exp.methods !== undefined) check(cf.methodsCount === exp.methods, `${key}: methods_count=${cf.methodsCount}，§四 实测 ${exp.methods}`);
    if (exp.instrs !== undefined) check(total === exp.instrs,
      `${key}: 指令总数 ${total}，设计文档 §四 实测 ${exp.instrs}（差 ${total - exp.instrs}）`);
    for (const [mk, sub] of Object.entries(exp)) {
      if (!sub || typeof sub !== 'object') continue;
      const m = e.methods[mk];
      if (!check(m, `${key}: 找不到方法 ${mk}（白名单/名字过滤把它挡掉了？）`)) continue;
      if (sub.instrs !== undefined) check(m.instrs.length === sub.instrs, `${key}::${mk} 指令 ${m.instrs.length} 条，实测 ${sub.instrs} 条`);
      if (sub.native !== undefined) check(m.native === sub.native && m.instrs.length === sub.instrs,
        `${key}::${mk} native=${m.native}/instrs=${m.instrs.length}，要求 native:${sub.native} 且 instrs:${sub.instrs}`);
      if (sub.maxStack !== undefined) check(m.maxStack === sub.maxStack, `${key}::${mk} max_stack=${m.maxStack}，§七 实测 ${sub.maxStack}`);
      if (sub.maxLocals !== undefined) check(m.maxLocals === sub.maxLocals, `${key}::${mk} max_locals=${m.maxLocals}，§七 实测 ${sub.maxLocals}`);
      if (sub.ops !== undefined) {
        const ops = m.instrs.map((x) => x.op).join(' ');
        check(ops === sub.ops, `${key}::${mk} 指令序列\n      实得 ${ops}\n      §四 ${sub.ops}`);
      }
      if (sub.lnt) {
        const got = JSON.stringify(m.lineNumberTable.map((x) => [x.line, x.bci]));
        const want = JSON.stringify(sub.lnt);
        check(got === want, `${key}::${mk} LineNumberTable 实得 ${got}，§四/§七 实测 ${want}`);
      }
      if (sub.bciToLine) {
        for (const [b, l] of Object.entries(sub.bciToLine))
          check(m.bciToLine.get(+b) === l, `${key}::${mk} bciToLine[${b}]=${m.bciToLine.get(+b)}，§5.1 实测 ${l}`);
        check(m.bciToLine.size === Object.keys(sub.bciToLine).length,
          `${key}::${mk} bciToLine 有 ${m.bciToLine.size} 项，§5.1 是 ${Object.keys(sub.bciToLine).length} 项`);
      }
      if (sub.lineToBci) {
        for (const [l, bcis] of Object.entries(sub.lineToBci))
          check(JSON.stringify(m.lineToBci.get(+l) || []) === JSON.stringify(bcis),
            `${key}::${mk} lineToBci[${l}]=${JSON.stringify(m.lineToBci.get(+l))}，§5.1 是 ${JSON.stringify(bcis)}`);
      }
    }
  }
  const multi = ENTRIES.get('Multi.java');
  check(multi && multi.notes === 'lambda 目标由 LambdaMetafactory 运行时生成，字节码不在 class 文件里',
    'Multi.java 条目缺 notes（lambda 目标类运行时生成，不伪造字节码）');
  const mmain = multi && multi.methods['main:([Ljava/lang/String;)V'];
  check(mmain && mmain.instrs[0].op === 'invokedynamic' && mmain.instrs[0].operand.startsWith('#7'),
    'Multi.main 第一条必须是 invokedynamic #7（§四 实测）');
  check(multi && multi.methods['lambda$main$0:()V'], 'Multi 没烘出 lambda$main$0():V');
  const ps = ENTRIES.get('java.io.PrintStream');
  for (const need of ['println:(Ljava/lang/String;)V', 'writeln:(Ljava/lang/String;)V',
    'write:(I)V', 'write:(Ljava/lang/String;)V', 'ensureOpen:()V', 'newLine:()V', 'flush:()V'])
    check(ps && ps.methods[need], `PrintStream 白名单没命中 ${need} —— println 的下钻链要断`);
  const bw = ENTRIES.get('java.io.BufferedWriter');
  for (const need of ['flushBuffer:()V', 'newLine:()V', 'write:(Ljava/lang/String;II)V'])
    check(bw && bw.methods[need], `BufferedWriter 白名单没命中 ${need} —— writeln 之后的下钻在这一层`);
  const wr = ENTRIES.get('java.io.Writer');
  for (const need of ['write:(Ljava/lang/String;)V', 'write:(Ljava/lang/String;II)V'])
    check(wr && wr.methods[need], `Writer 白名单没命中 ${need} —— BufferedWriter 没有 write(String)，只在父类`);
  const th = ENTRIES.get('java.lang.Thread');
  for (const need of ['start:()V', 'run:()V', 'join:()V', 'start0:()V', 'exit:()V'])
    check(th && th.methods[need], `Thread 白名单没命中 ${need}`);
  const t0 = th && th.methods['start0:()V'];
  check(t0 && t0.native === true && t0.instrs.length === 0 && t0.codeLength === 0,
    'Thread.start0:()V 必须是 native:true / instrs:[] / codeLength:0（没有 Code 属性）');
  const str = ENTRIES.get('java.lang.String');
  check(str && str.methods['valueOf:(Ljava/lang/Object;)Ljava/lang/String;'], 'String.valueOf(Object) 没烘进来');
  const sys = ENTRIES.get('java.lang.System');
  check(sys && sys.fields.some((f) => f.name === 'out' && f.sig === 'Ljava/io/PrintStream;'), 'System.out 字段没烘进来');
  check(sys && sys.methods['<clinit>:()V'], 'System.<clinit> 没烘进来');
  const obj = ENTRIES.get('java.lang.Object');
  check(obj && obj.methods['<init>:()V'], 'Object.<init> 没烘进来');
  const lm = ENTRIES.get('java.lang.invoke.LambdaMetafactory');
  check(lm && Object.keys(lm.methods).some((k) => k.startsWith('metafactory:')), 'LambdaMetafactory.metafactory 没烘进来');
  const run = ENTRIES.get('java.lang.Runnable');
  check(run && run.methods['run:()V'] && run.methods['run:()V'].abstract === true, 'Runnable.run() 不是一条无 Code 的抽象方法？');
  const circle = ENTRIES.get('Shapes$Circle.java');
  const ca = circle && circle.methods['area:()D'];
  check(ca && ca.instrs.some((i) => i.op === 'ldc2_w'), 'Shapes$Circle.area():()D 里没找到 ldc2_w（double 常量 3.14159）');
  check(!!(ENTRIES.get('Shapes$Resolvable.java') && (ENTRIES.get('Shapes$Resolvable.java').classFile.access & 0x0200)),
    'Shapes$Resolvable 该是 ACC_INTERFACE');
  const jd = ENTRIES.get('JniDemo.java');
  check(jd && Object.keys(jd.methods).length === 5, `JniDemo 输出了 ${jd && Object.keys(jd.methods).length} 个方法，应为 5`);
  check(ENTRIES.get('java.io.PrintStream') && ENTRIES.get('java.lang.Thread') &&
    ENTRIES.get('java.lang.Thread').methods['start:()V'].instrs.length > 0, 'PrintStream/Thread 的 Code 没拿到');
}

function ensureGitignore() {
  const gi = path.join(REPO, '.gitignore');
  const line = 'jvm-animation/tools/.javap-raw/';
  if (!fs.existsSync(gi)) { fs.writeFileSync(gi, `# javap 抽取的中间产物\n${line}\n`, 'utf8'); return; }
  let t = fs.readFileSync(gi, 'utf8');
  if (t.split(/\r?\n/).some((l) => l.trim() === line || l.trim() === `${line}` )) return;
  if (!t.endsWith('\n')) t += '\n';
  t += `# javap 抽取脚本的中间产物（javap 原始输出 + class 字节 base64），可删\n${line}\n`;
  fs.writeFileSync(gi, t, 'utf8');
  process.stdout.write(`[extract-javap] 已在 .gitignore 追加一行：${line}\n`);
}

try { main(); } catch (err) {
  if (PROBLEMS.length) die();
  process.stderr.write(`\n[extract-javap] 崩了：${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
}
