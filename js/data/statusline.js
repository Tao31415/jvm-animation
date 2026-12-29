// 顶栏两套 chip 集合与取名规则（spec:ui §3.2）。
// 口径只由本帧有没有 JNI 实据决定：合并态 pc 上带 env/jclass/args/handleTable，或当前线程
// jniState ∈ {native, native_trans} → native 口径；其余（含启动期的 kind:'cpp'）一律 java 口径。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  function curThread(s) {
    var tid = s.currentThread;
    for (var i = 0; i < s.threads.length; i++) if (s.threads[i].tid === tid) return s.threads[i];
    return null;
  }
  function topFrame(s) {
    var t = curThread(s);
    if (!t || !t.frames || !t.frames.length) return null;
    return t.frames[t.frames.length - 1];
  }
  function curClass(s) {
    var cls = s.mt && s.mt.currentClass;
    if (!cls) return null;
    for (var i = 0; i < s.mt.classes.length; i++) if (s.mt.classes[i].name === cls) return s.mt.classes[i];
    return null;
  }
  function mb(kb) {
    if (kb === undefined || kb === null) return '—';
    return kb >= 1048576 ? (kb / 1048576).toFixed(2) + 'G' : (kb >= 1024 ? (kb / 1024).toFixed(1) + 'M' : kb + 'K');
  }
  function hex(n) { return n === undefined || n === null ? '—' : '0x' + n.toString(16); }

  // 口径只由"本帧有没有 JNI 边界的实据"决定，不由 src.kind / pc.kind 决定。
  // 按 kind 判会把启动期与 VM 内部的 C++ 帧（kind:'cpp'、pc.kind:'native'）一起划进 JNI 档：
  // 140/352 帧于是显示 JNIEnv=— / jclass=— / 局部引用表=▒0，还对 launcher 线程谎报 _thread_in_native。
  JVM.statusMode = function (s) {
    var p = s.pc || {}, t = curThread(s), jniState = t && t.jniState;
    if (p.env || p.jclass || p.args || p.handleTable || jniState === 'native' || jniState === 'native_trans') return 'native';
    return 'java';
  };

  JVM.CHIPS = {
    java: [
      { name: '线程', cls: 'acc',
        of: function (s) { return s.currentThread || '—'; },
        tip: function (s) { var t = curThread(s); return t ? t.kind + ' · ' + t.state + ' · 栈 ' + (t.stackKb || 0) + 'K @' + hex(t.stackBase) : '还没有 JavaThread'; },
        chg: function (s) { return s.changed.threadSwitch === true; } },
      { name: 'PC', cls: 'pri',
        of: function (s) { var p = s.pc;
          if (!p || !p.klass) return '—（HotSpot 还没起来）';
          // 类加载期 pc 指向 parse 动作本身，没有 method/bci；此时报符号而不是 "::null @ bci null"。
          if (p.method == null || p.bci == null) return p.klass + ' · ' + (p.sym || p.note || '类加载中');
          return p.klass + '::' + p.method + ' @ bci ' + p.bci; },
        tip: function (s) { var p = s.pc; return p ? 'kind=' + p.kind + ' thread=' + (p.thread || '-') : ''; },
        chg: function (s) { return s.changed.pc === true; } },
      { name: '操作数栈',
        of: function (s) { var f = topFrame(s); return f ? '▒' + (f.operands ? f.operands.length : 0) : '▒0'; },
        tip: function (s) { var f = topFrame(s); if (!f) return '无栈帧'; return operText(f); },
        chg: function (s) { return s.changed.operands === true; } },
      { name: '局部表',
        of: function (s) { var f = topFrame(s); return f ? '▒' + (f.locals ? f.locals.length : 0) : '▒0'; },
        tip: function (s) { var f = topFrame(s); if (!f) return '无栈帧'; return localText(f); },
        chg: function (s) { return s.changed.locals === true; } },
      { name: '栈深',
        of: function (s) { var t = curThread(s); return (t && t.frames ? t.frames.length : 0) + ' 帧'; },
        tip: function (s) { var t = curThread(s); return t && t.frames ? framePath(t) : ''; },
        chg: function (s) { return s.changed.frames === true; } },
      { name: 'CP',
        of: function (s) { var f = topFrame(s); return f && f.cpRef ? cpText(s, f.cpRef) : '—'; },
        tip: function (s) { var f = topFrame(s); return f && f.cpRef ? cpTip(s, f.cpRef) : ''; },
        chg: function (s) { return s.changed.cp === true; } },
      { name: '已加载类',
        of: function (s) { return s.mt ? String(s.mt.loadedCount) : '—'; },
        chg: function (s) { return s.changed.loadedCount === true; } },
      { name: 'Metaspace',
        of: function (s) { if (!s.mt) return '—';
          var fac = (JVM.FACTS && JVM.FACTS.nmt && JVM.FACTS.nmt.Class) || {};
          return mb(s.mt.metaspaceUsedKb) + ' / ' + mb(s.mt.metaspaceCommittedKb || fac.metadataCommittedKb || fac.committedKb); },
        tip: function (s) { return 'used / committed；Class Space used ' + (s.mt ? mb(s.mt.classSpaceUsedKb) : '-'); } },
      { name: '堆', cls: function (s) { return s.changed.gc ? 'gc' : ''; },
        of: function (s) { var h = s.heap; return h && h.size ? mb(Math.round(h.used / 1024)) + ' / ' + mb(Math.round(h.size / 1024)) : '未建'; },
        tip: function (s) { var h = s.heap; return h ? 'base ' + hex(h.base) + ' · region ' + h.regionSize + 'B · TLAB top ' + hex(h.tlab && h.tlab.top) : ''; } },
      { name: '本地方法栈', cls: function (s) { var t = curThread(s); return t && t.nativeFrames && t.nativeFrames.length ? 'stk' : ''; },
        of: function (s) { var t = curThread(s); return String(t && t.nativeFrames ? t.nativeFrames.length : 0); },
        tip: function (s) { var t = curThread(s); return t && t.nativeFrames && t.nativeFrames.length ? nativeText(t) : 'Java 侧还没跨过 JNI 边界'; } },
      { name: 'GC', of: function (s) { return String(s.heap && s.heap.gcCount ? s.heap.gcCount : 0); } }
    ],
    native: [
      { name: '线程', cls: 'acc', of: function (s) { return s.currentThread || '—'; },
        chg: function (s) { return s.changed.threadSwitch === true; } },
      { name: '状态',
        of: function (s) { var t = curThread(s); return t ? '_thread_in_' + (t.jniState || 'native') : '—'; },
        tip: function (s) { var t = curThread(s); return t ? 'JavaThread 状态机：' + t.state : ''; } },
      { name: 'native PC', cls: 'pri',
        of: function (s) { var t = curThread(s); var nf = t && t.nativeFrames && t.nativeFrames.length ? t.nativeFrames[t.nativeFrames.length - 1] : null;
          return nf ? nf.sym + '@' + nf.lib + '+0x' + (nf.off || 0).toString(16) : (s.pc && s.pc.sym ? s.pc.sym : '—'); },
        chg: function (s) { return s.changed.pc === true; } },
      { name: 'JNIEnv',
        of: function (s) { return s.pc && s.pc.env ? hex(s.pc.env) : '—'; },
        tip: function (s) { return 'env 是指针的指针：*(env) = functions 表'; } },
      { name: 'jclass', of: function (s) { return s.pc && s.pc.jclass ? s.pc.jclass : '—'; } },
      { name: '参数', cls: 'reg',
        of: function (s) { return s.pc && s.pc.args ? s.pc.args : '—'; },
        tip: function (s) { return 'SysV AMD64：rdi=env rsi=jclass rdx/rcx/r8/r9=整数参数'; } },
      { name: '返回值', cls: 'reg', of: function (s) { return s.pc && s.pc.ret ? s.pc.ret : '—'; } },
      { name: '局部引用表', of: function (s) { return '▒' + (s.pc && s.pc.handleTable ? s.pc.handleTable.length : 0); },
        tip: function (s) { return s.pc && s.pc.handleTable ? s.pc.handleTable.join('  ') : 'HandleMark 未进入'; } },
      { name: 'VM 栈', cls: function (s) { return s.pc && s.pc.frozen ? 'frz' : ''; },
        of: function (s) { var t = curThread(s); return (t && t.frames ? t.frames.length : 0) + (s.pc && s.pc.frozen ? '（冻结）' : ''); },
        tip: function (s) { var t = curThread(s); return t && t.frames ? framePath(t) : ''; } },
      { name: '堆', of: function (s) { var h = s.heap; return h && h.size ? mb(Math.round(h.used / 1024)) + ' / ' + mb(Math.round(h.size / 1024)) : '未建'; } }
    ]
  };

  JVM.FIXED_CHIPS = [
    { name: '层级', cls: 'acc',
      of: function (s) { return s.layer === 'hotspot' ? 'HotSpot 实现层' : s.layer === 'os' ? 'OS 视角' : 'JVMS 概念层'; },
      tip: function (s) { return s.layer === 'jvms' ? '本帧讲的是 JVMS §2.5 的概念分区' : '本帧讲的是 HotSpot/OS 的实现细节，见出处'; } },
    { name: '依据',
      cls: function (s) { return s.tag === 'verified' ? '' : s.tag === 'demo' ? 'demo' : 'inf'; },
      of: function (s) { return s.tag === 'verified' ? '实测' : s.tag === 'demo' ? '⚠ 演示时序' : '⚠ 推演值'; },
      tip: function (s) { return s.cite || ''; } },
    { name: '视角', cls: 'view',
      of: function (s) { return s.mode ? '● 第 ' + s.no + ' 步 · ' + s.mode : '● 本帧内存 = 第 ' + s.no + ' 步执行之前'; },
      tip: function () { return '选型 9：高亮的是即将执行的指令，各面板显示它执行之前的布局'; } }
  ];

  function operText(f) {
    var o = f.operands || [], out = [], i;
    if (!o.length) return '操作数栈空（这就是"执行之前"）';
    for (i = o.length - 1; i >= 0; i--) out.push('▸' + (o[i].val || '?') + (o[i].sig ? ' : ' + o[i].sig : ''));
    return out.join('  ');
  }
  function localText(f) {
    var l = f.locals || [], out = [], i;
    if (!l.length) return '局部表空';
    for (i = 0; i < l.length; i++) out.push(l[i].slot + ':' + l[i].name + '=' + (l[i].val || '—'));
    return out.join('  ');
  }
  function framePath(t) {
    var f = t.frames || [], out = [], i;
    for (i = 0; i < f.length; i++) out.push(f[i].klass + '.' + f[i].method);
    return out.length ? out.join(' → ') : '栈空';
  }
  function nativeText(t) {
    var n = t.nativeFrames || [], out = [], i;
    for (i = n.length - 1; i >= 0; i--) out.push(n[i].sym + '@' + n[i].lib);
    return out.join(' → ');
  }
  function cpText(s, ref) {
    var e = findCp(s, ref);
    if (!e) return String(ref);
    return String(ref) + ' ' + e.kind + ' ' + short(e.text);
  }
  function cpTip(s, ref) {
    var e = findCp(s, ref);
    if (!e) return '常量池里查不到 ' + ref;
    return ref + '  ' + e.kind + '  ' + e.text + (e.state ? '  [' + e.state + ']' : '');
  }
  function findCp(s, ref) {
    var cls = curClass(s);
    if (!cls || !cls.cp) return null;
    var idx = String(ref).replace(/^#/, '');
    for (var i = 0; i < cls.cp.length; i++) if (String(cls.cp[i].idx) === idx) return cls.cp[i];
    return null;
  }
  function short(t) { return !t ? '' : t.length > 26 ? t.slice(0, 26) + '…' : t; }

  JVM.statusHelpers = { curThread: curThread, topFrame: topFrame, curClass: curClass, mb: mb, hex: hex };
})();
