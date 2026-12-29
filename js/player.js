// 播放器：步号、播放/暂停/速度、URL hash、键盘、场景跳转（spec:impl §六）
//
// 唯一 URL 状态是 #step=N；场景与阶段从帧反推，不写进 hash（避免两处真相）。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var TICK_MS = 700;
  var SPEEDS = [0.5, 1, 2, 4];

  var P = JVM.player = { no: 0, playing: false, speed: 1, timer: null, last: null, els: null };

  function clamp(n) {
    var max = Math.max(0, JVM.STEPS.length - 1);
    return Math.min(max, Math.max(0, n | 0));
  }

  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  P.animate = function (state, prev) {
    return !motion.matches && P.speed < 4 && !!prev && prev.scene === state.scene && prev.no + 1 === state.no;
  };

  function render(no) {
    if (!JVM.STEPS.length) return;
    no = clamp(no);
    var prev = P.last;
    var state = JVM.buildState(JVM.STEPS, no);
    P.no = no;
    JVM.state = state;
    document.getElementById('app').classList.toggle('instant', !P.animate(state, prev));
    document.getElementById('step-link').value = location.href;

    JVM.ui.tabs.select(state, prev);
    if (JVM.ui.statusbar) JVM.ui.statusbar.render(state, prev);
    if (JVM.ui.code) JVM.ui.code.render(state, prev);
    ['phys', 'maps', 'jvm', 'term'].forEach(function (k) {
      if (JVM.ui[k] && JVM.ui[k].render) JVM.ui[k].render(state, prev);
    });
    JVM.ui.tabs.finish(state);
    P.last = state;
    paintControls(state);
  }

  function stop() {
    P.playing = false;
    if (P.timer) clearTimeout(P.timer);
    P.timer = null;
  }

  function tick() {
    if (!P.playing) return;
    if (atEnd()) { stop(); paintControls(); return; }
    var next = P.no + 1;
    P.goto(next, true);
    if (atEnd()) { stop(); paintControls(); return; }
    P.timer = setTimeout(tick, TICK_MS / P.speed);
  }

  function atEnd() {
    var next = JVM.STEPS[P.no + 1];
    return !next || next.scene !== JVM.STEPS[P.no].scene;
  }

  function play() {
    if (P.playing) return;
    if (JVM.ui.term.drawer) JVM.ui.term.toggle();
    if (atEnd()) P.gotoScene(JVM.STEPS[P.no].scene);
    P.playing = true;
    P.timer = setTimeout(tick, TICK_MS / P.speed);
    paintControls();
  }

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function paintControls(state) {
    if (!P.els) return;
    var e = P.els;
    var last = JVM.STEPS.length - 1;
    e.prev.disabled = P.no <= 0;
    e.next.disabled = P.no >= last;
    e.play.disabled = P.playing;
    e.play.textContent = atEnd() ? '↺ 重播场景' : '▶ 自动执行';
    e.pause.disabled = !P.playing;
    e.count.textContent = '步 ' + P.no + ' / ' + last;
    e.bar.style.width = (last > 0 ? (P.no / last) * 100 : 0) + '%';
    if (state) {
      var ph = JVM.phaseOf(state.phase);
      e.phase.textContent = '阶段 ' + ((JVM.phaseIndex(state.phase) + 1) || '-') + '/' + JVM.PHASES.length + ' ' + (ph ? ph.label : '');
      e.jump.value = String(P.no);
      e.scene.value = state.scene || '';
    }
    e.follow.textContent = '自动跟随 ' + (JVM.ui.tabs.follow ? '●' : '○') + (JVM.ui.tabs.hold > 0 ? '（' + JVM.ui.tabs.hold + '）' : '');
    e.follow.setAttribute('aria-pressed', String(JVM.ui.tabs.follow));
    e.follow.className = 'seg' + (JVM.ui.tabs.follow ? ' on' : '');
  }

  P.paintControls = paintControls;
  P.pause = function () { stop(); paintControls(); };

  function mountControls(host) {
    host.innerHTML = '';
    var bPrev = el('button', 'btn', '◀ 上一步');
    var bNext = el('button', 'btn pri', '下一步 ▶');
    var bPlay = el('button', 'btn pri', '▶▶ 自动执行');
    var bPause = el('button', 'btn warn', '⏸ 暂停执行');
    var bSpeed = el('button', 'seg', '速度 1×');
    var eScene = el('select', 'seg');
    var ePhase = el('span', 'seg', '阶段 -');
    var eCount = el('span', 'seg', '步 0 / 0');
    var eFollow = el('button', 'seg', '自动跟随 ●');
    var eJump = el('select', 'seg');
    eScene.setAttribute('aria-label', '场景');
    eJump.setAttribute('aria-label', '跳到步号');
    var bEv = el('button', 'btn', '取证 E');
    var bar = el('span');
    bar.id = 'prog';
    bar.appendChild(el('i'));

    [bPrev, bNext, bPlay, bPause, bEv, bSpeed, eFollow].forEach(function (x) { x.type = 'button'; });
    bPrev.addEventListener('click', function () { stop(); P.goto(P.no - 1); });
    bNext.addEventListener('click', function () { stop(); P.goto(P.no + 1); });
    bPlay.addEventListener('click', play);
    bPause.addEventListener('click', function () { stop(); paintControls(); });
    bEv.addEventListener('click', function () { if (JVM.ui.term && JVM.ui.term.toggle) JVM.ui.term.toggle(); });
    bSpeed.addEventListener('click', function () {
      var i = SPEEDS.indexOf(P.speed);
      P.speed = SPEEDS[(i + 1) % SPEEDS.length];
      if (P.speed === 4) {
        document.getElementById('app').classList.add('instant');
        JVM.ui.term.render(JVM.state, null);
      }
      bSpeed.textContent = '速度 ' + P.speed + '×';
      if (P.playing) { clearTimeout(P.timer); P.timer = setTimeout(tick, TICK_MS / P.speed); }
    });
    eFollow.addEventListener('click', function () {
      JVM.ui.tabs.setFollow(!JVM.ui.tabs.follow);
      paintControls();
    });
    JVM.SCENES.forEach(function (s) {
      var o = document.createElement('option');
      o.value = s.key; o.textContent = s.label;
      eScene.appendChild(o);
    });
    eScene.addEventListener('change', function () { stop(); P.gotoScene(eScene.value); });
    for (var i = 0; i < JVM.STEPS.length; i++) {
      var o2 = document.createElement('option');
      o2.value = String(i);
      o2.textContent = '#' + i + ' ' + (JVM.STEPS[i].phase || '');
      eJump.appendChild(o2);
    }
    eJump.addEventListener('change', function () { stop(); P.goto(parseInt(eJump.value, 10)); });

    [bPrev, bNext, bPlay, bPause, bSpeed, bEv, eScene, ePhase, eCount, eJump, bar, eFollow].forEach(function (x) { host.appendChild(x); });
    P.els = { prev: bPrev, next: bNext, play: bPlay, pause: bPause, speed: bSpeed, ev: bEv, scene: eScene,
              phase: ePhase, count: eCount, bar: bar.firstChild, jump: eJump, follow: eFollow };
  }

  function hashNo() {
    var m = /[#&]step=(-?\d+)/.exec(location.hash || '');
    return m ? parseInt(m[1], 10) : 0;
  }

  var suppressHash = false;
  P.goto = function (no, fromPlay) {
    no = clamp(no);
    if (!fromPlay) stop();
    if (location.hash !== '#step=' + no) {
      suppressHash = true;
      location.hash = 'step=' + no;
      setTimeout(function () { suppressHash = false; }, 0);
    }
    render(no);
  };

  P.gotoScene = function (key) {
    var r = JVM.sceneRange(key);
    if (!r) return;
    stop();
    P.goto(r.from);
  };

  // 阶段锚点相对跳转：`[`/`]` 在本场景内走上一/下一阶段首帧。
  P.gotoPhaseStep = function (dir) {
    var cur = JVM.STEPS[P.no];
    if (!cur) return;
    var order = [];
    for (var i = 0; i < JVM.STEPS.length; i++) if (JVM.STEPS[i].anchor) order.push(i);
    var at = -1;
    for (var j = 0; j < order.length; j++) if (order[j] <= P.no) at = j;
    var t = order[at + (dir > 0 ? 1 : -1)];
    if (t === undefined) return;
    if (dir < 0 && JVM.STEPS[t].scene !== cur.scene) return;
    if (dir > 0 && JVM.STEPS[t].scene !== cur.scene) t = JVM.sceneRange(cur.scene).from;
    stop();
    P.goto(t);
  };

  P.boot = function () {
    JVM.assignNos();
    var link = document.getElementById('step-link');
    document.getElementById('copy-link').addEventListener('click', async function () {
      link.select();
      try {
        await navigator.clipboard.writeText(link.value);
        this.textContent = '已复制';
      } catch (_) { this.textContent = '已选中，请手动复制'; }
    });
    JVM.ui.code.mount({ code: document.getElementById('code'), note: document.getElementById('note') });
    JVM.ui.tabs.mount({ viewTabs: document.getElementById('view-tabs'), view: document.getElementById('view'),
                        sceneTabs: document.getElementById('scene-tabs'), codeTabs: document.getElementById('phase-tabs'),
                        legend: document.getElementById('legend') });
    if (JVM.ui.statusbar) JVM.ui.statusbar.mount({ statusbar: document.getElementById('statusbar') });
    mountControls(document.getElementById('controls'));

    document.addEventListener('keydown', function (ev) {
      if (ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return;
      var k = ev.key;
      if ((k === ' ' || k === 'Enter') && ev.target.closest('button, summary, a')) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (k === 'ArrowRight') { stop(); P.goto(P.no + 1); }
      else if (k === 'ArrowLeft') { stop(); P.goto(P.no - 1); }
      else if (k === ' ') { ev.preventDefault(); P.playing ? (stop(), paintControls()) : play(); }
      else if (k === 'Home') { stop(); P.goto(0); }
      else if (k === 'End') { stop(); P.goto(JVM.STEPS.length - 1); }
      else if (k === '[') P.gotoPhaseStep(-1);
      else if (k === ']') P.gotoPhaseStep(1);
      else if (k === 'e' || k === 'E') { if (JVM.ui.term.toggle) JVM.ui.term.toggle(); }
      else if (/^[1-4]$/.test(k)) { var sc = JVM.SCENES[parseInt(k, 10) - 1]; if (sc) P.gotoScene(sc.key); }
      else return;
      ev.preventDefault();
    });

    motion.addEventListener('change', function () {
      if (motion.matches) {
        document.getElementById('app').classList.add('instant');
        JVM.ui.term.render(JVM.state, null);
      }
    });
    window.addEventListener('hashchange', function () {
      if (suppressHash) return;
      var n = hashNo();
      if (n !== P.no) { stop(); render(n); }
      if (clamp(n) !== n) P.goto(clamp(n));
    });

    if (!JVM.STEPS.length) {
      document.getElementById('view').innerHTML = '<div class="todo">帧表未加载：检查 js/steps/*.js 是否被 index.html 引用</div>';
      return;
    }
    P.goto(hashNo());
    console.log('JVM ready: ' + JVM.STEPS.length + ' 帧, 阶段 ' + JVM.PHASES.length + ' 个, 场景 ' + JVM.SCENES.length + ' 个');
  };

  window.addEventListener('load', function () { if (!P.els) P.boot(); });
})();
