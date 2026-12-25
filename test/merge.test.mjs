// merge.js / statusline.js 的单元测试。跑法：node --test jvm-animation/test/merge.test.mjs
//
// 帧对象一律内联手搓：测试不依赖 sources.js / facts.js，那两个文件缺席时也必须能跑。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

globalThis.window = globalThis;
const req = createRequire(import.meta.url);
req('../js/data/scenes.js');
req('../js/data/phases.js');
req('../js/merge.js');
req('../js/data/statusline.js');
// verify.js 在载入的那一刻就把 window.JVM_SOURCES / JVM_FACTS 抓进闭包，
// 所以两个生成物必须在它之前 require；文件缺席时下面用到它们的用例自动 skip。
let HAS_DATA = true;
try { req('../js/data/facts.js'); req('../js/data/sources.js'); }
catch (e) { HAS_DATA = false; }
// verify.js 只在浏览器里自动跑（`if (typeof document !== 'undefined') run()`），
// 载入它只是为了拿 JVM.v4 —— 栈深模拟器的槽位规则必须有独立于数据文件的单元反证。
req('../js/verify.js');

const { buildState, apply, snapshot, emptyState, assignNos } = globalThis.JVM;
const V4 = globalThis.JVM.v4;
const H = globalThis.JVM.HEAP;

function mainThread(frames, state) {
  return { tid: 'main', name: 'main', kind: 'java', state: state || 'RUNNABLE', stackBase: 0x7FFD00000000, stackKb: 8192,
    pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 0, kind: 'java' },
    frames: frames === undefined ? [{ klass: 'Hello', method: 'main', bci: 0, locals: [], operands: [] }] : frames,
    nativeFrames: [] };
}

const A1 = {
  scene: 'startup', phase: 'launch', anchor: true, tag: 'verified', layer: 'os', focus: 'maps',
  src: { kind: 'os', cls: null, note: 'execve' },
  pc: null, currentThread: 'launcher',
  threads: { upsert: [{ tid: 'launcher', name: 'launcher', kind: 'native', state: 'RUNNABLE', pc: { thread: 'launcher', kind: 'native' }, frames: [], nativeFrames: [{ sym: '_start', lib: 'java', off: 0 }] }] },
  heap: { base: H.base, size: 0, regionSize: 0, used: 0, upsert: [] },
  mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, classes: [] },
  maps: { upsert: [{ name: 'java', off: 0, sizeKb: 16, perm: 'r-xp', nmt: 'Internal' }] },
  phys: { upsert: [{ cat: 'MemTotal', reservedKb: 1000, committedKb: 1000 }] },
  term: { lines: [''] },
};
const A2 = {
  scene: 'startup', phase: 'meminit', anchor: true, tag: 'inferred', layer: 'hotspot', focus: 'phys',
  src: { kind: 'cpp', cls: 'universe.cpp', note: 'init' },
  pc: { thread: 'launcher', klass: null, method: 'init', bci: null, kind: 'native' },
  currentThread: 'launcher',
  threads: { upsert: [A1.threads.upsert[0], { tid: 'vm', name: 'VM Thread', kind: 'vm', state: 'RUNNABLE', pc: { thread: 'vm', kind: 'vm' }, frames: [], nativeFrames: [{ sym: 'WatcherThread::sleep', lib: 'libjvm.so', off: 0 }] }] },
  heap: { base: H.base, size: H.size, regionSize: H.regionSize, used: 0, upsert: [] },
  mt: { loadedCount: 0, metaspaceUsedKb: 0, classSpaceUsedKb: 0, classes: [] },
  maps: { upsert: [{ name: 'java', off: 0, sizeKb: 16, perm: 'r-xp', nmt: 'Internal' },
                   { name: 'heap (anon)', off: 0x5c000000, sizeKb: 65536, perm: 'rw-p', nmt: 'Heap' }] },
  phys: { upsert: [{ cat: 'MemTotal', reservedKb: 1000, committedKb: 1000 }, { cat: 'Heap', reservedKb: 65536, committedKb: 0 }] },
  term: { lines: [''] },
};

test('锚点快照给出完整世界，no 由 assignNos 按下标赋值', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch' }];
  assert.equal(assignNos(frames), 2);
  assert.equal(frames[0].no, 0);
  assert.equal(frames[1].no, 1);
  const s = buildState(frames, 0);
  assert.equal(s.scene, 'startup');
  assert.equal(s.phase, 'launch');
  assert.equal(s.maps.mappings.length, 1);
  assert.equal(s.threads.length, 1);
  assert.equal(s.term.lines.length, 12);
  assert.equal(s.changed.first, true);
  assert.equal(s.focus, 'maps');
});

test('增量帧继承未写的字段，pc 整体覆盖', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch', pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 3, kind: 'java' } },
    { scene: 'startup', phase: 'launch', pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 6, kind: 'java' } }];
  assignNos(frames);
  const s = buildState(frames, 2);
  assert.equal(s.pc.bci, 6);
  assert.equal(s.maps.mappings.length, 1);          // 段继承锚点
  assert.equal(s.tag, 'verified');                   // 标量粘住
  assert.ok(s.changed.pc);
});

test('heap.objs / maps / threads 的 drop 生效，upsert 各自按自己的键', () => {
  const frames = [A1, {
    scene: 'startup', phase: 'launch',
    heap: { upsert: [{ addr: H.base + 0x18, cls: 'java/lang/String', size: 24, layout: [{ off: 0, sz: 24, name: 'x' }] },
                     { addr: H.base + 0x30, cls: '[B', size: 32, layout: [] }] },
    maps: { upsert: [{ name: 'heap (anon)', off: 0x1000, sizeKb: 4, perm: 'rw-p' }, { name: 'heap (anon)', off: 0x2000, sizeKb: 4, perm: 'r--p' }] },
  }, {
    // drop 与 upsert 同一键时后写者胜（upsert 是 update），所以跨帧才叫"消失"。
    scene: 'startup', phase: 'launch',
    heap: { dropAddrs: [H.base + 0x30] },
    maps: { drop: ['java'] },
    threads: { drop: ['launcher'] },
  }];
  assignNos(frames);
  const s = buildState(frames, 2);
  assert.deepEqual(s.heap.objs.map((o) => o.cls), ['java/lang/String']);
  assert.deepEqual(s.maps.mappings.map((m) => m.name + '#' + m.perm), ['heap (anon)#rw-p', 'heap (anon)#r--p']);
  assert.deepEqual(s.threads, []);
  assert.deepEqual(s.changed.objsDropped, [H.base + 0x30]);
  assert.deepEqual(s.changed.mapsDropped, ['java']);
});

test('term 只追加：put/enter 语义与 VGA 一致，lines 只属于锚点', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch', term: { put: 'ab', enter: true } },
    { scene: 'startup', phase: 'launch', term: { put: 'cd\n' } }];
  assignNos(frames);
  const s = buildState(frames, 2);
  assert.deepEqual(s.term.lines.slice(0, 2), ['ab', 'cd']);
  assert.equal(s.term.out, 4);
  assert.equal(s.changed.term, true);
});

test('term 满 12 行上滚，80 列自动换行', () => {
  const frames = [A1];
  for (let i = 1; i <= 15; i++) frames.push({ scene: 'startup', phase: 'launch', term: { put: 'L' + i, enter: true } });
  assignNos(frames);
  const s = buildState(frames, 15);
  assert.equal(s.term.lines.length, 12);
  // L1..L15 每条都带一个 enter：最后一次 enter 又把光标推回满行的下一格，
  // 于是 L1/L2/L3/L4 四行都滚出去了，首行是 L5、末行是空的光标行。
  assert.equal(s.term.lines[0], 'L5');
  assert.deepEqual(s.term.lines.slice(1, 11), ['L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15']);
  assert.equal(s.term.lines[11], '');
  const wide = buildState([A1, { scene: 'startup', phase: 'launch', term: { put: 'x'.repeat(85) } }], 1);
  assert.equal(wide.term.lines[0].length, 80);
  assert.equal(wide.term.lines[1], 'xxxxx');
});

// ── stderr 通道（spec:ui §5.4「stderr 转红」）：ui-term 读 state.term.errs，merge 必须把它合并出来 ──
// 帧里的 errs 是**网格行号**数组，与 put/enter 同族：增量、粘住、只有 cls/换锚点才清零。
// 实测 facts.so.loadLibraryRun.stderr 是空串，所以 352 帧里一帧都没用 errs —— 这条通道是接通而非伪造。
test('term.errs：行号按增量合并、粘住不回退，cls 与锚点清零', () => {
  const frames = [A1,
    { scene: 'startup', phase: 'launch', term: { put: 'out-1', enter: true } },
    { scene: 'startup', phase: 'launch', term: { put: 'err-1', errs: [1], enter: true } },
    { scene: 'startup', phase: 'launch', term: { put: 'out-2', enter: true } },
    { scene: 'startup', phase: 'launch', term: { put: 'err-2', errs: [3] } }];
  assignNos(frames);
  assert.deepEqual(buildState(frames, 1).term.errs, [], '没标 stderr 就没有红行');
  assert.deepEqual(buildState(frames, 2).term.errs, [1], '行号指 put 落定的那一行（enter 之后仍然指它）');
  assert.deepEqual(buildState(frames, 3).term.errs, [1], '本帧没写 errs 也粘住');
  const s = buildState(frames, 4);
  assert.deepEqual(s.term.errs, [1, 3], '两帧的 errs 取并集且升序');
  assert.deepEqual(s.term.lines.slice(0, 4), ['out-1', 'err-1', 'out-2', 'err-2']);
  const cleared = buildState([...frames, { scene: 'startup', phase: 'launch', term: { cls: true } }], 5);
  assert.deepEqual(cleared.term.errs, [], 'cls 清屏同时清掉行号');
  const reanchored = buildState([...frames.slice(0, 4), { ...A2, scene: 'startup', phase: 'launch' }], 4);
  assert.deepEqual(reanchored.term.errs, [], '锚点帧是全量帧：errs 只能由它自己给');
});

test('term.errs 跟着屏幕上滚：行号一起上移，红行始终指着同一行文字', () => {
  const frames = [A1];
  for (let i = 1; i <= 13; i++) frames.push({ scene: 'startup', phase: 'launch', term: { put: 'L' + i, enter: true } });
  frames[12].term.errs = [11];          // L12 写进第 11 行（最后一格），随后的 enter 触发第一次上滚
  assignNos(frames);
  const s12 = buildState(frames, 12);
  assert.equal(s12.term.lines[0], 'L2', '滚掉了 L1');
  assert.equal(s12.term.lines[10], 'L12');
  assert.deepEqual(s12.term.errs, [10], '帧标的是写入时的第 11 行，enter 上滚后标记跟着走到第 10 行');
  assert.equal(s12.term.lines[s12.term.errs[0]], 'L12', '红行仍然指着 L12 —— 转色没转错行');
  frames[13].term.errs = [11];          // 第二次上滚前，把此刻的最后一行（L13）也标成 stderr
  const s13 = buildState(frames, 13);
  assert.equal(s13.term.lines[0], 'L3');
  assert.deepEqual(s13.term.errs, [9, 10], '两格标记一起上移；滚出顶行的标记随之消失');
  assert.equal(s13.term.lines[9], 'L12');
  assert.equal(s13.term.lines[10], 'L13');
});

test('term.exit：帧给退出码即粘住，0 也算给过（不是 falsy）', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch', term: { exit: 0 } },
    { scene: 'startup', phase: 'launch', term: { put: 'x' } }];
  assignNos(frames);
  assert.equal(buildState(frames, 0).term.exit, undefined, '帧没给就是"还没退出"');
  assert.equal(buildState(frames, 1).term.exit, 0);
  assert.equal(buildState(frames, 2).term.exit, 0, 'exit 与 put 同族：粘住不回退');
  const alias = buildState([A1, { scene: 'startup', phase: 'launch', term: { exitCode: 3 } }], 1);
  assert.equal(alias.term.exit, 3, '帧写 exitCode 也认（ui-term 两种字段都读）');
  const anchored = buildState([{ ...A1, term: { lines: [''], exit: 1 } }, { scene: 'startup', phase: 'launch' }], 1);
  assert.equal(anchored.term.exit, 1, '锚点帧也能带退出码');
});

test('跳步从本阶段锚点重放，不回退上一阶段的 term/threads', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch', term: { put: '上一阶段' } }, A2,
    { scene: 'startup', phase: 'meminit', term: { put: 'x' } }];
  assignNos(frames);
  const s = buildState(frames, 3);
  assert.equal(s.phase, 'meminit');
  assert.equal(s.term.lines[0], 'x');                  // 锚点覆盖了阶段一的内容
  assert.equal(s.maps.mappings.length, 2);
  assert.equal(s.heap.size, H.size);
  assert.equal(s.threads.length, 2);
  const manual = apply(apply(snapshot(A2), frames[3]), {});
  assert.deepEqual(s.term.lines, manual.term.lines);
});

test('mt.classes 合并 cp 到项级，threads[].frames 整数组重写', () => {
  const frames = [A1, {
    scene: 'startup', phase: 'launch',
    mt: { loadedCount: 1, classes: [{ name: 'Hello', cpCount: 28, cp: [{ idx: 9, kind: 'Fieldref', text: 'System.out', state: 'unresolved' }] }] },
  }, {
    scene: 'startup', phase: 'launch',
    mt: { classes: [{ name: 'Hello', cp: [{ idx: 9, state: 'resolved' }, { idx: 7, kind: 'String', text: '"Hi"' }] }] },
    threads: { upsert: [mainThread([{ klass: 'Hello', method: 'main', bci: 3, locals: [{ slot: 0, name: 'args' }], operands: [{ val: 'String@0x18' }] }])] },
  }];
  assignNos(frames);
  const s = buildState(frames, 2);
  assert.equal(s.mt.classes.length, 1);
  assert.deepEqual(s.mt.classes[0].cp.map((c) => c.idx + ':' + c.state), ['7:undefined', '9:resolved']);
  assert.equal(s.mt.classes[0].cpCount, 28);
  assert.equal(s.threads.length, 2);                 // 锚点的 launcher 还在，本帧新增 main
  const main = s.threads.filter((t) => t.tid === 'main')[0];
  assert.equal(main.frames.length, 1);
  assert.equal(main.frames[0].operands.length, 1);
  assert.ok(s.changed.mt.indexOf('Hello') >= 0);
});

test('changed 出参分六路：pc / threads / objs / mt / maps / term', () => {
  const frames = [A1, {
    scene: 'startup', phase: 'launch',
    pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 0, kind: 'java' },
    currentThread: 'launcher',
    threads: { upsert: [{ tid: 'launcher', state: 'RUNNABLE' }] },
    heap: { upsert: [{ addr: H.base + 0x40, cls: 'java/lang/Object', size: 16, layout: [] }] },
    mt: { classes: [{ name: 'Hello' }] },
    maps: { upsert: [{ name: 'libc.so.6', off: 0, sizeKb: 1, perm: 'r-xp' }] },
    term: { put: 'z' },
  }];
  assignNos(frames);
  const c = buildState(frames, 1).changed;
  assert.equal(c.pc, true);
  assert.deepEqual(c.threads, ['launcher']);
  assert.deepEqual(c.objs, [H.base + 0x40]);
  assert.deepEqual(c.mt, ['Hello']);
  assert.deepEqual(c.maps, ['libc.so.6#r-xp']);
  assert.equal(c.term, true);
});

test('merge 不改原始帧对象', () => {
  const frames = [A1, { scene: 'startup', phase: 'launch', heap: { upsert: [{ addr: H.base + 0x18, cls: 'X', size: 8, layout: [] }] },
    threads: { upsert: [{ tid: 'launcher', state: 'RUNNABLE' }] } }];
  assignNos(frames);
  buildState(frames, 1);
  assert.equal(A1.maps.upsert.length, 1);
  assert.equal(A1.threads.upsert[0].state, 'RUNNABLE');
  assert.ok(!('state' in A1.threads.upsert[0]) || A1.threads.upsert[0].state === 'RUNNABLE');
  assert.equal(A1.term.lines.length, 1);
});

test('emptyState 给 12 行空缓冲与全套默认值', () => {
  const s = emptyState();
  assert.equal(s.term.lines.length, 12);
  assert.equal(s.no, -1);
  assert.equal(s.evidence, null);
  assert.deepEqual(s.threads, []);
  assert.deepEqual(s.heap.objs, []);
  assert.deepEqual(s.mt.classes, []);
  assert.equal(s.layer, 'jvms');
});

test('口径切换：JNI 实据决定 java 还是 native 两套 chip（不看 src.kind/pc.kind）', () => {
  const java = buildState([A1, { scene: 'startup', phase: 'launch', src: { kind: 'byte', cls: 'Hello', method: 'main', bci: 3 },
    pc: { thread: 'main', klass: 'Hello', method: 'main', bci: 3, kind: 'java' },
    threads: { upsert: [mainThread()] } }], 1);
  assert.equal(globalThis.JVM.statusMode(java), 'java');
  const nat = buildState([A1, { scene: 'jni', phase: 's4-call', src: { kind: 'native', cls: 'JniDemo', method: 'nativeAdd' },
    pc: { thread: 'main', klass: 'JniDemo', method: 'nativeAdd', bci: null, kind: 'native', args: 'rdi=env' },
    threads: { upsert: [Object.assign(mainThread(), { state: 'NATIVE' })] } }], 1);
  assert.equal(globalThis.JVM.statusMode(nat), 'native');
  // 反证（评审 A6 B-1）：启动期的 VM 内部 C++ 帧没有 JNIEnv/jclass，不许套 JNI 档
  const cpp = buildState([A1, { scene: 'startup', phase: 'meminit', src: { kind: 'cpp', cls: 'Universe', method: 'initialize' },
    pc: { thread: 'launcher', kind: 'native', sym: 'Universe::initialize' },
    threads: { upsert: [Object.assign(mainThread(), { kind: 'native' })] } }], 1);
  assert.equal(globalThis.JVM.statusMode(cpp), 'java',
    'kind:cpp + pc.kind:native 共 140 帧曾全部错档成 JNI（JNIEnv=— / jclass=— / 局部引用表=▒0）');
  const chips = globalThis.JVM.CHIPS;
  assert.ok(chips.java.some((c) => c.name === '操作数栈'));
  assert.ok(!chips.java.some((c) => /rdi|rsi|rdx|rcx|rax/.test(c.name)), 'Java 口径不许出现物理寄存器名');
  assert.ok(chips.native.some((c) => c.name === '参数'));
  assert.equal(chips.native.find((c) => c.name === '参数').of(nat), 'rdi=env');
  assert.equal(chips.java.find((c) => c.name === 'PC').of(java), 'Hello::main @ bci 3');
});

test('固定 chip「视角」永远说"执行之前"', () => {
  const s = buildState([A1, { scene: 'startup', phase: 'launch' }], 1);
  const view = globalThis.JVM.FIXED_CHIPS.find((c) => c.name === '视角');
  assert.equal(view.of(s), '● 本帧内存 = 第 1 步执行之前');
  const basis = globalThis.JVM.FIXED_CHIPS.find((c) => c.name === '依据');
  assert.equal(basis.of(s), '实测');
  assert.equal(basis.cls(s), '');
  const demo = buildState([{ ...A1 }, { scene: 'startup', phase: 'launch', tag: 'demo' }], 1);
  assert.equal(basis.of(demo), '⚠ 演示时序');
  assert.equal(basis.cls(demo), 'demo');
});

// ── V4 的槽位规则（JVMS §2.11.1 / §4.3.3）：参数槽数只由类型决定，与描述符的字符数无关 ──
// 这条以前只在 verify.js 的 V4 自证里跑，测试文件里没有；把它搬进单测是因为
// 「带对象参数的 invokestatic 被算成 delta −17」这个缺陷恰好就是从 argSlots 数字符来的。
test('argSlots：混合签名按类型算槽数，L…; 再长也只占一格', () => {
  assert.equal(V4.argSlots('(Ljava/lang/String;II)V'), 3);          // 引用 1 + int 1 + int 1
  assert.equal(V4.argSlots('([Ljava/lang/String;)V'), 1);           // String[] 仍是一个参数
  assert.equal(V4.argSlots('(Ljava/lang/String;Ljava/io/PrintStream;J)D'), 4);  // 1+1+2
  assert.equal(V4.argSlots('(JLjava/lang/String;D[C)I'), 6);        // long 2 + 引用 1 + double 2 + char[] 1
  assert.equal(V4.argSlots('()V'), 0);
  assert.equal(V4.argSlots('([[BII)V'), 3);                          // 多维数组前缀不叠加
  assert.equal(V4.argSlots('(Ljava/lang/invoke/MethodHandles$Lookup;Ljava/lang/String;' +
    'Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/CallSite;'), 3); // invokedynamic 的 BSME 三参
  assert.equal(V4.argSlots('(L)I'), null);                            // 截不到 ';' → 认不出，不许蒙
  assert.equal(V4.argSlots('(X)V'), null);                            // 非法类型字符 → 整条按不可反证
  assert.equal(V4.retSlots('(I)V'), 0);
  assert.equal(V4.retSlots('()Ljava/lang/String;'), 1);
  assert.equal(V4.retSlots('()J'), 2);
  assert.equal(V4.retSlots('()D'), 2);
  assert.equal(V4.retSlots('()[Ljava/lang/Object;'), 1);
});

test('argSlots 驱动的 invoke 出入栈：对象参数不再被按字符数弹走', () => {
  function ins(text, op) { return { op: op || 'invokestatic', text: text, operand: '' }; }
  // `invokestatic #45 // Method Shapes.print:(LShapes$Shape;)V`：旧实现按字符数把 17 个字符当 17 槽，
  // 栈深直接翻负 → 整帧被判"无法反算"跳过。正确值：弹 1 格接收者、返回 V → 净 −1。
  let st = [1];
  assert.equal(V4.simStep(st, ins('8: invokestatic #45 // Method Shapes.print:(LShapes$Shape;)V')), null);
  assert.equal(V4.slots(st), 0);
  st = [1, 1];                                                        // (arrref, s)：print 只弹 s，arrref 那格它不碰
  assert.equal(V4.simStep(st, ins('53: invokestatic #45 // Method Shapes.print:(LShapes$Shape;)V')), null);
  assert.equal(V4.slots(st), 1);
  // invokevirtual 除了参数还要多弹一格 objectref：(arrref, s) 进 → describe 弹 s、压回一个 String → 2 槽出
  st = [1, 1];
  assert.equal(V4.simStep(st, ins('4: invokevirtual #13 // Method Shapes$Shape.describe:()Ljava/lang/String;', 'invokevirtual')), null);
  assert.equal(V4.slots(st), 2);
  // 返回 double 的虚调用：弹 objectref 1 格、压 2 格（一个 double 占两槽）→ 2 槽进、3 槽出
  st = [1, 1];
  assert.equal(V4.simStep(st, ins('8: invokevirtual #19 // Method Shapes$Shape.area:()D', 'invokevirtual')), null);
  assert.equal(V4.slots(st), 3);
  // 两个 long 参数的静态方法：弹 2+2、压 2
  st = [2, 2];
  assert.equal(V4.simStep(st, ins('3: invokestatic #7 // Method add:(JJ)J')), null);
  assert.equal(V4.slots(st), 2);
});

// ── merge.js 的锚点快照必须与 apply() 同一套 upsert 语义（同键塌成一格）──
test('锚点快照按 name#perm / addr / tid 去重，画出重复行是 bug', () => {
  const seg = (name, perm, off, sizeKb) => ({ name: name, perm: perm, off: off, sizeKb: sizeKb });
  const anchor = {
    scene: 'startup', phase: 'launch', anchor: true,
    maps: { upsert: [seg('libc.so.6', 'r-xp', 0x1000, 10), seg('libc.so.6', 'r-xp', 0x1000, 12),
                     seg('libc.so.6', 'r--p', 0x2000, 4), seg('heap (anon)', 'rw-p', 0x3000, 65536)] },
    heap: { base: H.base, size: H.size, upsert: [{ addr: H.base + 0x18, cls: 'java/lang/String', size: 24, layout: [] },
                                                 { addr: H.base + 0x18, cls: 'java/lang/String', size: 24, layout: [] }] },
    threads: { upsert: [{ tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE', stackBase: 1, frames: [], nativeFrames: [] },
                        { tid: 'main', name: 'main', kind: 'java', state: 'BLOCKED', stackBase: 1, frames: [], nativeFrames: [] }] },
    phys: { upsert: [{ cat: 'Heap', reservedKb: 1, committedKb: 1 }, { cat: 'Heap', reservedKb: 65536, committedKb: 0 }] },
    mt: { classes: [{ name: 'Hello', cp: [{ idx: 9, state: 'unresolved' }] }, { name: 'Hello', cp: [{ idx: 9, state: 'resolved' }, { idx: 7, kind: 'String' }] }] },
    term: { lines: [''] }
  };
  const s = snapshot(assignNos([anchor]) === 1 ? anchor : anchor);
  assert.deepEqual(s.maps.mappings.map((m) => m.name + '#' + m.perm),
    ['libc.so.6#r-xp', 'libc.so.6#r--p', 'heap (anon)#rw-p']);      // 同名不同 perm 是两段，同名同 perm 塌一格
  assert.equal(s.maps.mappings.filter((m) => m.name === 'libc.so.6' && m.perm === 'r-xp').length, 1);
  assert.equal(s.maps.mappings.find((m) => m.perm === 'r-xp' && m.name === 'libc.so.6').sizeKb, 12, '后写者胜（与 apply 一致）');
  assert.equal(s.heap.objs.length, 1);
  assert.equal(s.threads.length, 1);
  assert.equal(s.threads[0].state, 'BLOCKED', '同 tid 的线程整条覆盖，与 apply() 同语义');
  assert.deepEqual(s.phys.bars.map((b) => b.cat), ['Heap']);
  assert.equal(s.mt.classes.length, 1);
  assert.deepEqual(s.mt.classes[0].cp.map((c) => c.idx + ':' + c.state), ['7:undefined', '9:resolved']);
  // 锚点重放 == 从空态 apply 同一帧：两种"同一个世界"的画法必须一致
  const viaApply = apply(emptyState(), anchor);
  assert.deepEqual(JSON.parse(JSON.stringify(s.maps.mappings)), JSON.parse(JSON.stringify(viaApply.maps.mappings)));
});

test('findMethod：一个名字命中多个重载时必须把候选交回调用方，绝不返回第一条', () => {
  const entry = { methods: { 'join:()V': { name: 'join' }, 'join:(J)V': { name: 'join' }, 'join:(JI)V': { name: 'join' },
                             'start:()V': { name: 'start' } } };
  const amb = globalThis.JVM.findMethod(entry, 'join');
  assert.equal(amb.method, null);
  assert.equal(amb.ambiguous, true);
  assert.deepEqual(amb.keys, ['join:()V', 'join:(J)V', 'join:(JI)V']);
  const uniq = globalThis.JVM.findMethod(entry, 'start');
  assert.equal(uniq.ambiguous, false);
  assert.equal(uniq.key, 'start:()V');
  const exact = globalThis.JVM.findMethod(entry, 'join:(JI)V');
  assert.equal(exact.key, 'join:(JI)V');
  assert.equal(exact.ambiguous, false);
});

// 「合理跳过」必须是**分类清楚**的跳过，不能是一句笼统的"未表化"。
// 这里造一个真推不出的菱形（两条路径带着不同栈深汇合到同一个 bci），
// 要求模拟器明确承认汇合处算不出来、并把两条路径各自的槽数写进原因里。
test('V4：分支汇合处栈深不同 → 明确报"不可线性推"，并带上两条路径的槽数', () => {
  const M = { name: 'm', descriptor: '()V', maxLocals: 2, maxStack: 2,
    jumpTargets: { 1: [6], 5: [6] },
    instrs: [
      { bci: 0, op: 'iload_0', size: 1, text: '0: iload_0' },
      { bci: 1, op: 'ifeq', size: 3, text: '1: ifeq 6' },
      { bci: 4, op: 'iconst_1', size: 1, text: '4: iconst_1' },
      { bci: 5, op: 'goto', size: 3, text: '5: goto 6' },
      { bci: 6, op: 'return', size: 1, text: '6: return' }
    ] };
  const sim = V4.simMethod(M);
  assert.equal(sim.depth[0], 0);
  assert.equal(sim.depth[1], 1, 'ifeq 执行前栈上有 iload_0 压的那一格');
  assert.equal(sim.depth[4], 0, '走跳边的路径在 ifeq 之后是空的');
  // 汇合处：depth 里还留着先到那条路径的槽数，但 bad 一定被写上 —— V4 取数的顺序是
  // "bad 优先于 depth"（verify.js: `sim.bad[bci] === undefined ? sim.depth[bci] : undefined`），
  // 所以这一格进"明确跳过"，绝不会拿先到那条的 0 去和帧里手写的格数硬比。
  assert.match(sim.bad[6], /不可线性推：分支汇合处两条路径栈深不同（0 vs 1）/);
  assert.equal(sim.depth[5], 1, '汇合之外的直路仍然算得出来');
});

// V3 的 endBci 语义（并帧）：src.bci 是段首、src.endBci 是段尾，下一帧必须从段尾的下一条起。
// 反向也要成立：把段尾抹掉就等于凭空跳过几条 javap 里存在的指令，必须报。
test('V3：并帧用 endBci 声明段尾，段尾与下一帧之间不许留缝', { skip: !HAS_DATA && 'sources.js 未交付' }, () => {
  const SO = globalThis.JVM_SOURCES, HE = SO['Hello.java'];
  const MAIN = HE.methods['main:([Ljava/lang/String;)V'];
  const tbl = MAIN.instrs;                       // javap 实测：0 ldc / 2 astore_1 / 3 getstatic / 6 aload_1 / 7 invokevirtual / 10 return
  function frameOf(bci, endBci) {
    const ins = tbl.find((x) => x.bci === bci);
    // endBci 只在并帧时写：段尾 = 本帧派发的最后一条指令（不是下一条！下一条由下一帧负责）
    const src = { kind: 'byte', cls: 'Hello', method: 'main', bci: bci, expect: ins.op };
    if (endBci !== undefined) src.endBci = endBci;
    return { scene: 'startup', phase: 'launch', src: src, what: 'w', next: 'n', cite: 'c',
      pc: { thread: 'main', klass: 'Hello', method: 'main', bci: bci, kind: 'java' },
      threads: { upsert: [{ tid: 'main', name: 'main', kind: 'java', state: 'RUNNABLE', stackBase: 1, stackKb: 8,
        pc: { thread: 'main', klass: 'Hello', method: 'main', bci: bci, kind: 'java' },
        frames: [{ klass: 'Hello', method: 'main', bci: bci, locals: [], operands: [] }], nativeFrames: [] }] } };
  }
  const bcis = tbl.map((x) => x.bci);
  const steps = globalThis.JVM.STEPS;
  try {
    // (1) 逐条一帧：真实顺序天然无缝
    let frames = [{ ...A1 }, ...bcis.map((b) => frameOf(b))];
    assignNos(frames); globalThis.JVM.STEPS = frames;
    assert.deepEqual(globalThis.JVM.runVerify().filter((x) => x.indexOf('V3 ') === 0), [], '逐条一帧必须无缝');
    // (2) 把 2/3 两条并成一帧（Hello.main 里 astore_1 + getstatic）：声明段尾之后仍然无缝
    frames = [{ ...A1 }, frameOf(bcis[0]), frameOf(2, 3), frameOf(6), frameOf(7), frameOf(10)];
    assignNos(frames); globalThis.JVM.STEPS = frames;
    assert.deepEqual(globalThis.JVM.runVerify().filter((x) => x.indexOf('V3 ') === 0), [], '声明了 endBci 的并帧同样无缝');
    // (3) 反证：段尾一抹掉，bci 2 之后直接跳到 6 —— 凭空跳过 3/4/5 三条真实指令，V3 必须报
    delete frames[2].src.endBci;
    const fl = globalThis.JVM.runVerify().filter((x) => x.indexOf('V3 ') === 0);
    assert.equal(fl.length, 1, '没有 endBci 的并帧必须被 V3 抓到（实得 ' + JSON.stringify(fl) + '）');
    assert.match(fl[0], /之后应到 3，实得 6/);
    assert.match(fl[0], /写 src\.endBci 声明段尾/);
    // (4) 反证：endBci 写成表里没有的 bci / 写成倒挂的区间，也都必须报
    frames[2].src.endBci = 999;
    assert.match(globalThis.JVM.runVerify().filter((x) => /^V3 帧 2：/.test(x))[0], /不在 Hello::main 的实测指令表里/);
    frames[2].src.endBci = 0;                 // 0 在表里、但比本帧的 bci 2 还小 → 倒挂
    assert.match(globalThis.JVM.runVerify().filter((x) => /^V3 帧 2：/.test(x))[0], /区间倒挂/);
  } finally { globalThis.JVM.STEPS = steps; }
});

// 评审 A3 A-01 / A5 M09：size 抄 facts 的实测值（Thread 240B）、地址却按 24B/56B 小步长摆，
// 结果 285/352 帧里两个对象的字节区间互相咬住，而 V9 旧版只查对齐/范围/Σlayout —— 一条都抓不到。
test('V9：两对象字节区间互相咬住必须报；首尾相接不许误报', () => {
  const obj = (rel, cls, size) => ({ addr: H.base + rel, cls: cls, size: size, gen: 'young', byStep: 1,
    layout: [{ off: 0, sz: size, name: '全部', val: '—' }] });
  const heapWith = (objs) => ({ base: H.base, size: 0x100000, regionSize: 0x100000, used: 0x20000, upsert: objs });
  const f2 = (objs) => ({ ...A1, anchor: false, heap: heapWith(objs) });
  const steps = globalThis.JVM.STEPS;
  const v9 = () => globalThis.JVM.runVerify().filter((x) => x.indexOf('V9 ') === 0);
  try {
    // (1) 相接：0x100+32 = 0x120，0x120+32 = 0x140 —— 合法，不许有 V9 抱怨
    assignNos(globalThis.JVM.STEPS = [{ ...A1 }, f2([obj(0x100, 'Foo', 32), obj(0x120, 'Bar', 32)]) ]);
    assert.deepEqual(v9(), [], '首尾相接的两个对象不该算重叠');
    // (2) 反证：240B 的对象摆在 24B 步长上，后面那个整块被吃掉
    assignNos(globalThis.JVM.STEPS = [{ ...A1 }, f2([obj(0x100, 'Foo', 240), obj(0x118, 'Bar', 24)]) ]);
    const fl = v9();
    assert.equal(fl.length, 1, '重叠必须且只报一条汇总（实得 ' + JSON.stringify(fl) + '）');
    assert.match(fl[0], /两两重叠：1 对地址、1 次、影响 1 帧/);
    assert.match(fl[0], /0x[0-9a-f]+\(Foo:240\).*⇄.*0x[0-9a-f]+\(Bar:24\)/);
    // (3) 同一对地址在后续帧里继续存在（合并态是累积的）：对数去重算 1，次数与影响帧按帧算
    assignNos(globalThis.JVM.STEPS = [{ ...A1 }, f2([obj(0x100, 'Foo', 240), obj(0x118, 'Bar', 24)]),
      f2([obj(0x100, 'Foo', 240), obj(0x118, 'Bar', 24)]) ]);
    assert.match(v9()[0], /1 对地址、2 次、影响 2 帧/);
  } finally { globalThis.JVM.STEPS = steps; }
});
