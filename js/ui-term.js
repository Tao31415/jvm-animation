// Tab4 控制台 + 取证抽屉（spec:ui §5.4）—— 沿用 boot-animation 的 ui-vga：12×80 网格复用 cell、只改变化字符。
// mount() 建骨架，render() 只往 .term-grid / .term-meta / .ev-body 这些叶子里写。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var ROWS = JVM.ROWS || 12;
  var COLS = JVM.COLS || 80;
  var CHAR_MS = 12;
  function esc(t) { return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  // stderr 通道：merge 只往 state.term 写字符，帧表哪天给 term.errs（行号数组）这里就转红。
  // 实测 libjnidemo 那次跑 stderr 是空串，所以本动画默认一条红字都没有 —— 这是实测结论，不是没画。
  function errRowsOf(state) {
    var e = state.term.errs;
    if (!e || !e.length) return {};
    var m = {}, i;
    for (i = 0; i < e.length; i++) m[e[i]] = true;
    return m;
  }
  // 退出码优先读帧（term.exit / term.exitCode），没有就只在末帧用实测那条，其余一律"未退出"。
  function exitOf(state) {
    if (state.term && state.term.exit !== undefined) return { code: state.term.exit, src: '帧给' };
    var f = JVM.STEPS && JVM.STEPS[state.no] && JVM.STEPS[state.no].term;
    if (f && f.exit !== undefined) return { code: f.exit, src: '帧给' };
    if (f && f.exitCode !== undefined) return { code: f.exitCode, src: '帧给' };
    var last = JVM.STEPS ? JVM.STEPS.length - 1 : 0;
    var run = (JVM.FACTS || {}).so || {};
    var lr = run.loadLibraryRun || {};
    if (state.no === last && lr.exitCode !== undefined) return { code: lr.exitCode, src: '实测 facts.so.loadLibraryRun' };
    var next = JVM.STEPS[state.no + 1];
    return { code: null, src: !next || next.scene !== state.scene ? '演示结束' : '运行中' };
  }

  function cellsOf(lines) {
    var out = [], r, c, t;
    for (r = 0; r < ROWS; r++) {
      t = lines[r] || '';
      for (c = 0; c < t.length && c < COLS; c++) out.push({ row: r, col: c, ch: t.charAt(c) });
    }
    return out;
  }
  function same(a, i, b) { return a[i].row === b[i].row && a[i].col === b[i].col && a[i].ch === b[i].ch; }

  JVM.ui = JVM.ui || {};
  JVM.ui.term = {
    box: null, cells: [], timer: null, shown: [], drawer: false, grid: null, meta: null, ev: null, foot: null,

    mount: function (box) {
      this.box = box;
      box.innerHTML = '';
      var head = document.createElement('div');
      head.className = 'term-head';
      head.innerHTML = '<b>stdout / stderr</b><span class=term-meta></span><button type=button class=tgl>取证 ▸ E</button>';
      box.appendChild(head);

      var wrap = document.createElement('div');
      wrap.className = 'term-wrap';
      var grid = document.createElement('div');
      grid.className = 'term-grid';
      this.cells = [];
      for (var i = 0; i < ROWS * COLS; i++) {
        var c = document.createElement('span');
        c.className = 'c';
        grid.appendChild(c);
        this.cells.push(c);
      }
      wrap.appendChild(grid);
      var ruler = document.createElement('div');
      ruler.className = 'term-ruler';
      ruler.innerHTML = rulerLines();
      wrap.appendChild(ruler);
      box.appendChild(wrap);

      this.foot = document.createElement('div');
      this.foot.className = 'term-foot';
      box.appendChild(this.foot);

      this.ev = document.createElement('div');
      this.ev.className = 'evidence';
      this.ev.innerHTML = '<b>取证 · 当前步骤的依据与适用范围</b><div class=ev-body></div>';
      box.appendChild(this.ev);

      this.grid = grid;
      this.meta = head.querySelector('.term-meta');
      this.shown = [];
      var self = this;
      head.querySelector('.tgl').addEventListener('click', function () { self.toggle(); });
      this.ev.querySelector('b').addEventListener('click', function () { self.toggle(); });
    },

    toggle: function () {
      var tabs = JVM.ui.tabs;
      this.drawer = !this.drawer;
      if (this.drawer) {
        this.returnView = tabs.current;
        JVM.player.pause();
        tabs.show('term');
      } else if (this.returnView) {
        tabs.show(this.returnView);
        this.returnView = null;
      }
      if (this.ev) this.ev.className = 'evidence' + (this.drawer ? ' open' : '');
      var t = this.box && this.box.querySelector('.term-head .tgl');
      if (t) t.textContent = this.drawer ? '取证 ▾ E（收起）' : '取证 ▸ E';
      if (JVM.state) this.renderEvidence(JVM.state);
      if (this.drawer) this.box.scrollTop = this.ev.offsetTop;
    },

    at: function (r, c) { return this.cells[r * COLS + c]; },

    paint: function (state, upTo) {
      var list = cellsOf(state.term.lines), i;
      for (i = 0; i < this.cells.length; i++) { this.cells[i].textContent = ''; this.cells[i].className = 'c'; }
      for (i = 0; i < (upTo === undefined ? list.length : upTo); i++) this.at(list[i].row, list[i].col).textContent = list[i].ch;
      this.shown = list.slice(0, upTo === undefined ? list.length : upTo);
      this.applyErr(state);
      this.cursor(upTo === undefined || upTo >= list.length ? state.term.cursor : list[upTo]);
    },

    applyErr: function (state) {
      var m = errRowsOf(state), r, c;
      for (r in m) for (c = 0; c < COLS; c++) this.at(r | 0, c).className = 'c err';
    },

    cursor: function (pos) {
      var r = Math.min(ROWS - 1, pos.row || 0), c = Math.min(COLS - 1, pos.col || 0), cell = this.at(r, c);
      if (this.cursorCell) this.cursorCell.classList.remove('cur');
      cell.classList.add('cur');
      this.cursorCell = cell;
    },

    render: function (state, prev) {
      if (!this.cells.length) return;
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      var target = cellsOf(state.term.lines), old = this.shown, animated = false;
      // 首次输出（old 为空）也要打字：spec §5.4 的"逐字出 Hello, world"就是这一步。
      if (JVM.player.animate(state, prev) && state.changed.term && target.length > old.length) {
        var isPrefix = true, i;
        for (i = 0; i < old.length; i++) if (!same(old, i, target)) { isPrefix = false; break; }
        if (isPrefix) {
          var self = this, k = old.length, isErr = errRowsOf(state);
          this.paint(state, k);
          animated = true;
          var step = function () {
            var cell = self.at(target[k].row, target[k].col);
            cell.textContent = target[k].ch;
            if (isErr[target[k].row] && cell.className.indexOf('err') < 0) cell.className = 'c err';
            self.shown = target.slice(0, k + 1);
            k++;
            if (k < target.length) { self.cursor(target[k]); self.timer = setTimeout(step, CHAR_MS); }
            else { self.cursor(state.term.cursor); self.timer = null; }
          };
          this.timer = setTimeout(step, CHAR_MS);
        }
      }
      if (!animated) this.paint(state);

      var lastLine = '', rows = 0, j;
      for (j = 0; j < state.term.lines.length; j++) if (state.term.lines[j]) { rows++; lastLine = state.term.lines[j]; }
      var ex = exitOf(state);
      this.meta.innerHTML = COLS + ' 列 × ' + ROWS + ' 行 · 光标 (' + state.term.cursor.row + ',' + state.term.cursor.col +
        ') · 已输出 ' + state.term.out + ' 字符 · 非空 ' + rows + ' 行 · 退出码 ' +
        (ex.code === null ? '<span class=noexit>—（' + esc(ex.src) + '）</span>' : '<b>已退出 · ' + esc(ex.code) + '</b>（' + esc(ex.src) + '）');
      this.foot.innerHTML = state.term.scrolled ? '<span class=scrolled>↑ 已滚动 ' + state.term.scrolled + ' 行</span>' : '' +
        '<span class=lastline>' + (lastLine ? esc(lastLine) : '（屏幕还空着：第一次 write(1, …) 之前）') + '</span>' +
        '<span class=chan> stdout/stderr 分道：' + stderrNote() + '</span>';
      this.renderEvidence(state);
    },

    renderEvidence: function (state) {
      if (!this.ev) return;
      var body = this.ev.querySelector('.ev-body');
      var e = state.evidence, h = '';
      var tagline = '<div class=ev-tag>本帧 tag=' + esc(state.tag === 'verified' ? 'verified（实测）' : state.tag === 'demo' ? 'demo（演示时序）' : 'inferred（推演）') +
        ' · 出处 ' + (esc(state.cite) || '（帧未填 cite）') + '</div>';
      // javap establishes the instruction, never the live stack or execution order.
      if (!e && state.tag === 'verified' && state.src.kind === 'byte') {
        var src = state.src, entry = JVM.findClass(src.cls);
        var method = entry && JVM.findMethod(entry, src.method).method;
        var ins = method && method.instrs.find(function (i) { return i.bci === src.bci; });
        if (ins) {
          h = '<div class=ev-cmd>' + esc('javap -c -p ' + src.cls.replace(/\//g, '.')) + '</div>' +
            evRows([src.method, ins.text]) + '<div class=ev-none>仅核对该方法的字节码与 BCI。运行时栈、地址和时序为推演。</div>';
          body.innerHTML = h + tagline;
          return;
        }
      }
      if (!e || !e.cmd) {
        h = '<div class=ev-none>' + (state.tag === 'verified'
          ? '本步未附独立命令，详见出处。'
          : '推演依据（不是实测输出）：' + (esc(state.cite) || '（帧未填 cite）')) + '</div>';
        if (e && e.summary) h += '<div class=ev-tag>' + esc(e.summary) + '</div>';
        if (e && e.out && e.out.length) h += evRows(e.out);
        body.innerHTML = h + tagline;
        return;
      }
      h = '<div class=ev-cmd>$ ' + esc(e.cmd) + '</div>';
      h += evRows(e.out || []);
      if (!e.out || !e.out.length) h += '<div class=ev-none>（该命令无输出行烘进帧里；上面这条命令就是依据）</div>';
      body.innerHTML = h + tagline;
    },

    legend: function (state) {
      var v = state.term, ex = exitOf(state);
      return COLS + ' 列 × ' + ROWS + ' 行 · 光标 (' + v.cursor.row + ',' + v.cursor.col + ') · 已输出 ' + v.out + ' 字符' +
        (v.scrolled ? ' · 已滚动 ' + v.scrolled + ' 行' : '') +
        ' · 退出码 ' + (ex.code === null ? '—（' + esc(ex.src) + '）' : esc(ex.code) + '（' + esc(ex.src) + '）') +
        ' · 终点判定：步 109 `Hello, world` / 197 两行 shape / 279 `6` / 351 `HELLO FROM JNI / 42`' +
        ' · 打字 ' + CHAR_MS + 'ms/字符（' + '4× 与 prefers-reduced-motion 一次贴完）';
    }
  };

  // 实测那次跑的 stderr 是空串 —— 没有红字是取证结论，不是面板漏画。帧若给了 errs 就转红。
  function stderrNote() {
    if (!JVM.state || JVM.state.scene !== 'jni') return '当前示例仅展示标准输出';
    var lr = ((JVM.FACTS || {}).so || {}).loadLibraryRun;
    if (!lr) return '帧未给通道标记';
    return lr.stderr === ''
      ? '<span class=ok>本次 JNI 示例无 stderr 输出</span>（实测）'
      : '实测 stderr ' + String(lr.stderr).length + ' 字节（帧未给通道标记，一律按 stdout 画）';
  }

  function evRows(out) {    var h = '<div class=ev-rows>', i;
    for (i = 0; i < out.length; i++) {
      h += '<div class=ev-row><span class=n>' + (i + 1) + '</span><span class=t>' + esc(out[i]) + '</span></div>';
    }
    return h + '</div>';
  }
  function rulerLines() {
    var h = '', i;
    for (i = 0; i < ROWS; i++) h += '<span>' + (i + 1) + '</span>';
    return h;
  }
})();
