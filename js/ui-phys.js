// Tab1 物理内存（容量账，不画地址）—— spec:ui §5.1。
// 三条台阶（MemTotal → VSZ/reserved → RSS/committed）与 NMT 六分类都只从 state.phys.bars 取，缺就画灰态。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var MIN_LABEL_PX = 20;   // 有名字的行最小可见宽
  var MIN_PX = 2;          // 零值/极小值只钳成一条缝，但仍然看得见

  var TIER1 = ['MemTotal', 'MemAvailable'];
  var TIER2 = ['VSZ', 'RSS', 'Total'];
  var NMT_ORDER = ['Heap', 'Class (Metaspace)', 'Thread', 'Code', 'GC', 'Compiler'];

  function esc(t) { return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function kb(n) {
    if (n === undefined || n === null) return '—';
    return n >= 1048576 ? (n / 1048576).toFixed(2) + 'G' : n >= 1024 ? (n / 1024).toFixed(1) + 'M' : n + 'K';
  }
  function pct(c, r) {
    if (!r) return '—';
    var v = c / r * 100;
    return v >= 1 ? v.toFixed(v >= 10 ? 0 : 1) + '%' : (v < 0.01 ? '<0.01%' : v.toFixed(2) + '%');
  }
  function wpx(v, top, span) {
    if (!v || !top) return MIN_PX;
    var p = v / top * span;
    return Math.max(p < span * 0.03 ? MIN_PX : p, Math.min(span, p));
  }
  function pick(bars, cat) {
    for (var i = 0; i < bars.length; i++) if (bars[i].cat === cat) return bars[i];
    return null;
  }

  JVM.ui = JVM.ui || {};
  JVM.ui.phys = {
    box: null,

    mount: function (box) { this.box = box; },

    render: function (state, prev) {
      if (!this.box) return;
      var bars = state.phys.bars, F = JVM.FACTS || {};
      var mem = pick(bars, 'MemTotal');
      var top = (mem && mem.reservedKb) || (F.mem && F.mem.memTotalKb) || 1;
      var html = '<div class="phys-head"><b>物理内存 · 容量账</b><span class=pidx>' +
        esc((JVM.phaseOf(state.phase) || { file: state.scene }).file.replace(/\.java$/, '')) + '</span>' +
        '<span class=cmdline title="' + esc((F.cmd && F.cmd.holdBare) || (F.cmd && F.cmd.all) || '') + '">$ ' +
        esc((F.cmd && F.cmd.flags) || '（facts.cmd 未就绪）') + '</span>' +
        '<span class=pid>pid ' + esc((F.proc && F.proc.pid) || '—') + '</span>' +
        '<span class=pid>' + esc((F.java && F.java.osName) || '') + ' ' + esc((F.java && F.java.vmBuild) || '') + '</span>' +
        '<span class=note>这里是容量账，不是物理地址映射：物理地址属内核，用户态拿不到 → 地址看 Tab2</span></div>' +
        '<div class=phys-body>' + this.ladder(state, bars, top, F) + this.nmtTable(state, bars, top) + '</div>';
      this.box.innerHTML = html;
      var self = this;
      [].forEach.call(this.box.querySelectorAll('.nmt-row .pcat'), function (b) {
        b.addEventListener('click', function () {
          var cat = b.getAttribute('data-nmt');
          JVM.ui.maps.nmtFilter = cat;
          JVM.ui.tabs.show('maps');
          JVM.ui.maps.render(JVM.state, null);
        });
      });
    },

    ladder: function (state, bars, top, F) {
      var mem = pick(bars, 'MemTotal');
      var total = pick(bars, 'Total'), avail = pick(bars, 'MemAvailable');
      var vsz = pick(bars, 'VSZ'), rss = pick(bars, 'RSS');
      var zoomTop = Math.max(vsz ? vsz.reservedKb : 0, total ? total.reservedKb : 0, rss ? rss.reservedKb : 0, 1);
      var h = '<div class=ladder><div class=lx-h>三级台阶 · 同一横轴，满刻度 = 机器物理内存 ' + kb(top) + '</div>';
      h += row('机器物理内存', 'MemTotal', mem ? mem.reservedKb : null, top, zoomTop,
        mem ? 'used ' + kb(Math.max(0, mem.reservedKb - (avail ? avail.reservedKb : 0))) + ' / avail ' + kb(avail ? avail.reservedKb : 0) : '本帧未给值',
        '/proc/meminfo');
      h += row('进程虚拟地址', 'VSZ', vsz ? vsz.reservedKb : (total ? total.reservedKb : null), top, zoomTop,
        vsz ? 'reserved：全部映射加起来，含没碰过一页的' + (total ? ' · NMT Total ' + kb(total.reservedKb) : '') :
          '帧未给 VSZ（launcher 还没 exec 完时 NMT 没记账）', 'smaps_rollup Vsz');
      h += row('进程实际占用', 'RSS', rss ? rss.reservedKb : (total ? total.committedKb : null), top, zoomTop,
        rss ? 'committed/真占内存：只有被摸过页的才算' + (total ? ' · NMT Total committed ' + kb(total.committedKb) : '') :
          '帧未给 RSS', 'smaps_rollup Rss');
      return h + '</div>';

      function row(tier, key, v, axis, ztop, note, srcTip) {
        if (v === null) {
          return '<div class="lrow none-row"><span class=ltier>' + tier + '</span><span class=lkey>' + key +
            '</span><span class=ltrack></span><span class=lz></span><span class=lval>—</span>' +
            '<span class=lnote>' + esc(note) + '</span></div>';
        }
        var w = (v / axis * 100).toFixed(3);
        var zw = Math.max(1, Math.min(100, v / ztop * 100)).toFixed(2);
        return '<div class=lrow title="' + esc(key + ' ' + kb(v) + ' · 来源 ' + srcTip) + '">' +
          '<span class=ltier>' + tier + '</span><span class=lkey>' + key + '</span>' +
          '<span class=ltrack><i class=lfill style="width:' + w + '%"></i></span>' +
          '<span class=lz title="局部放大：以进程自己的量为满刻度"><i style="width:' + zw + '%"></i></span>' +
          '<span class=lval>' + kb(v) + '</span><span class=lnote>' + esc(note) + '</span></div>';
      }
    },

    nmtTable: function (state, bars, memTop) {
      var rows = [], i, b;
      for (i = 0; i < bars.length; i++) {
        b = bars[i];
        if (TIER1.indexOf(b.cat) >= 0 || TIER2.indexOf(b.cat) >= 0) continue;
        rows.push(b);
      }
      rows.sort(function (x, y) {
        var a = NMT_ORDER.indexOf(x.cat), c = NMT_ORDER.indexOf(y.cat);
        return (a < 0 ? 99 : a) - (c < 0 ? 99 : c);
      });
      var axis = 0;
      for (i = 0; i < rows.length; i++) axis = Math.max(axis, rows[i].reservedKb || 0);
      if (!rows.length) {
        return '<div class=nmt><div class=nmt-h>NMT 分类（reserved ▏committed）</div>' +
          '<div class=nmt-empty>NMT 还没开始记账：java 进程刚 fork/exec 完，HotSpot 的 Universe::init 还没跑' +
          '（步 ~22 预留堆、步 ~30 预留 Class Space 之后才有这几行）</div></div>';
      }
      var span = 340;
      var h = '<div class=nmt><div class=nmt-h>NMT 分类（reserved ▏committed，同一横轴 0–' + kb(axis) + '）' +
        '<span class=hint>描边框 = reserved（占了坑）、实心条 = committed（真给了页）· 点左侧分类 → 跳 Tab2 看它在地址空间里长什么样</span></div>';
      for (i = 0; i < rows.length; i++) {
        var r = rows[i], chg = state.changed.phys.indexOf(r.cat) >= 0;
        var rw = wpx(r.reservedKb, axis, span), cw = wpx(r.committedKb, axis, span);
        var extreme = r.reservedKb > 0 && r.committedKb / r.reservedKb < 0.05;
        h += '<div class="nmt-row' + (chg ? ' wrote' : '') + (extreme ? ' extreme' : '') + '">' +
          '<span class=pcat data-nmt="' + esc(String(r.cat).split(' (')[0]) + '" title="在 Tab2 里高亮 NMT 归属为 ' +
          esc(String(r.cat).split(' (')[0]) + ' 的段">' + esc(r.cat) + '</span>' +
          '<span class=pnum>' + kb(r.reservedKb) + ' ▏' + kb(r.committedKb) + '</span>' +
          '<span class=pbarbox style="width:' + span + 'px" title="reserved ' + r.reservedKb + 'KB / committed ' + r.committedKb + 'KB · 横轴 0–' + axis + 'KB">' +
          '<i class=res style="width:' + rw.toFixed(1) + 'px"></i><i class=com style="width:' + cw.toFixed(1) + 'px"></i>' +
          (extreme ? '<u class=ghost style="left:' + Math.max(2, cw).toFixed(1) + 'px;width:' + Math.max(0, rw - cw).toFixed(1) + 'px">未提交 ' +
            kb(Math.max(0, (r.reservedKb || 0) - (r.committedKb || 0))) + '</u>' : '') + '</span>' +
          '<span class=ppct>提交 ' + pct(r.committedKb, r.reservedKb) + '</span>' +
          '<em>' + esc(r.note || '') + '</em></div>';
      }
      return h + '</div>';
    },

    legend: function (state) {
      var c = state.changed;
      var F = JVM.FACTS || {};
      return '描边框 = reserved、实心条 = committed（同一横轴）· 台阶 = MemTotal → VSZ → RSS · 本帧改写：' +
        (c.phys.length ? esc(c.phys.join(' / ')) : '无') +
        ' · 数据源 jcmd ' + esc((F.proc && F.proc.pid) || '‹pid›') + ' VM.native_memory summary + /proc/meminfo';
    }
  };
})();
