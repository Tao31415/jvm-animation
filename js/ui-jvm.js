// Tab3 运行时数据区（JVMS 概念层）—— spec:ui §5.3。
// 只消费 buildState() 给的 state：面板内不算继承、不查表推演，数据缺字段一律画灰态占位。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};
  var H = JVM.statusHelpers;

  function esc(t) { return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function hex(n) {
    if (n === undefined || n === null) return '—';
    if (typeof n === 'string') return n;
    return '0x' + Number(n).toString(16).toUpperCase();
  }
  function hexLow(n) {
    if (n === undefined || n === null) return '—';
    // 帧里 klassAddress 常常已经是带注的字符串（"0x…（jol 实测）"），Number() 会把它变成 0xNaN。
    if (typeof n === 'string') return n;
    return '0x' + Number(n).toString(16);
  }
  function kb(n) {
    if (n === undefined || n === null) return '—';
    return n >= 1048576 ? (n / 1048576).toFixed(2) + 'G' : n >= 1024 ? (n / 1024).toFixed(1) + 'M' : n + 'K';
  }
  function shortCls(c) { return String(c || '').replace(/^java[\/.]/, '').replace(/\//g, '.'); }

  // 线程色点：按 state.threads[].kind 取 token，不自创颜色。
  var DOT = { java: 'st', vm: 'co', gc: 'me', native: 'mm', launcher: 'mm' };

  // 代名 → facts.pools 里那条 JMX pool（实测 used/committed/max）。帧只给对象格，代容量靠这条实测账。
  var GEN_ORDER = ['young', 'survivor', 'old'];
  var GEN_LABEL = { young: 'Eden', survivor: 'Survivor', old: 'Old Gen' };
  var GEN_POOL = { young: 'G1 Eden Space', survivor: 'G1 Survivor Space', old: 'G1 Old Gen' };
  function poolOf(gen) {
    var P = (JVM.FACTS || {}).pools, i;
    if (!P || !GEN_POOL[gen]) return null;
    for (i = 0; i < P.length; i++) if (P[i].name === GEN_POOL[gen]) return P[i];
    return null;
  }
  function bytes(n) {
    if (n === undefined || n === null) return '—';
    return n >= 1073741824 ? (n / 1073741824).toFixed(2) + 'G' : n >= 1048576 ? (n / 1048576).toFixed(1) + 'M'
      : n >= 1024 ? (n / 1024).toFixed(1) + 'K' : n + 'B';
  }
  // jol 实测对象大小（facts.objSizes）：拿它校一帧里的 size，对不上就直接在格上说话。
  function jolSize(cls) {
    var S = (JVM.FACTS || {}).objSizes;
    if (!S || !cls) return undefined;
    if (S[cls] !== undefined) return S[cls];
    var alt = String(cls).replace(/\//g, '.');
    return S[alt];
  }

  function pcText(pc) {
    if (!pc) return '—';
    // 类加载 / 链接期的 pc 有 klass 没 method（ClassFileParser 正在跑）：说清在哪个解析阶段，
    // 而不是画成 "Hello::null @ bci —"。
    if (pc.klass && pc.method) return shortCls(pc.klass) + '::' + pc.method + ' @ bci ' + (pc.bci === null || pc.bci === undefined ? '—' : pc.bci);
    if (pc.klass && pc.sym) return shortCls(pc.klass) + '（此类无方法体）· ' + pc.sym;
    if (pc.klass) return shortCls(pc.klass) + '（此类无方法体）';
    return pc.sym || '—';
  }
  function addrOf(state, raw) {
    var m = /@0x([0-9a-fA-F]+)\b/.exec(String(raw || ''));
    if (!m) return null;
    var v = parseInt(m[1], 16), base = state.heap.base || 0;
    var cand = [v, v < 0x10000000 ? base + v : v];
    for (var i = 0; i < state.heap.objs.length; i++) {
      if (state.heap.objs[i].addr === cand[0] || state.heap.objs[i].addr === cand[1]) return state.heap.objs[i].addr;
    }
    return null;
  }
  // 值里的 @0x… 若能对上堆上某个对象，就画成跳转链接（点它 → 堆面板滚过去闪一下）。
  function valHtml(state, v) {
    var a = addrOf(state, v);
    if (a === null) return esc(v);
    return esc(v.replace(/@0x[0-9a-fA-F]+/, '')) + '<a class=addr data-addr="' + a + '" title="跳到堆面板的这一格">@' +
      Number(a - (state.heap.base || 0)).toString(16).toUpperCase() + '</a>';
  }

  // 按线程、调用深度、方法匹配相邻步骤。
  function previousFrame(state, prev, tid, depth, frame) {
    if (!JVM.player.animate(state, prev)) return null;
    var thread = prev.threads.find(function (t) { return t.tid === tid; });
    var prior = thread && thread.frames && thread.frames[depth];
    if (!prior || prior.klass !== frame.klass || prior.method !== frame.method) return null;
    return prior;
  }

  JVM.ui = JVM.ui || {};
  JVM.ui.jvm = {
    box: null, layout: 'side', layoutSet: false, focusTid: null, focusCls: null,
    openObj: null, openFrames: {}, flashAddr: null, flashNo: -1,

    mount: function (box) {
      this.box = box;
      var self = this;
      box.innerHTML = '<div class="jvm-head"><b>运行时数据区</b>' +
        '<span class="lays"><button type=button data-l=single>单线程放大</button><button type=button data-l=side>全线程并排</button></span>' +
        '<span class="tfoc"></span>' +
        '<span class="oslink"><button type=button data-go=maps>地址空间 ↗</button></span>' +
        '<span class=note>JVMS 概念图</span></div>' +
        '<div class="jvm-body"><div class=jpriv></div><div class=jshare></div></div>';
      [].forEach.call(box.querySelectorAll('.lays button'), function (b) {
        b.addEventListener('click', function () {
          self.layout = b.getAttribute('data-l');
          self.layoutSet = true;
          [].forEach.call(self.box.querySelectorAll('.lays button'), function (x) {
            x.className = x.getAttribute('data-l') === self.layout ? 'on' : '';
          });
          self.render(JVM.state, JVM.state);
        });
      });
      var go = box.querySelector('[data-go]');
      go.addEventListener('click', function () { JVM.ui.tabs.show(go.getAttribute('data-go')); });
    },

    render: function (state, prev) {
      if (!this.box) return;
      var java = state.threads.filter(function (t) { return t.kind === 'java'; });
      var priv = this.box.querySelector('.jpriv');
      var share = this.box.querySelector('.jshare');
      var tfoc = this.box.querySelector('.tfoc');
      var body = this.box.querySelector('.jvm-body');
      if (!prev || state.scene !== prev.scene || state.changed.first) {
        priv.scrollTop = share.scrollTop = 0;
      }
      body.classList.remove('multi');
      if (!java.length) {
        // 空态只写自己那两格：覆盖 .jvm-body 会把 .jpriv/.jshare 连骨架一起抹掉。
        priv.innerHTML = '<div class="jcol-h">线程私有</div>' +
          '<div class="todo">当前尚未展示 Java 层栈帧。启动线程和本地调用请看上方 PC 与左侧符号。</div>';
        share.innerHTML = this.share(state, prev);
        tfoc.innerHTML = '';
        return;
      }
      var self = this, i;
      // S3 交错段帧里带两条以上 Java 线程：布局自动切到并排，除非用户手点过。
      if (!this.layoutSet) this.layout = java.length > 1 ? 'side' : 'single';
      [].forEach.call(this.box.querySelectorAll('.lays button'), function (x) {
        x.className = x.getAttribute('data-l') === self.layout ? 'on' : '';
      });
      body.classList.toggle('multi', this.layout === 'side' && java.length > 1);
      var foc = state.currentThread;
      for (i = 0; i < java.length; i++) if (java[i].tid === this.focusTid) foc = this.focusTid;

      tfoc.innerHTML = '<span class=tfoc-l>焦点线程</span>' + java.map(function (t) {
        var depth = t.frames ? t.frames.length : 0;
        return '<button type=button class="tchip' + (t.tid === foc ? ' on' : '') + '" data-t="' + esc(t.tid) + '">' +
          '<i class="dot ' + (DOT[t.kind] || '') + '"></i>' + esc(t.name) + '<em>' + depth + '帧</em></button>';
      }).join('');
      [].forEach.call(tfoc.querySelectorAll('.tchip'), function (b) {
        b.addEventListener('click', function () { self.focusTid = b.getAttribute('data-t'); self.render(JVM.state, JVM.state); });
      });

      priv.innerHTML = this.priv(state, java, foc, prev);
      share.innerHTML = this.share(state, prev);
      this.wire(state);
      priv.querySelectorAll('.orow.pop').forEach(function (el) {
        el.addEventListener('animationend', function () { el.remove(); }, { once: true });
      });
      this.scrollToFlash();
    },

    wire: function (state) {
      var self = this;
      [].forEach.call(this.box.querySelectorAll('.tjump'), function (b) {
        b.addEventListener('click', function () { self.focusTid = b.getAttribute('data-t'); self.render(JVM.state, JVM.state); });
      });
      [].forEach.call(this.box.querySelectorAll('.frame .fh'), function (b) {
        b.addEventListener('click', function () {
          var k = b.getAttribute('data-f');
          self.openFrames[k] = !self.openFrames[k];
          self.render(JVM.state, JVM.state);
        });
      });
      [].forEach.call(this.box.querySelectorAll('a.addr'), function (a) {
        a.addEventListener('click', function (ev) {
          // 这枚 <a> 嵌在 .obj .oh 里：不挡住冒泡就会顺手把字节级布局收起。
          ev.preventDefault(); ev.stopPropagation();
          self.flashAddr = parseInt(a.getAttribute('data-addr'), 10);
          self.flashNo = state.no;
          self.render(JVM.state, JVM.state);
        });
      });
      [].forEach.call(this.box.querySelectorAll('.obj .oh'), function (b) {
        b.addEventListener('click', function () {
          var a = parseInt(b.getAttribute('data-addr'), 10);
          self.openObj = self.openObj === a ? null : a;
          self.render(JVM.state, JVM.state);
        });
      });
      [].forEach.call(this.box.querySelectorAll('.kc'), function (b) {
        b.addEventListener('click', function () {
          var n = b.getAttribute('data-c');
          self.focusCls = self.focusCls === n ? null : n;
          self.render(JVM.state, JVM.state);
        });
      });
    },

    scrollToFlash: function () {
      if (this.flashAddr === null) return;
      var obj = this.box.querySelector('.obj[data-addr="' + this.flashAddr + '"]');
      if (obj) { obj.className += ' flash'; obj.scrollIntoView({ block: 'center' }); }
      if (this.flashNo !== JVM.state.no) this.flashAddr = null;
    },

    /* ---------- 左栏：线程私有 ---------- */

    priv: function (state, java, foc, prev) {
      var side = this.layout === 'side';
      var openMap = this.openFrames;
      var list = side ? java : java.filter(function (t) { return t.tid === foc; });
      if (!list.length) list = [java[0]];
      var h = '<div class="jcol-h">线程私有 · ' + (side ? '全线程并排（当前帧同一水平线）' : '焦点线程 ' + esc(foc)) +
        (side ? ' · 点帧头展开' : '') + '</div>' +
        '<div class="jcols' + (side ? ' side' : '') + '">' +
        list.map(function (t) { return '<div class=jcol>' + colFor(state, t, t.tid === foc, side, prev) + '</div>'; }).join('') +
        '</div>';
      // 放大档下其余 Java 线程压成一行可点的存根：spec §5.3 的 ▸ w1 ▸ w2，也才让 .tjump 有挂载点。
      if (!side) {
        var rest = java.filter(function (t) { return t.tid !== foc; });
        if (rest.length) h += '<div class=otherspin>其余 ' + rest.length + ' 条 Java 线程（点它切过去）</div>' +
          rest.map(function (t) {
            return '<button type=button class="tjump" data-t="' + esc(t.tid) + '"><i class="dot ' + (DOT[t.kind] || '') + '"></i>▸ ' +
              esc(t.name) + ' <em>' + esc(t.state) + (t.atSafepoint ? ' · 安全点暂停' : '') + ' · ' + (t.frames ? t.frames.length : 0) + ' 帧</em></button>';
          }).join('');
      }
      return h;

      function colFor(state, t, isFoc, side, prev) {
        var pc = t.pc || {};
        var fs = t.frames || [];
        var h = '<div class="jthead"><i class="dot ' + (DOT[t.kind] || '') + '"></i><b>' + esc(t.name) + '</b>' +
          '<em>' + esc(t.state) + (t.atSafepoint ? ' · 安全点暂停' : '') + '</em></div>';
        var position = pc.bci == null ? pc.kind === 'native' ? 'native' : '—' : 'BCI ' + pc.bci;
        h += '<div class=jpc><b>' + (side ? position : esc(pcText(pc))) + '</b>' +
          (pc.frozen ? '<span class=frz>冻结</span>' : '') + '</div>';
        h += '<details class=jstack><summary>栈 ' + fs.length + ' 帧 · 详情</summary>' +
          (t.stackKb || 0) + 'K @' + hex(t.stackBase) + (t.nid ? ' · nid ' + esc(t.nid) : '') +
          (t.jniState ? ' · _thread_in_' + esc(t.jniState) : '') + (side ? '<br>' + esc(pcText(pc)) : '') + '</details>';
        for (var i = fs.length - 1; i >= 0; i--) {
          var f = fs[i], idxFromTop = fs.length - 1 - i;
          var key = t.tid + '#' + f.klass + '.' + f.method + '#' + i;
          var expanded = side ? openMap[key] === true : true;
          h += '<div class="jslot' + (expanded ? ' open' : '') + '">' +
            frameBox(state, t, f, idxFromTop, fs.length, expanded, key, previousFrame(state, prev, t.tid, i, f)) + '</div>';
        }
        if (!fs.length) h += '<div class="jslot"><div class=frameless>这条线程还没有 Java 栈帧' +
          (t.kind === 'java' ? '（新建 / 已退出）' : '') + '</div></div>';
        h += '<div class=jnstack>本地方法栈 —— ' + (t.nativeFrames ? t.nativeFrames.length : 0) + ' 帧</div>';
        (t.nativeFrames || []).forEach(function (n) {
          h += '<div class=nf><b>' + esc(n.sym) + '</b> <em>@ ' + esc(n.lib) + ' + 0x' + (n.off || 0).toString(16) + '</em></div>';
        });
        if (isFoc && state.pc && state.pc.table) h += envTable(state);
        h += '<div class=guard title="栈溢出保护页：maps 里那条 ---p">guard page</div>';
        return h;
      }
      function frameBox(state, t, f, idxFromTop, total, expanded, key, before) {
        var depth = total - idxFromTop;
        var cls = 'frame' + (idxFromTop === 0 ? ' cur' : '');
        var ops = f.operands || [], locs = f.locals || [];
        var prior = before && before.operands || [];
        function change(index) {
          if (!before) return '';
          if (index >= prior.length) return ' push';
          var old = prior[index], item = ops[index];
          return old.val !== item.val || old.sig !== item.sig ? ' changed' : '';
        }
        var removed = prior.slice(ops.length);
        var h = '<div class="' + cls + '" data-f="' + esc(key) + '">' +
          '<div class="fh" data-f="' + esc(key) + '"><b>' +
          (expanded ? '#' + depth + ' ' + esc(shortCls(f.klass)) + '.' + esc(f.method) : '▸ ' + esc(f.method.split(':')[0])) + '</b>' +
          '<span class=fmeta>locals ' + locs.length + ' · opnd ' + ops.length + ' · bci ' +
          (f.bci === null || f.bci === undefined ? '—' : f.bci) + '</span>' +
          (idxFromTop === 0 ? '<span class=curtag>▸当前</span>' : '') +
          (f.monitored ? '<span class=lock>持有监视器</span>' : '') +
          (!expanded ? '<span class="topv' + (ops.length ? change(ops.length - 1) : '') + '">栈顶 ' + (ops.length ? esc(ops[ops.length - 1].val) : '空') + '</span>' : '') + '</div>';
        var departing = removed.map(function (item) {
          return '<div class="orow pop" aria-hidden="true">弹出 ' + esc(item.val) + '</div>';
        }).join('');
        if (!expanded) return h + departing + '</div>';
        h += '<div class=flabel>局部表（槽位 · 变量名 · 签名 · 值）</div><div class=lrows>';
        if (!locs.length) h += '<div class=none>局部表空（这一帧没有参数与局部变量）</div>';
        for (var i = 0; i < locs.length; i++) {
          var l = locs[i];
          h += '<div class=locrow><span class=slot>' + (l.slot === undefined ? '—' : l.slot) + '</span>' +
            '<span class=locname>' + esc(l.name === undefined ? '（帧未给变量名）' : l.name) + '</span>' +
            '<span class=sig>' + esc(l.sig || '—') + '</span>' +
            '<span class=locval>' + valHtml(state, l.val === undefined ? '—' : l.val) + '</span></div>';
        }
        h += '</div>';
        h += '<div class=flabel>操作数栈（栈顶在上 · 每格带签名）</div><div class=orows>';
        if (!ops.length) h += '<div class=none>▒0 空栈 —— 这就是"执行之前"</div>';
        h += departing;
        for (var j = ops.length - 1; j >= 0; j--) {
          var o = ops[j];
          h += '<div class="orow' + change(j) + '"><span class=odep>▒' + (j + 1) + '</span>' +
            '<span class=oval>' + valHtml(state, o.val === undefined ? '—' : o.val) + '</span>' +
            '<span class=sig>' + esc(o.sig || '—') + '</span></div>';
        }
        h += '</div>';
        h += '<div class=frow>返回地址 bci <b>' + (f.returnBci === null || f.returnBci === undefined ? '—' : f.returnBci) +
          '</b> · CP 指针 <b>' + esc(f.cpRef || '—') + '</b>' + (f.cpRef ? ' → 右栏常量池那一格' : '') + '</div>';
        return h + '</div>';
      }
    },

    /* ---------- 右栏：线程共享 ---------- */

    share: function (state, prev) {
      var hp = state.heap, i, o;
      var h = '<div class="jcol-h">线程共享</div>';
      var F = JVM.FACTS || {}, HQ = F.heap || {};
      if (!hp.base) {
        h += '<div class=hp><b>堆</b> <span class=none>还没建：base / size / TLAB 都要等 Universe::initialize_heap（步 ~21–23）预留之后才有值</span></div>';
      } else {
        h += '<div class=hp><b>堆</b> base ' + hexLow(hp.base) + ' · ' + (hp.size ? (hp.size / 1048576) + 'MB' : '<span class=none>size 帧未给</span>') +
          ' · region ' + (hp.regionSize ? bytes(hp.regionSize) : '—') +
          (hp.regionSize && HQ.regionCountCheck ? ' ×' + HQ.regionCountCheck + ' 个' : '') +
          ' · used ' + bytes(hp.used || 0) +
          ' · TLAB top ' + hexLow(hp.tlab && hp.tlab.top) + ' / end ' + hexLow(hp.tlab && hp.tlab.end) +
          ' <span title="TLAB 是每条线程一份：这一行只是当前分配线程的水位；水位之上的格子属于别的线程，或解析期的非 TLAB 分配">（示意偏移 · 每线程一份）</span>' +
          ' · gen ' + esc(hp.gen || '—') + ' · GC ' + (hp.gcCount || 0) + ' 次</div>' +
          '<div class=hp2>压缩指针 <b>' + esc(HQ.coopMode || '—') + '</b>（-XX:+UseCompressedOops 实测 ' +
          (F.flags && F.flags.UseCompressedOops ? 'true' : '—') + '）· klass 用 ' + esc(HQ.coopMode || '—') +
          ' 压缩 · 堆顶 ' + esc(HQ.endHex || '—') + ' · heapBaseMinAddress ' + bytes(F.flags && F.flags.HeapBaseMinAddress) +
          ' → 所以 base 落在 0xfc000000 而非 0</div>';
      }
      if (state.changed.gc) h += '<div class=gcpulse>GC 计数已更新</div>';

      var byGen = {};
      for (i = 0; i < hp.objs.length; i++) {
        var g = hp.objs[i].gen || '未标代';
        if (!byGen[g]) byGen[g] = [];
        byGen[g].push(hp.objs[i]);
      }
      var order = GEN_ORDER.slice(), k;
      for (k in byGen) if (order.indexOf(k) < 0) order.push(k);
      for (i = 0; i < order.length; i++) h += genBlock(state, order[i], byGen[order[i]] || [], prev);
      if (!hp.objs.length) h += '<div class=empty>堆上还没有对象（TLAB 未开或全在 GC 之前）</div>';
      h += '<div class=obj-hint>点一格对象 → 展开成字节级布局图（markWord 8B | compressed klass 4B | gap/length | 字段… | padding）· 点 <b>@地址</b> → 堆面板滚到那一格闪一下</div>';

      var NM = F.nmt || {};
      h += '<div class=mp><b>方法区 / 元空间</b> 已加载 ' + state.mt.loadedCount + ' 类' +
        ' · Metaspace used ' + kb(state.mt.metaspaceUsedKb) + ' · Class Space used ' + kb(state.mt.classSpaceUsedKb) + '</div>' +
        (NM.Class || NM.Metaspace ? '<div class=mp2>NMT 实测：Class Space 预留 ' + kb(NM.Class && NM.Class.classSpaceReservedKb) +
          ' 只提交 ' + kb(NM.Class && NM.Class.classSpaceCommittedKb !== undefined ? NM.Class.classSpaceCommittedKb : NM.Class && NM.Class.mmapCommittedKb) +
          '（提交率 ' + (NM.Class && NM.Class.classSpaceReservedKb ? (NM.Class.mmapCommittedKb / NM.Class.classSpaceReservedKb * 100).toFixed(2) : '—') + '%）' +
          ' · Metaspace 预留 ' + kb(NM.Metaspace && NM.Metaspace.reservedKb) + ' 提交 ' + kb(NM.Metaspace && NM.Metaspace.committedKb) +
          ' · 容量账在 <b>Tab1</b></div>' : '');
      var cs = state.mt.classes;
      if (!cs.length) {
        h += '<div class=empty>方法区还没有类：Universe::init 之后、第一个 .class 解析进来之前</div>';
        return h;
      }
      var openName = this.focusCls || state.mt.currentClass;
      var open = null;
      h += '<div class=kchips>' + cs.map(function (c) {
        if (c.name === openName) open = c;
        return '<button type=button class="kc' + (c.name === openName ? ' on' : '') + '" data-c="' + esc(c.name) + '" title="点它展开这个类">' +
          esc(shortCls(c.name)) + '</button>';
      }).join('') + '<span class=kmore>… 面板只列帧里给过的 ' + cs.length + ' 个，其余 ' +
        Math.max(0, state.mt.loadedCount - cs.length) + ' 个库类帧未逐个给值</span></div>';
      if (!open) { for (i = 0; i < cs.length; i++) if (cs[i].name === state.mt.currentClass) open = cs[i]; }
      if (!open) open = cs[cs.length - 1];
      h += classBox(state, open, prev);
      return h;
    },

    legend: function (state) {
      var c = state.changed;
      var side = this.layout === 'side';
      var java = state.threads.filter(function (t) { return t.kind === 'java'; });
      return '本栏是 JVMS 概念图 · 堆 ' + state.heap.objs.length + ' 格（本帧 +' + c.objs.length +
        (c.objsDropped.length ? ' / -' + c.objsDropped.length : '') + '）· 类 ' + state.mt.classes.length +
        ' 个进面板 · Java 线程 ' + java.length + ' 条 · 布局 ' + (side ? '全线程并排' : '单线程放大') +
        (side ? ' · 各线程当前帧在第 1 行（同一水平线）' : '');
    }
  };

  /* ---------- 堆：分代块 + 对象格 ---------- */

  function genBlock(state, gen, objs, prev) {
    var used = 0, i;
    for (i = 0; i < objs.length; i++) used += objs[i].size || 0;
    var p = poolOf(gen);
    var label = GEN_LABEL[gen] || gen;
    var cap = p ? 'committed ' + bytes(p.committedB) + (p.maxB > 0 ? ' / max ' + bytes(p.maxB) : ' / max 随 GC 变') +
      ' · used(实测快照) ' + bytes(p.usedB) : 'committed 帧未给';
    return '<div class="genbox g-' + esc(gen) + (state.changed.gc ? ' gcflash' : '') + '">' +
      '<div class=gen-h>' + esc(label) + ' <em>（' + esc(gen) + '）</em>' +
      '<span class=gen-c>' + esc(cap) + '</span></div>' +
      '<div class=gen-sum>面板里这一代 <b>' + objs.length + '</b> 格 · 合计 <b>' + used + 'B</b>' +
      (p ? ' · 占 committed 的 ' + (p.committedB ? (used / p.committedB * 100).toFixed(2) + '%' : '—') : '') +
      '</div>' +
      (objs.length ? '<div class=gen-objs>' + objs.map(function (o) { return objCell(state, o, prev); }).join('') + '</div>'
        : '<div class=gen-empty>这一代此刻 0 格（' + (gen === 'survivor' ? '还没发生过一次复制' : gen === 'old' ? '还没有对象熬过一轮 GC' : 'TLAB 还没分配出可见对象') + '）</div>') +
      '</div>';
  }

  function objCell(state, o, prev) {
    var old = prev && prev.heap.objs.find(function (item) { return item.addr === o.addr; });
    var chg = JVM.player.animate(state, prev) && state.changed.objs.indexOf(o.addr) >= 0 &&
      JSON.stringify(old) !== JSON.stringify(o);
    var off = o.addr - (state.heap.base || 0);
    var jol = jolSize(o.cls), jolTag = '';
    if (jol !== undefined && o.size !== undefined) {
      jolTag = jol === o.size ? '<span class=jol ok>jol ' + jol + 'B ✓</span>'
        : '<span class=jol bad>jol 实测 ' + jol + 'B ≠ 帧 ' + o.size + 'B</span>';
    }
    var h = '<div class="obj' + (chg ? ' wrote grows' : '') + '" data-addr="' + o.addr + '">' +
      '<div class=oh data-addr="' + o.addr + '"><b>' + esc(o.cls) + '</b><span>' + (o.size === undefined ? '—' : o.size) + 'B</span>' +
      '<a class="addr off" data-addr="' + o.addr + '" title="滚到这一格并闪一下">@' + off.toString(16).toUpperCase() + '</a>' +
      jolTag +
      (o.byStep !== undefined ? '<span class=bystep>步 ' + o.byStep + '</span>' : '') +
      '<span class=xbtn>' + (JVM.ui.jvm.openObj === o.addr ? '▾' : '▸') + '</span></div>';
    if (JVM.ui.jvm.openObj !== o.addr) return h + '</div>';
    var lay = o.layout || [];
    if (!lay.length) return h + '<div class=none>这格的字节级 layout 帧未给值</div></div>';
    var total = o.size || 0, i;
    for (i = 0; i < lay.length; i++) total = Math.max(total, (lay[i].off || 0) + (lay[i].sz || 0));
    h += '<div class=btot>共 ' + total + 'B（对象头 ' + (hasMark(lay) ? 12 : 8) + 'B + 字段 + 8 字节对齐 padding）</div>';
    h += '<div class=obytes>';
    for (i = 0; i < lay.length; i++) {
      var L = lay[i], w = total ? Math.max(1.2, (L.sz || 0) / total * 100) : 0;
      h += '<i class="bl b-' + kindOf(L) + '" style="width:' + w.toFixed(2) + '%" title="' +
        esc(L.name + ' ' + (L.off || 0) + '–' + ((L.off || 0) + (L.sz || 0) - 1) + '  ' + (L.sz || 0) + 'B  ' + (L.val === undefined ? '' : L.val)) + '">' +
        esc(shortName(L.name)) + '<u>' + (L.sz || 0) + '</u></i>';
    }
    h += '</div><div class=bruler><span>0</span><span>' + (total - 1) + '</span></div><div class=brows>';
    for (i = 0; i < lay.length; i++) {
      var e = lay[i];
      h += '<div class=brow><span class=boff>' + (e.off === undefined ? '—' : e.off) + '–' +
        ((e.off || 0) + (e.sz || 0) - 1) + '</span><span class=bsz>' + (e.sz === undefined ? '—' : e.sz) + 'B</span>' +
        '<span class="bname b-' + kindOf(e) + '">' + esc(e.name) + '</span><span class=bval>' + esc(e.val === undefined ? '—' : e.val) + '</span></div>';
    }
    return h + '</div></div>';
  }

  function hasMark(lay) {
    for (var i = 0; i < lay.length; i++) if (kindOf(lay[i]) === 'klass') return true;
    return false;
  }

  function shortName(n) { return String(n === undefined ? '—' : n).slice(0, 14); }
  function kindOf(L) {
    var n = String(L.name || '');
    if (/markWord/i.test(n)) return 'mark';
    if (/klass/i.test(n)) return 'klass';
    if (/length|gap|padding/i.test(n)) return 'gap';
    return 'field';
  }

  /* ---------- 方法区：一个类展开 ---------- */

  // 本帧引用了哪些 CP 项：栈顶往下逐帧 + state.pc，取属于这个类的那些。
  // 顶帧没有 cpRef（它已停在方法内部无引用的 bci）时，上一帧的 #15 仍指向本类常量池那一格，
  // spec §5.3 要它高亮 —— 只看顶帧就会整段丢掉这个焦点。
  function cpRefs(state, clsName) {
    var out = [], t = H.curThread(state), fs = (t && t.frames) || [], i, r;
    for (i = fs.length - 1; i >= 0; i--) {
      if (fs[i].cpRef && inCls(clsName, fs[i].klass)) out.push(String(fs[i].cpRef));
    }
    if (state.pc && state.pc.cpRef && inCls(clsName, state.pc.klass)) out.push(String(state.pc.cpRef));
    // 去重：同一项被两帧引用时只列一次
    var uniq = [];
    for (i = 0; i < out.length; i++) { r = out[i].replace(/^#/, ''); if (uniq.indexOf(r) < 0) uniq.push(r); }
    return uniq;
  }
  function inCls(clsName, klass) {
    if (!clsName) return true;
    var a = String(clsName), b = String(klass || '');
    return a === b || a.replace(/\//g, '.') === b.replace(/\//g, '.') || a.replace(/\./g, '/') === b.replace(/\./g, '/');
  }

  function classBox(state, c, prev) {
    var cp = c.cp || [], refs = cpRefs(state, c.name), cpRef = null, i, j;
    // cpCount 允许是 null（帧还没数到常量池），一律按"帧未给"回落到已给出的项数。
    var cpN = (c.cpCount === undefined || c.cpCount === null) ? cp.length : c.cpCount;
    for (i = 0; i < refs.length && !cpRef; i++) {
      for (j = 0; j < cp.length; j++) if (String(cp[j].idx) === refs[i]) { cpRef = refs[i]; break; }
    }
    var h = '<div class=kopen><b>' + esc(shortCls(c.name)) + '</b>' +
      '<span class=kflag>' + esc(c.flags || '（帧未给 access_flags）') + '</span>' +
      (c.superName ? '<span class=ksuper>super ' + esc(shortCls(c.superName)) + '</span>' : '') +
      (c.interfaces && c.interfaces.length ? '<span class=ki>interfaces ' + c.interfaces.map(esc).join(' / ') + '</span>' : '') +
      (c.size !== undefined ? '<span class=ksz>实例 ' + c.size + 'B</span>' : '') +
      (c.classBytes !== undefined ? '<span class=ksz>.class ' + c.classBytes + 'B</span>' : '') +
      '<span class=kcp>CP ' + cpN + ' 项</span>' +
      (c.klassAddress ? '<span class=kaddr>klass ' + hexLow(c.klassAddress) + '</span>' : '') + '</div>';

    h += '<div class=sub>常量池 ' + cpN + ' 项' +
      (cpN > cp.length ? '<span class=none>（帧只给了其中 ' + cp.length + ' 项，余下没被本动画引用）</span>' : '') +
      (refs.length ? ' · 本方法引用 <b>#' + refs.slice(0, 8).map(esc).join(' #') + '</b>' + (refs.length > 8 ? ' …' : '') : ' · 本帧没有 cp 引用') +
      (cpRef ? ' · <b class=hit>当前 #' + esc(cpRef) + '</b>' : '') + '（unresolved→resolved 加 ⟲）</div>';
    if (!cp.length) h += '<div class=none>帧未给这一项的常量池内容</div>';
    for (i = 0; i < cp.length; i++) {
      var e = cp[i], here = refs.indexOf(String(e.idx)) >= 0;
      var isRef = cpRef !== null && cpRef === String(e.idx);
      var wasUnres = JVM.player.animate(state, prev) && justResolved(prev, c.name, e);
      h += '<div class="cpitem' + (isRef ? ' cur' : here ? ' used' : '') + (wasUnres ? ' res' : '') + '">' +
        '<span class=cidx>#' + e.idx + '</span><span class=ckind>' + esc(e.kind || '—') + '</span>' +
        '<span class=cval>' + esc(e.text === undefined ? (e.value === undefined ? '—' : String(e.value)) : e.text) + '</span>' +
        '<span class=cst>' + (e.state ? esc(e.state) : '—') + (wasUnres ? ' ⟲' : '') + '</span>' +
        (e.resolvedTo ? '<span class=crto>→ ' + esc(e.resolvedTo) + '</span>' : '') +
        (e.note ? '<span class=cnote>' + esc(e.note) + '</span>' : '') + '</div>';
    }

    if (c.fields && c.fields.length) {
      h += '<div class=sub>字段表 ' + c.fields.length + ' 项</div>';
      for (i = 0; i < c.fields.length; i++) {
        var fd = c.fields[i];
        h += '<div class=fld><span class=boff>' + (fd.offset === undefined ? '帧未给偏移' : '@' + fd.offset) + '</span>' +
          '<b>' + esc(fd.name) + '</b><span class=sig>' + esc(fd.sig || '—') + '</span>' +
          '<span class=kflag>' + esc(fd.flags || '') + '</span></div>';
      }
    } else if (c.fieldsCount !== undefined || c.fields === undefined) {
      h += '<div class=sub>字段表 <span class=none>' + (c.fieldsCount === 0 ? '0 项（帧未逐个给值）' : '帧未逐个给值') + '</span></div>';
    }

    var ms = c.methods || [];
    h += '<div class=sub>方法表 ' + (ms.length ? ms.length : (c.methodsCount === undefined ? '—' : c.methodsCount)) + ' 项（native 画成空框）</div>';
    for (i = 0; i < ms.length; i++) {
      var m = ms[i], nat = m.codeLen === null || m.codeLen === undefined;
      h += '<div class="mm' + (nat ? ' nomethod' : '') + '"><b>' + esc(m.name) + '</b><span class=desc>' + esc(m.desc || '') + '</span>' +
        '<span class=kflag>' + esc(m.flags || '') + '</span>' +
        (nat ? '<span class=nocode>无 Code 属性</span>' : '<span class=clen>code_length=' + m.codeLen + '</span>') +
        (m.maxStack !== undefined && m.maxStack !== null ? '<span class=clen>max_stack ' + m.maxStack + ' · max_locals ' + m.maxLocals + '</span>' : '') +
        (m.vtableSlot !== undefined ? '<span class=vix>vtable[' + esc(m.vtableSlot) + ']</span>' : '') +
        (m.entryPoint ? '<span class=ep>本地入口 ' + esc(m.entryPoint) + '</span>' : '') +
        (m.bound ? '<span class=ep>' + esc(m.bound) + '</span>' : '') +
        (m.binding ? '<span class=ep>候选符号 ' + esc(m.binding) + '</span>' : '') + '</div>';
    }
    if (!ms.length && c.methodsCount) h += '<div class=none>帧未给方法表内容（' + c.methodsCount + ' 项）</div>';

    h += vtableBox(state, c);
    h += itableBox(state, c);
    if (state.pc && state.pc.dispatch) h += dispatchBox(state);
    return h;
  }

  function justResolved(prev, clsName, e) {
    if (e.state !== 'resolved') return false;
    var pc = prev.mt.classes, i, j;
    for (i = 0; i < pc.length; i++) {
      if (pc[i].name !== clsName) continue;
      var cp = pc[i].cp || [];
      for (j = 0; j < cp.length; j++) if (String(cp[j].idx) === String(e.idx)) return cp[j].state !== 'resolved';
      return true;
    }
    return false;
  }

  // 槽位数组：self = 声明这个槽的类，target = 实际落进去的 Method*；覆写关系用同一条色带。
  function vtableBox(state, c) {
    var vt = c.vtable || [];
    if (!vt.length) return '<div class=sub>vtable <span class=none>本步未展开虚方法表</span></div>';
    var vix = state.pc && state.pc.vtableSlot;
    var colors = {}, pal = ['c1', 'c2', 'c3', 'c4'], n = 0, i;
    for (i = 0; i < vt.length; i++) if (!colors[vt[i].self]) colors[vt[i].self] = pal[(n++) % 4];
    var h = '<div class=sub>vtable ' + vt.length + ' 个示意槽（名称 → Method*' +
      (vix !== undefined && vix !== null ? ' · <b>本帧分派槽 ' + esc(vix) + '</b>' : '') + '）</div><div class=vgrid>';
    for (i = 0; i < vt.length; i++) {
      var v = vt[i], over = v.target && String(v.target).indexOf(String(v.self)) !== 0;
      h += '<div class="vslot' + (over ? ' ov' : '') + (v.abstract ? ' abs' : '') + ' ' + colors[v.self] +
        (vix === v.slot ? ' hit' : '') + '"><span class=vno>' + esc(v.slot) + '</span>' +
        '<span class=vself>' + esc(shortCls(v.self) + '.' + v.m) + '</span>' +
        '<span class=varrow>' + (v.target ? '→' : '·') + '</span>' +
        '<span class=vtag>' + esc(v.target ? v.target : (v.abstract ? 'abstract 入口' : '未覆写')) + '</span>' +
        (v.miranda ? '<span class=vix>miranda</span>' : '') + '</div>';
    }
    return h + '</div>';
  }

  function itableBox(state, c) {
    var it = c.itable || [];
    if (!it.length) return '';
    var h = '<div class=sub>itable ' + it.length + ' 槽</div><div class=vgrid>';
    for (var i = 0; i < it.length; i++) {
      var v = it[i];
      h += '<div class="vslot itable-slot"><span class=vno>' + v.offset + '</span>' +
        '<span class=vself>' + esc(shortCls(v.iface) + '.' + v.m) + '</span><span class=varrow>→</span>' +
        '<span class=vtag>' + esc(v.target || '—') + '</span></div>';
    }
    return h + '</div>';
  }

  function dispatchBox(state) {
    var p = state.pc, h = '<div class=dispatch><div class=sub>同一调用点的两次分派（帧给的并排数据）</div>' +
      '<div class=dhead>' + esc(p.dispatch || '') + '</div><div class=dcols>';
    (p.targets || []).forEach(function (t) { h += '<div class=dcol>' + esc(t) + '</div>'; });
    return h + '</div>';
  }

  // JNIEnv->functions：帧里 pc.table 给 {index,name,byteOffset}，名字表在 facts.jniTable。
  function envTable(state) {
    var F = JVM.FACTS || {}, T = F.jniTable, t = state.pc.table;
    if (!T || !T.list) return '<div class=sub>JNIEnv 函数表 <span class=none>facts.jniTable 未就绪</span></div>';
    var lo = Math.max(0, t.index - 3), hi = Math.min(T.list.length - 1, t.index + 3), h =
      '<div class=sub>JNIEnv->functions 表（' + T.list.length + ' 项 · 本帧第 <b>' + t.index +
      '</b> 项 ' + esc(t.name || '') + (t.byteOffset !== undefined ? ' · 偏移 ' + t.byteOffset + 'B' : '') + '）</div>';
    for (var i = lo; i <= hi; i++) {
      var e = T.list[i];
      h += '<div class="ji' + (i === t.index ? ' hit' : '') + '"><span class=vno>' + i + '</span><span class=jn>' + esc(e.name) + '</span>' +
        (t.usedInThisCall && i === t.index ? '<span class=ep>本次调用真的跳进来</span>' : '') + '</div>';
    }
    return h;
  }
})();
