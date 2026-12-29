// Tab2 进程地址空间（/proc/pid/maps）—— spec:ui §5.2、spec:impl §5.2/§5.3。
// 只显示相对 facts.proc.mapsBase 的偏移（对付 ASLR），断言与回查一律按偏移。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var MIN_LABEL_PX = 20;   // 有名段最小可见高
  var MIN_GAP_PX = 3;      // 空隙等比钳 3px
  var SPAN = 460;          // 全用户空间档的总高
  var FOCUS_BYTES = 16 * 1048576;  // 「只看本帧附近」= ±16MB

  function esc(t) { return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hex(n) { return n === undefined || n === null ? '—' : '0x' + Number(n).toString(16).toUpperCase(); }
  function hexOff(n) {
    var s = ('000000000000000' + Number(n || 0).toString(16).toUpperCase()).slice(-12);
    return '0x' + s.slice(0, 4) + '_' + s.slice(4, 8) + '_' + s.slice(8);
  }
  function sz(kb) {
    if (!kb && kb !== 0) return '—';
    return kb >= 1048576 ? (kb / 1048576).toFixed(2) + 'G' : kb >= 1024 ? (kb / 1024).toFixed(1) + 'M' : kb + 'K';
  }

  // 同一 name 的多段（.so 的 r-xp/r--p/rw-p）在实测表里是三行，按 name+perm 回查。
  function lookup(name, perm, off) {
    var F = JVM.FACTS;
    var list = F && F.proc && F.proc.maps;
    if (!list) return undefined;
    for (var i = 0; i < list.length; i++) {
      if (list[i].name !== name) continue;
      if (perm && list[i].perm && list[i].perm.indexOf(perm[0]) < 0) continue;
      if (off === undefined || Math.abs((list[i].off !== undefined ? list[i].off : list[i].start) - off) <= 0x200000) return list[i];
    }
    return null;
  }
  function mapsLine(base, s, row) {
    var start = base + (s.off || 0);
    var end = start + (s.sizeKb || 0) * 1024;
    return hex(start) + '-' + hex(end) + ' ' + (s.perm || row && row.perm || '----') + ' ' +
      hex(row && row.fileOff !== undefined ? row.fileOff : 0) + ' ' + esc((row && row.dev) || '00:00') + ':' + esc((row && row.inode) || '0') +
      '  ' + (s.path || (row && row.path) || s.name || '');
  }

  JVM.ui = JVM.ui || {};
  JVM.ui.maps = {
    box: null, manual: null, nmtFilter: null, lastNmt: null, scroll: null, centerPending: false,

    mount: function (box) {
      this.box = box;
      var self = this;
      box.innerHTML = '<div class="maps-head"><b>进程地址空间</b><span class="base chip"></span>' +
        '<span class="nmtfilter"></span>' +
        '<span class="wins"><button type=button data-w=all>全用户空间</button><button type=button data-w=focus>只看本帧附近 ±16MB</button></span></div>' +
        '<div class=maps-filterbar></div>' +
        '<div class="maps-wrap"><div class="maps-scroll"></div></div>';
      this.scroll = box.querySelector('.maps-scroll');
      if (typeof ResizeObserver === 'function') {
        this.observer = new ResizeObserver(function () { self.redraw(); });
        this.observer.observe(this.scroll);
      } else window.addEventListener('resize', function () { self.redraw(); });
      [].forEach.call(box.querySelectorAll('.wins button'), function (b) {
        b.addEventListener('click', function () {
          self.manual = b.getAttribute('data-w');
          self.render(JVM.state, JVM.state);   // 面板内自重画：传同一 state 当 prev，保住手点覆盖
        });
      });
    },

    // 手点只在"停在同一帧不改动"期间有效，一走帧就交还给帧表的 mapsWindow（spec:ui §5.2）。
    windowOf: function (state, sameFrame) {
      return (sameFrame && this.manual) || state.maps.mapsWindow || 'all';
    },

    redraw: function (animate) {
      var body = this.scroll, state = JVM.state;
      if (!state || !body.clientWidth) return;
      var svg = body.querySelector('.arc');
      if (svg && svg.clientWidth === body.clientWidth && svg.clientHeight === body.scrollHeight) return;
      if (svg) svg.remove();
      if (state.arc) this.drawArc(state, body, animate);
      if (this.centerPending) {
        var w = (this.nmtFilter && body.querySelector('.mseg.hl')) ||
          body.querySelector('.wrote') || body.querySelector('.mseg.hl');
        if (w) body.scrollTop = w.offsetTop - (body.clientHeight - w.offsetHeight) / 2;
        this.centerPending = false;
      }
    },

    render: function (state, prev) {
      if (!this.box) return;
      var sameFrame = !!prev && prev.no === state.no;
      if (!sameFrame) this.manual = null;
      var segs = state.maps.mappings, i, base = state.maps.base || 0;
      var top = 0;
      for (i = 0; i < segs.length; i++) top = Math.max(top, (segs[i].off || 0) + (segs[i].sizeKb || 0) * 1024);
      var cur = this.windowOf(state, sameFrame);
      // 「按 NMT 归属看全部」是个全地址空间问题：Class 的 1GB 预留跨几十 GB，
      // 留在 ±16MB 窗口里会一段都不剩，联动就等于没联动。
      if (this.nmtFilter) cur = 'all';
      var wroteKeys = {};
      for (i = 0; i < state.changed.maps.length; i++) wroteKeys[state.changed.maps[i]] = true;

      // 「只看本帧附近」档：以本帧变化的段为中心，±16MB 之外的段折成一行提示。
      // 无变化时优先沿用从阶段锚点重放得到的中心。
      var lo = 0, hi = top, outside = 0;
      if (cur === 'focus') {
        var center = null;
        for (i = segs.length - 1; i >= 0; i--) {
          if (wroteKeys[segs[i].name + '#' + segs[i].perm] || state.maps.highlight === segs[i].name) { center = segs[i].off || 0; break; }
        }
        if (center === null) center = state.maps.center;
        if (center === null || center === undefined) {
          center = null;
          for (i = 0; i < segs.length; i++) if (center === null || segs[i].off < center) center = segs[i].off || 0;
        }
        if (center === null) center = 0;
        lo = Math.max(0, center - FOCUS_BYTES); hi = center + FOCUS_BYTES;
      }
      this.box.querySelector('.base').textContent = 'base=' + hex(base) + '（ASLR 每次不同，下面一律显示 +偏移）';
      var nf = this.box.querySelector('.nmtfilter');
      nf.innerHTML = this.nmtFilter ? '<span class=nmt-tag>NMT 归属 = ' + esc(this.nmtFilter) +
        '（来自 Tab1）</span><button type=button class=nmt-x>×</button>' : '';
      var self = this;
      [].forEach.call(nf.querySelectorAll('.nmt-x'), function (b) {
        b.addEventListener('click', function () { self.nmtFilter = null; self.render(JVM.state, JVM.state); });
      });
      [].forEach.call(this.box.querySelectorAll('.wins button'), function (b) {
        b.className = (cur === b.getAttribute('data-w')) ? 'on' : '';
      });

      var rows = [], totalKb = 0;
      for (i = segs.length - 1; i >= 0; i--) {
        var s = segs[i];
        totalKb += s.sizeKb || 0;
        var off = s.off || 0, bytes = (s.sizeKb || 0) * 1024;
        if (off + bytes <= lo || off >= hi) { outside++; continue; }
        rows.push(s);
      }
      var win = cur === 'focus' ? (hi - lo) : Math.max(top, 1);
      var html = '', cursorHi = hi, skipped = 0;
      if (!rows.length) {
        html = '<div class="todo">' + (cur === 'focus'
          ? '本帧附近 ±16MB 的窗口里没有段（共 ' + segs.length + ' 段都在窗口外，切回「全用户空间」看全部）'
          : '地址空间还是空的：execve 还没把第一段映进来') + '</div>';
      } else {
        html += '<div class="mrow ax-top"><span class=ax>' + hexOff(hi) + '</span><span class=cap>高地址</span></div>';
        for (i = 0; i < rows.length; i++) {
          var g = rows[i];
          var start = g.off || 0, goff = Math.max(start, lo);
          var gbytes = Math.min(hi, start + g.sizeKb * 1024) - goff;
          var gap = cursorHi - (goff + gbytes);
          if (gap > 0) {
            var gh = Math.max(MIN_GAP_PX, gap / win * SPAN);
            html += '<div class="mrow gap" style="height:' + gh.toFixed(1) + 'px"><span class=ax></span>' +
              '<span class=gapline>' + (gh > 11 ? sz(gap / 1024) + ' 空洞' : '') + '</span></div>';
          }
          cursorHi = Math.min(cursorHi, goff);
          html += segRow(g, gbytes, win);
        }
        var bottom = Math.max(0, cursorHi - lo);
        if (bottom) {
          html += '<div class="mrow gap" style="height:' + Math.max(MIN_GAP_PX, bottom / win * SPAN).toFixed(1) + 'px">' +
            '<span class=ax></span><span class=gapline>' + sz(bottom / 1024) + ' 空洞</span></div>';
        }
        html += '<div class="mrow ax-top"><span class=ax>' + hexOff(lo) + '</span><span class=cap>窗口低端</span></div>';
        if (outside) html += '<div class=outside>… 窗口外还有 ' + outside + ' 段（切回「全用户空间」看）…</div>';
      }
      var body = this.scroll;
      body.innerHTML = html;
      if (rows.length) {
        var ebody = body.querySelectorAll('.mseg');
        for (i = 0; i < ebody.length; i++) {
          ebody[i].addEventListener('click', (function (seg) {
            return function () {
              self.nmtFilter = seg.nmt ? String(seg.nmt).split(' (')[0] : null;
              self.render(JVM.state, JVM.state);
            };
          })(rows[i]));
        }
      }
      this.centerPending = !sameFrame || this.nmtFilter !== this.lastNmt;
      this.lastNmt = this.nmtFilter;
      this.lastTotal = totalKb;

      // 常驻一条"这一栏在看什么"：窗口档 + 段数 + 高亮数 + 手点覆盖什么时候失效。
      var hlN = body.querySelectorAll('.mseg.hl').length, guardN = body.querySelectorAll('.mseg.guard').length;
      var fb = this.box.querySelector('.maps-filterbar');
      if (fb) fb.innerHTML =
        '视窗口 ' + (this.nmtFilter ? '全用户空间（NMT 过滤强制展开）'
          : cur === 'focus' ? '本帧附近 +' + (lo / 1048576).toFixed(0) + ' MiB–+' + (hi / 1048576).toFixed(0) + ' MiB'
            : '全用户空间 0–+' + (top / 1073741824).toFixed(2) + 'GB') +
        ' · 画出 ' + rows.length + ' / ' + segs.length + ' 段 · 斜纹（---p 预留未提交）' + guardN + ' 段' +
        (this.nmtFilter
          ? (hlN ? ' · <b class=hln>高亮 ' + hlN + ' 段</b>' : ' · <b class=hln>该 NMT 分类在 maps 里没有自标签名，0 段</b>')
          : hlN ? ' · <b class=hln>高亮 ' + hlN + ' 段</b>' : '') +
        ' · 有名段最小 ' + MIN_LABEL_PX + 'px、空隙钳 ' + MIN_GAP_PX + 'px' +
        (sameFrame && this.manual ? ' · <b>手点覆盖中</b>（下一步交还给帧表）' : ' · 窗口由帧表驱动');

      this.redraw(JVM.player.animate(state, prev));

      function segRow(s, bytes, w) {
        var key = s.name + '#' + s.perm;
        var chg = !!wroteKeys[key];
        var row = lookup(s.fact || s.name, s.perm, s.off);
        var inNmt = self.nmtFilter && String(s.nmt || '').indexOf(self.nmtFilter) === 0;
        var hl = state.maps.highlight === s.name || inNmt;
        var h = Math.max(MIN_LABEL_PX, Math.min(SPAN, bytes / w * SPAN));
        var permCls = s.perm === '---p' ? 'guard' : s.perm === 'r-xp' || s.perm === 'rwxp' || s.perm === 'r-x-s' ? 'exec' :
          s.perm === 'rw-p' ? 'data' : s.perm === 'r--s' ? 'shared' : 'ro';
        var nmtCls = 'nmt-' + String(s.nmt || 'none').toLowerCase().replace(/[^a-z]/g, '');
        return '<div class="mrow" style="height:' + h.toFixed(1) + 'px" data-k="' + esc(key) + '">' +
          '<span class=ax>+' + hexOff(Math.max(lo, s.off || 0)) + '</span>' +
          '<div class="mseg ' + permCls + ' ' + nmtCls + (chg ? ' wrote' : '') + (hl ? ' hl' : '') + '" title="' +
          esc(mapsLine(base, s, row)) + '">' +
          '<b>' + esc(s.name) + '</b>' +
          '<em>' + esc(s.perm || '—') + ' · ' + sz(bytes / 1024) + (bytes < s.sizeKb * 1024 ? '（窗口内）' : '') + '</em>' +
          '<span class=nmttag>' + (s.nmt ? 'NMT:' + esc(s.nmt) : 'NMT:—') + '</span>' +
          (row && row.rssKb ? '<span class=rsstar>Rss ' + sz(row.rssKb) + '</span>' : '') +
          (row && row.path ? '<span class=path>' + esc(row.path) + '</span>' : '') +
          (s.measured === false || row === null ? '<span class=warn>⚠ 未回查到实测行</span>' : '') +
          (s.byStep ? '<span class=step>步 ' + s.byStep + ' 新增</span>' : chg ? '<span class=step>本帧变化</span>' : '') +
          '</div></div>';
      }
    },

    // dlopen/mmap 那一帧：从来源段画一条弧线指向新段（CSS stroke-dashoffset 播动，无 JS 动画库）。
    drawArc: function (state, body, animate) {
      var a = state.arc;
      var segs = state.maps.mappings, from = null, to = null, i;
      for (i = 0; i < segs.length; i++) {
        if (segs[i].name === a.to && !to) to = segs[i];
        if (segs[i].name === a.from && !from) from = segs[i];
      }
      var eTo = null, eFrom = null;
      var all = body.querySelectorAll('.mrow');
      for (i = 0; i < all.length; i++) {
        var k = all[i].getAttribute('data-k');
        if (!k) continue;
        if (!eTo && k.indexOf(a.to + '#') === 0) eTo = all[i];
        if (!eFrom && k.indexOf(a.from + '#') === 0) eFrom = all[i];
      }

      var pending = !to;   // 目标段还没出现：本帧显示的是"执行之前"，弧线只画到半路
      var W = body.clientWidth, y1 = eFrom ? eFrom.offsetTop + eFrom.offsetHeight / 2 : (eTo ? Math.max(10, eTo.offsetTop - 40) : 10),
          y2 = eTo ? eTo.offsetTop + eTo.offsetHeight / 2 : Math.min(body.scrollHeight - 12, y1 + 40);
      var x = Math.max(0, W - 90), bulge = 42;
      var label = (a.label || 'mmap()') + (pending ? '（目标尚未映射）' : !eTo ? '（目标在窗口外）' : '') +
        (from && !eFrom ? '（来源在窗口外）' : '');
      var svg = '<svg class="arc' + (pending ? ' pending' : '') + '" width=' + W + ' height=' + body.scrollHeight + '>' +
        '<path class=arcline d="M ' + x + ' ' + y1 + ' C ' + (x + bulge) + ' ' + y1 + ' ' + (x + bulge) + ' ' + y2 + ' ' + (x + 2) + ' ' + y2 + '"/>' +
        '<text class=arctxt x="' + (x + bulge + 4) + '" y="' + ((y1 + y2) / 2 + 3) + '" text-anchor=end>' + esc(label) + '</text></svg>';
      body.insertAdjacentHTML('beforeend', svg);
      var p = body.querySelector('.arc .arcline');
      if (animate && p && p.getTotalLength && !pending) {
        var L = p.getTotalLength();
        p.style.strokeDasharray = L + ' ' + L;
        p.style.strokeDashoffset = String(L);
        requestAnimationFrame(function () { if (p.isConnected) p.style.strokeDashoffset = '0'; });
      }
    },

    legend: function (state) {
      var c = state.changed;
      var F = JVM.FACTS || {};
      var roll = F.proc && F.proc.rollup;
      var pid = (F.proc && F.proc.pid) || '<pid>';
      var first = null, segs = state.maps.mappings;
      for (var i = 0; i < segs.length; i++) {
        if (c.maps.indexOf(segs[i].name + '#' + segs[i].perm) >= 0) { first = segs[i]; break; }
      }
      if (!first) for (i = 0; i < segs.length; i++) if (state.maps.highlight === segs[i].name) { first = segs[i]; break; }
      return '段数 ' + segs.length + ' · 合计 reserved ' + sz(this.lastTotal || 0) +
        (roll && roll.rssKb ? ' / RSS ' + sz(roll.rssKb) : '') +
        ' · 本帧变化：' + (c.maps.length ? '+' + esc(c.maps.join('、')) : c.mapsDropped.length ? '-' + esc(c.mapsDropped.join('、')) : '无') +
        (state.arc ? ' · ' + esc(state.arc.label) : '') +
        '<br>取证 cat /proc/' + pid + '/maps → ' + (first ? esc(mapsLine(state.maps.base, first, lookup(first.fact || first.name, first.perm, first.off))) : '（本帧没有段变化）');
    }
  };
})();
