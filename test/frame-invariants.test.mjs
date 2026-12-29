import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFrames } from '../tools/load-frames.mjs';

const { JVM } = loadFrames();
const frames = JVM.STEPS;
const at = no => JVM.buildState(frames, no);

test('352 个分享步号从阶段锚点重建与顺序播放一致', () => {
  assert.equal(frames.length, 352);
  assert.equal(JVM.SCENES.length, 4);
  assert.equal(frames.filter(f => f.anchor).length, 18);
  let state;
  for (const f of frames) {
    state = f.anchor ? JVM.snapshot(f) : JVM.apply(state, f);
    assert.deepEqual(at(f.no), state, 'step ' + f.no);
  }
});

test('每帧证据整体替换，空帧清空命令与输出', () => {
  const state = JVM.snapshot({ evidence: { cmd: 'first', out: ['a'] } });
  JVM.apply(state, { evidence: { out: ['b'] } });
  assert.deepEqual(state.evidence, { out: ['b'] });
  for (const f of frames) assert.deepEqual(at(f.no).evidence, f.evidence || null, 'step ' + f.no);
});

test('Hello 在 enter 前无锁、exit 前有锁，返回后释放', () => {
  const held = s => s.threads.some(t => t.frames?.some(f => f.monitored));
  assert.deepEqual([101,102,103,104].map(n => held(at(n))), [false,true,true,false]);
});
test('同一 G1 区域不能同时属于两代', () => {
  const conflicts = [];
  for (const { no } of frames) {
    const h = at(no).heap;
    if (!h.regionSize) continue;
    const gens = new Map();
    for (const o of h.objs) {
      const region = Math.floor((o.addr - h.base) / h.regionSize);
      if (gens.has(region) && gens.get(region) !== o.gen) { conflicts.push(no); break; }
      gens.set(region, o.gen);
    }
  }
  assert.equal(conflicts.length, 0);
});
test('安全点根扫描不改变 GC 计数和已用堆', () => {
  const prev = at(278), scan = at(279);
  assert.equal(scan.changed.gc, false);
  assert.equal(scan.heap.used, prev.heap.used);
  assert.equal(scan.heap.gcCount, prev.heap.gcCount);
});
test('JNI 绑定预览不解析实际调用点', () => {
  for (const n of [310,312,315,331]) {
    const cp = at(n).mt.classes.find(c => c.name === 'JniDemo').cp;
    assert.equal(cp.find(c => c.idx === 7).state, n <= 315 ? 'unresolved' : 'resolved', 'step ' + n);
  }
});

test('实测帧能在本帧命令或 javap 行中定位，取证不跨步', () => {
  for (const f of frames.filter(f => f.tag === 'verified' && !f.evidence?.cmd)) {
    assert.equal(f.src.kind, 'byte', 'step ' + f.no);
    const { method } = JVM.findMethod(JVM.findClass(f.src.cls), f.src.method);
    assert.ok(method.instrs.find(i => i.bci === f.src.bci)?.text, 'step ' + f.no);
  }
  for (const n of [60,141,347]) assert.equal(at(n).evidence, null);
});

const main = n => at(n).threads.find(t => t.tid === 'main');
const held = (n, tid) => !!at(n).threads.find(t => t.tid === tid).frames.at(-1)?.monitored;

test('Hello 调用峰值三层，锁与输出在对应的步号生效', () => {
  assert.equal(Math.max(...frames.slice(86,108).map(f => main(f.no).frames.length)), 3);
  assert.equal(at(101).term.lines[0], '');
  assert.equal(at(102).term.lines[0], 'Hello, world');
  assert.equal(main(102).frames.at(-1).locals[2].val, main(101).frames.at(-1).operands[0].val.replace('this = ', ''));
  assert.equal(at(109).term.exit, 0);
});

test('两次 area 调用共享 #19 和具名槽，按实际接收者分派', () => {
  for (const [n, cls] of [[177,'Circle'],[188,'Square']]) {
    const { pc, mt } = at(n);
    assert.deepEqual([pc.klass,pc.method,pc.bci,pc.cpRef,pc.vtableSlot], ['Shapes','print',8,'#19','area']);
    assert.ok(pc.target.startsWith('Shapes$' + cls + '.area()D'));
    const vt = mt.classes.find(c => c.name === 'Shapes$' + cls).vtable;
    assert.ok(vt.find(v => v.slot === 'area').target.startsWith('Shapes$' + cls + '.area'));
    assert.ok(!vt.some(v => /^(wait|notify|notifyAll|getClass)\(/.test(v.m)));
  }
});

test('wait 和安全点分别保留调用方 BCI 和 Java 线程状态', () => {
  assert.deepEqual([242,243,250,251].map(n => held(n,'w1')), [false,true,true,false]);
  assert.equal(main(272).state, 'WAITING');
  assert.equal(main(272).pc.bci, null);
  assert.equal(main(272).frames.at(-2).bci, 72);
  assert.equal(at(272).threads.find(t => t.tid === 'w2').pc.bci, 23);
  for (const n of [275,276,277,278,279]) {
    assert.equal(main(n).frames.at(-1).bci, 53);
    assert.equal(at(n).term.lines[0], '6');
    assert.equal(main(n).state, 'RUNNABLE');
  }
  assert.ok(main(278).atSafepoint);
  assert.equal(main(279).atSafepoint, false);
});

test('两次 JNI 调用分别解析和绑定，返回前先检查 native_trans', () => {
  for (let n = 298; n <= 351; n++) {
    const c = at(n).mt.classes.find(c => c.name === 'JniDemo');
    for (const [idx,name,start] of [[7,'nativeAdd',316],[21,'nativeUpper',332]]) {
      assert.equal(c.cp.find(x => x.idx === idx).state, n < start ? 'unresolved' : 'resolved', 'cp ' + n);
      assert.equal(!!c.methods.find(m => m.name === name).entryPoint, n >= start, name + ' ' + n);
    }
    if (n >= 316 && n < 327) assert.equal(main(n).frames.at(-1).bci, 4);
    if (n >= 332 && n < 346) assert.equal(main(n).frames.at(-1).bci, 13);
  }
  assert.equal(main(344).jniState, 'native_trans');
  assert.ok(at(344).pc.handleTable.length);
  assert.equal(main(345).jniState, 'Java');
  assert.deepEqual(at(345).pc.handleTable, []);
  assert.equal(main(351).nativeFrames.length, 0);
  assert.equal(at(351).term.lines[0], 'HELLO FROM JNI / 42');
  assert.equal(at(351).term.exit, 0);
});

function verifyMutation(n, patch) {
  const original = frames[n];
  const saved = { log: console.log, error: console.error, warn: console.warn };
  try {
    frames[n] = structuredClone(original);
    patch(frames[n]);
    console.log = console.error = console.warn = () => {};
    return JVM.runVerify();
  } finally {
    Object.assign(console, saved);
    frames[n] = original;
  }
}

test('反例能拦住非法 BCI、持锁时机颠倒和跨区域混放，恰在区域末尾结束合法', () => {
  assert.ok(verifyMutation(101, f => { f.src.bci = 999; }).some(s => /^V2 帧 101/.test(s)));
  assert.ok(verifyMutation(103, f => { f.threads.upsert[0].frames.at(-1).monitored = false; })
    .some(s => /V4 .*持锁/.test(s)));
  const move = delta => verifyMutation(198, f => {
    const h = f.heap;
    const lock = h.upsert.find(o => o.cls === 'java/lang/Object');
    lock.addr = h.base + h.regionSize - lock.size + delta;
    lock.gen = 'young';
  }).filter(s => /V9 .*G1 区域/.test(s));
  assert.deepEqual(move(0), []);
  assert.ok(move(8).length);
});

test('局部变量与操作数中标明堆偏移的引用能定位到同帧对象', () => {
  for (const { no } of frames) {
    const { heap, threads } = at(no);
    for (const t of threads) for (const f of t.frames || []) {
      for (const v of [...f.locals, ...f.operands]) {
        const off = /@0x([a-f0-9]+)\b/i.exec(v.val);
        if (off) assert.ok(heap.objs.some(o => o.addr === heap.base + parseInt(off[1],16)), no + ' ' + v.val);
      }
    }
  }
});

test('字节码的源码位置、执行线程栈顶和 PC 对齐', () => {
  for (const { no, src } of frames.filter(f => f.src.kind === 'byte')) {
    const state = at(no);
    const top = state.threads.find(t => t.tid === state.currentThread).frames.at(-1);
    const { method } = JVM.findMethod(JVM.findClass(src.cls), src.method);
    assert.equal(top.bci, src.bci, 'stack ' + no);
    assert.equal(state.pc.bci, src.bci, 'PC ' + no);
    assert.ok(method.bciToLine[src.bci] !== undefined);
    if (src.line != null) assert.equal(src.line, method.bciToLine[src.bci]);
  }
});
