// 两级 Tab（场景条 + 阶段条）+ 右栏视图 Tab + 自动跟随（spec:ui §4.1、§5.5）
//
// 面板模块各自导出 { mount(el), render(state, prev), legend?(state) }；这里只管"给谁看"。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var HOLD_FRAMES = 8;
  var VIEWS = [
    { id: 'phys', label: '物理内存' },
    { id: 'maps', label: '进程地址空间' },
    { id: 'jvm', label: '运行时数据区' },
    { id: 'term', label: '控制台' }
  ];

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  JVM.VIEWS = VIEWS;
  JVM.ui = JVM.ui || {};
  JVM.ui.tabs = {
    current: null, follow: true, hold: 0, unread: {}, views: {}, els: null, activePhase: null, activeScene: null,

    mount: function (els) {
      this.els = els;
      var self = this;
      VIEWS.forEach(function (v) {
        var box = el('div', 'panel');
        box.id = 'view-' + v.id;
        box.style.display = 'none';
        els.view.appendChild(box);
        self.views[v.id] = box;
        var mod = JVM.ui[v.id];
        if (mod && mod.mount) mod.mount(box);
        else box.innerHTML = '<div class="todo">面板 ' + v.label + ' 尚未实现（见实现计划 T5–T7）</div>';

        var t = el('button', 'tab', v.label);
        t.type = 'button';
        t.setAttribute('aria-controls', box.id);
        t.setAttribute('data-view', v.id);
        t.addEventListener('click', function () {
          if (JVM.ui.term.drawer) JVM.ui.term.toggle();
          self.hold = self.follow ? HOLD_FRAMES : 0;
          self.show(v.id);
        });
        els.viewTabs.appendChild(t);
      });

      (JVM.SCENES || []).forEach(function (sc) {
        var t = el('button', 'tab scene', sc.label);
        t.setAttribute('data-scene', sc.key);
        t.addEventListener('click', function () { JVM.player.gotoScene(sc.key); });
        els.sceneTabs.appendChild(t);
      });

      document.getElementById('columns').appendChild(JVM.ui.code.switchEl);
      if (window.ResizeObserver) {
        this.observer = new ResizeObserver(function () { self.centerPhase(); });
        this.observer.observe(els.codeTabs);
      }
      this.paintTabs();
    },

    centerPhase: function () {
      var host = this.els.codeTabs, active = host.querySelector('.on');
      if (!active) return;
      var b = host.getBoundingClientRect(), a = active.getBoundingClientRect();
      if (a.left < b.left || a.right > b.right)
        host.scrollLeft += a.left - b.left - (host.clientWidth - a.width) / 2;
    },

    display: function (id) {
      this.current = id;
      delete this.unread[id];
      for (var k in this.views) this.views[k].style.display = k === id ? '' : 'none';
    },

    show: function (id) {
      this.display(id);
      this.paintTabs();
      if (JVM.state) {
        if (id === 'maps') JVM.ui.maps.redraw();
        this.finish(JVM.state);
        JVM.player.paintControls();
      }
    },

    finish: function (state) {
      var mod = JVM.ui[this.current];
      this.els.legend.innerHTML = mod && mod.legend ? mod.legend(state) : '';
    },

    paintTabs: function () {
      var self = this;
      if (!this.els) return;
      [].forEach.call(this.els.viewTabs.children, function (t) {
        var id = t.getAttribute('data-view');
        t.setAttribute('aria-pressed', String(id === self.current));
        t.className = 'tab' + (id === self.current ? ' on' : '') + (self.unread[id] ? ' unread' : '');
      });
      [].forEach.call(this.els.sceneTabs.children, function (t) {
        t.setAttribute('aria-pressed', String(t.dataset.scene === self.activeScene));
        t.className = 'tab scene' + (t.getAttribute('data-scene') === self.activeScene ? ' on' : '');
      });
      var host = this.els.codeTabs;
      if (host.dataset.phase === self.activePhase) return;
      host.dataset.phase = self.activePhase || '';
      while (host.firstChild) host.removeChild(host.firstChild);
      var phases = JVM.scenePhases(self.activeScene);
      phases.forEach(function (p) {
        var r = JVM.phaseRange(p.key) || { from: -1, to: -1 };
        var t = el('button', 'tab' + (p.key === self.activePhase ? ' on' : ''),
          p.label + ' <em>' + (r.to - r.from + 1) + '/' + p.target + '</em>');
        t.addEventListener('click', function () {
          var a = JVM.anchorOf(p.key);
          if (a) JVM.player.goto(a.no);
        });
        t.type = 'button';
        t.setAttribute('aria-pressed', String(p.key === self.activePhase));
        host.appendChild(t);
      });
      this.centerPhase();
    },

    // 帧没写 focus 时的兜底（spec:ui §5.5）；s3-inter 锁在 jvm，跟随不抢。
    fallback: function (state) {
      var c = state.changed;
      if (state.phase === 's3-inter') return 'jvm';
      if (c.term) return 'term';
      if (c.maps.length || c.mapsDropped.length) return 'maps';
      if (c.objs.length || c.threads.length || c.mt.length) return 'jvm';
      if (c.phys.length) return 'phys';
      return null;
    },

    select: function (state, prev) {
      var target = state.focus || this.fallback(state) || this.current || 'jvm';
      var dirty = this.activePhase !== state.phase || this.activeScene !== state.scene;
      this.activePhase = state.phase;
      this.activeScene = state.scene;
      if (!this.current || (this.follow && !this.hold && !JVM.ui.term.drawer)) {
        if (target !== this.current) { this.display(target); dirty = true; }
      } else {
        if (this.hold && !JVM.ui.term.drawer && prev && state.no !== prev.no) this.hold--;
        if (target !== this.current && !this.unread[target]) {
          this.unread[target] = true;
          dirty = true;
        }
      }
      if (dirty) this.paintTabs();
    },

    setFollow: function (on) {
      this.follow = on;
      this.hold = 0;
      if (!on) this.unread = {};
      this.paintTabs();
    },

    holdLeft: function () { return this.hold; }
  };
})();
