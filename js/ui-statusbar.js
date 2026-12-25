// 顶栏执行状态条（spec:ui §3.2）：两套 chip 集合的取名与切换在 data/statusline.js，这里只管画。
// mount() 建骨架（.chips + .layer-note），render() 只往这两个叶子里写。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  function esc(t) {
    return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var DOT = { java: 'st', vm: 'co', gc: 'me', native: 'mm', launcher: 'mm' };
  // 分隔：执行态 → 内存账 → 固定 chip（spec §3.2 表格里也是这三组）
  var GROUP_BEFORE = { '已加载类': 1, '层级': 2 };

  function curThreadKind(s) {
    var t = JVM.statusHelpers.curThread(s);
    return t && t.kind ? t.kind : '';
  }
  // 本帧是否发生 unresolved→resolved：只比 prev 与 state 的常量池状态，不推演。
  function resolvedNow(s, prev) {
    if (!prev || prev.no === s.no) return false;
    var f = JVM.statusHelpers.topFrame(s), pf = JVM.statusHelpers.topFrame(prev);
    if (!f || !f.cpRef) return false;
    var now = cpState(s, String(f.cpRef).replace(/^#/, ''));
    var was = prev ? cpStateIn(prev, s.mt.currentClass, String(f.cpRef).replace(/^#/, '')) : null;
    return now === 'resolved' && was === 'unresolved';
  }
  function cpState(s, idx) {
    var c = JVM.statusHelpers.curClass(s);
    return c ? cpStateIn(s, c.name, idx) : null;
  }
  function cpStateIn(s, clsName, idx) {
    var cs = (s.mt && s.mt.classes) || [], i, j;
    for (i = 0; i < cs.length; i++) {
      if (clsName && cs[i].name !== clsName) continue;
      var cp = cs[i].cp || [];
      for (j = 0; j < cp.length; j++) if (String(cp[j].idx) === idx) return cp[j].state || null;
    }
    return null;
  }

  function chip(item, state, extras) {
    var v = item.of(state);
    var cls = typeof item.cls === 'function' ? item.cls(state) : item.cls;
    var chg = item.chg ? !!item.chg(state) : false;
    var pre = '', post = '';
    if (item.name === '线程') pre = '<i class="dot ' + (DOT[curThreadKind(state)] || '') + '"></i>';
    if (item.name === 'CP' && extras.resolved) post = ' <b class=cyc>⟲</b>';
    if (item.name === '堆' && extras.gc) cls = (cls || '') + ' gc';
    var sep = GROUP_BEFORE[item.name] ? '<span class="csep csep' + GROUP_BEFORE[item.name] + '">┊</span>' : '';
    return sep + '<span class="chip' + (chg ? ' chg' : '') + (cls ? ' ' + cls : '') + '"' +
      (item.name === '层级' ? ' data-layer=1' : '') +
      (item.tip ? ' title="' + esc(item.tip(state)) + '"' : '') + '>' +
      '<b>' + item.name + '</b> ' + pre + esc(v) + post + '</span>';
  }

  JVM.ui = JVM.ui || {};
  JVM.ui.statusbar = {
    el: null, chipsEl: null, noteEl: null, mode: null, openLayer: false,

    mount: function (els) {
      this.el = els.statusbar || els;
      this.el.innerHTML = '<div class=chips></div><div class=layer-note></div>';
      this.chipsEl = this.el.querySelector('.chips');
      this.noteEl = this.el.querySelector('.layer-note');
      var self = this;
      this.el.addEventListener('click', function (ev) {
        var t = ev.target;
        while (t && t !== self.el && !t.getAttribute) t = t.parentNode;
        if (t && t !== self.el && t.getAttribute('data-layer')) {
          self.openLayer = !self.openLayer;
          self.render(JVM.state, null);
        }
      });
    },

    render: function (state, prev) {
      if (!this.chipsEl) return;
      var mode = JVM.statusMode(state);
      var list = JVM.CHIPS[mode] || JVM.CHIPS.java;
      var extras = { resolved: resolvedNow(state, prev), gc: !!state.changed.gc };
      var html = '', i;
      html += '<span class="chip mode ' + mode + '">' + (mode === 'native' ? '口径 native（SysV 寄存器）' : '口径 Java（PC/栈/局部表）') + '</span>';
      for (i = 0; i < list.length; i++) html += chip(list[i], state, extras);
      for (i = 0; i < JVM.FIXED_CHIPS.length; i++) html += chip(JVM.FIXED_CHIPS[i], state, extras);
      this.chipsEl.innerHTML = html;

      var note = '';
      if (mode === 'native') note += '<div class="mode-note">▾ 已跨过 JNI 边界：Java 侧的 PC/操作数栈不再变化，改由 native 帧记账</div>';
      if (this.openLayer) {
        note += '<div class=layer-body><b>' + (state.layer === 'jvms' ? 'JVMS 概念层' : state.layer === 'os' ? 'OS 视角' : 'HotSpot 实现层') + '</b> ' +
          '本帧的这条事实属于这一层：' + esc(state.layer === 'jvms'
            ? '运行时数据区按 JVMS §2.5 分「线程私有 / 线程共享」，与 HotSpot 的真实分配器无关'
            : state.layer === 'os' ? '这一帧画的是内核给进程的东西（mmap/mprotect/clone3/ELF 段），不是 JVM 规范里的格子'
              : '这一帧讲的是 HotSpot 自己的实现（C++ 侧的类与函数、NMT 分类、CodeCache 布局）') +
          ' · 出处 ' + (esc(state.cite) || '（帧未填 cite）') + '</div>';
      } else {
        note += '<div class=layer-hint>▸ 点「层级」chip 展开：本帧讲的是哪一层、依据在哪</div>';
      }
      this.noteEl.innerHTML = note;

      var switched = this.mode !== null && this.mode !== mode;
      this.el.className = 'statusbar mode-' + mode + (switched ? ' switching' : '');
      this.mode = mode;
    },

    legend: function (state) {
      return '口径 ' + (this.mode === 'native' ? 'native（寄存器组）' : 'Java（PC/栈/局部表）') +
        ' · 由本帧有没有 JNI 实据决定（pc.env/jclass/args/handleTable 之一，或 jniState 处于 native/native_trans；src.kind=' + ((state.src && state.src.kind) || '-') + ' 只是佐证，不是判据）' +
        ' · chip 闪 = 该项本帧被改写（不是"刚执行完"，本帧显示的都是执行之前）';
    }
  };
})();
