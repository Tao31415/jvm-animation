// 左栏双列代码（Java ↔ 字节码）+ NOTE（spec:ui §四）
//
// 两列的同步只允许查 sources.js 的 lineToBci / bciToLine 表（spec:impl §5.1）；本文件不估行号。

(function () {
  'use strict';
  var JVM = window.JVM = window.JVM || {};

  var JAVA_WINDOW = 8;
  var BYTE_WINDOW = 10;

  function esc(t) {
    return String(t === undefined || t === null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function shortCls(c) { return String(c || '').replace(/\//g, '.'); }

  var KW = /^(public|private|protected|static|final|abstract|class|interface|extends|implements|return|new|void|int|double|boolean|char|byte|short|long|float|this|super|if|else|for|while|do|switch|case|break|continue|throws|throw|try|catch|finally|synchronized|native|volatile|transient|instanceof|null|true|false|struct|const|unsigned|sizeof|extern|include)$/;
  var TY = /^[A-Z][A-Za-z0-9_$]*$/;
  var NUM = /^(0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?[fFdD]?L?)$/;
  var TOK = /("[^"]*"|'[^']*')|(\/\/.*$)|(#[0-9]+|[A-Za-z_$][\w$]*)|(\b\d[\w.]*\b)/g;

  function color(text) {
    var out = '', last = 0, m;
    TOK.lastIndex = 0;
    while ((m = TOK.exec(text))) {
      out += esc(text.slice(last, m.index));
      if (m[1] !== undefined) out += '<span class=st>' + esc(m[1]) + '</span>';
      else if (m[2] !== undefined) out += '<span class=cm>' + esc(m[2]) + '</span>';
      else if (m[3] !== undefined && /^#/.test(m[3])) out += '<span class=cp>' + esc(m[3]) + '</span>';
      else if (m[3] !== undefined && KW.test(m[3])) out += '<span class=kw>' + esc(m[3]) + '</span>';
      else if (m[3] !== undefined && TY.test(m[3])) out += '<span class=ty>' + esc(m[3]) + '</span>';
      else if (m[3] !== undefined) out += esc(m[3]);
      else if (m[4] !== undefined && NUM.test(m[4])) out += '<span class=nu>' + esc(m[4]) + '</span>';
      else out += esc(m[4]);
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  function sources() { return window.JVM_SOURCES || {}; }

  function entryOf(src) {
    var S = sources();
    var key = src.file || (src.cls ? JVM.fileOf(src.cls) : null);
    var e = key && S[key];
    if (!e) return null;
    if (e.classFile && e.classFile.name === src.cls) return e;
    if (e.classes && e.classes[src.cls]) return e.classes[src.cls];
    return e;
  }

  function resolve(state) {
    var src = state.src || {};
    var out = { kind: src.kind || 'os', cls: src.cls, file: src.file || null, line: src.line || null,
                bci: (src.bci === undefined ? null : src.bci), method: src.method || null, error: null, entry: null, M: null, note: src.note || null };
    if (src.kind === 'native' && src.symbolOnly) {
      out.lang = 'symbol';
      return out;
    }
    if (src.kind === 'java' || src.kind === 'byte' || src.kind === 'native' || (src.file && /\.c$/.test(src.file))) {
      out.entry = entryOf(src);
      if (!out.entry) {
        out.error = '?? 源码缺失 ' + (src.cls || src.file || '?') + '（sources.js 未就绪或类名漂移）';
        return out;
      }
      out.file = out.entry._key || src.file || JVM.fileOf(src.cls);
      out.lang = out.entry.kind === 'c' ? 'c' : (out.entry.kind === 'library' ? 'library' : 'java');
      var fm = JVM.findMethod(out.entry, src.method);
      out.M = fm.method;
      if (fm.ambiguous) {
        out.error = '?? 重载歧义 ' + src.cls + '::' + src.method + ' —— 候选 ' + fm.keys.join(' / ') + '，帧里必须写 name:descriptor';
        return out;
      }
      if (out.kind === 'byte') {
        if (!out.M || !out.M.bciToLine || out.M.bciToLine[src.bci] === undefined ||
            !out.M.instrs.some(function (i) { return i.bci === src.bci; })) { out.error = '?? <missing bytecode row> ' + src.cls + '::' + src.method + ' bci ' + src.bci; return out; }
        out.line = out.M.bciToLine[src.bci] === undefined ? null : out.M.bciToLine[src.bci];
      } else if (out.M && out.M.lineToBci && out.line !== null) {
        out.bciRange = out.M.lineToBci[out.line] || null;
      }
    }
    return out;
  }

  // state.mt.classes 里的当前类：给"无源码"灰态补 javap 头部（面板不查表，只读 state）。
  function stateClass(state, name) {
    var cs = (state.mt && state.mt.classes) || [], i;
    for (i = 0; i < cs.length; i++) if (cs[i].name === name || shortCls(cs[i].name) === name) return cs[i];
    return null;
  }

  function javaHead(state, r) {
    var cf = r.entry && r.entry.classFile;
    var sc = stateClass(state, r.cls);
    var bits = [];
    if (cf) bits.push('access_flags=' + cf.access + '（' + (cf.name || '') + '）', 'major=' + cf.major + ' minor=' + cf.minor,
      'this_class=#' + cf.thisClass, 'super_class=#' + cf.superClass,
      'fields_count=' + cf.fieldsCount, 'methods_count=' + cf.methodsCount, 'attributes_count=' + cf.attributesCount);
    if (sc) {
      if (sc.flags) bits.push('flags ' + sc.flags);
      if (sc.superName) bits.push('super ' + shortCls(sc.superName));
      if (sc.interfaces && sc.interfaces.length) bits.push('interfaces ' + sc.interfaces.join(' / '));
    }
    if (r.method) bits.push('方法 ' + r.method);
    if (!bits.length) return '';
    return '<div class="row head">── javap -v 头部 ── ' + esc(bits.join(' · ')) + ' ──</div>';
  }

  function javaRows(state, r) {
    var S = r.entry || sources()[r.file];
    if (!S || !S.lines || !S.lines.length) {
      if (r.lang === 'symbol') {
        return '<div class="row head">调用关系 · ' + esc(r.cls) + '</div><div class="row note-line">' +
          esc(r.note) + '</div><div class="row note-line">' + esc(state.pc && state.pc.sym) + '</div>';
      }
      var what = r.kind === 'cpp' ? 'HotSpot C++ 源码不在演示范围内（帧给的是文件名与函数）' :
        r.kind === 'os' ? '本帧不指向任何源码：内核/ELF/系统调用视角' :
        r.lang === 'library' ? '运行时镜像 lib/modules 里的库方法，jar 里没有 .java' :
        '没有 .java 源码';
      var head = '<div class="row nosrc">── 无源码（' + esc(r.cls || r.file || '—') + '）── ' + esc(what) + ' ──</div>';
      if (r.note) head += '<div class="row note-line">' + esc(r.note) + '</div>';
      var pc = state.pc || {};
      if (pc.sym) head += '<div class="row note-line">' + esc(pc.sym) + '</div>';
      if (pc.target) head += '<div class="row note-line">↳ ' + esc(pc.target) + '</div>';
      return head + (r.kind === 'java' || r.kind === 'byte' ? javaHead(state, r) : '');
    }
    var first = S.firstLine || 1, lines = S.lines;
    var cur = r.line || first;
    var from = Math.max(first, cur - JAVA_WINDOW);
    var to = Math.min(first + lines.length - 1, cur + JAVA_WINDOW);
    var html = '', i;
    for (i = from; i <= to; i++) {
      var text = lines[i - first];
      if (text === undefined) text = '';
      var cls = 'row';
      if (i === cur) cls += ' cur';
      html += '<div class="' + cls + '"><span class=ln>' + i + '</span>' + color(text) + '</div>';
    }
    return html;
  }

  function byteRows(state, r) {
    var M = r.M;
    if (!M || !M.instrs) {
      var note = r.lang === 'symbol' ? '符号视图 · ' + state.cite : r.kind === 'byte' ? '?? <missing bytecode row>：sources.js 里查不到这个方法的 LineNumberTable' :
        r.kind === 'native' ? '── native 方法：方法表里没有 Code 属性，跑的是 .so 里的机器码 ──' :
        '── 本帧不指向字节码（左列是 C/HotSpot/OS 视角）──';
      return '<div class="row nosrc">' + esc(note) + '</div>';
    }
    if (!M.instrs.length) {
      return '<div class="row nosrc">（' + esc(M.native ? 'ACC_NATIVE：方法表里没有 Code 属性' :
        M.abstract ? 'ACC_ABSTRACT：方法表里没有 Code 属性（vtable 槽里是抽象入口）' : 'Code 属性长度为 0') + '）</div>';
    }
    var at = -1, i;
    for (i = 0; i < M.instrs.length; i++) if (M.instrs[i].bci === r.bci) at = i;
    if (at < 0 && r.line !== null) for (i = 0; i < M.instrs.length; i++) if (M.instrs[i].line === r.line) { at = i; break; }
    if (at < 0) at = 0;
    var from = Math.max(0, at - BYTE_WINDOW), to = Math.min(M.instrs.length - 1, at + BYTE_WINDOW);
    var html = '';
    for (i = from; i <= to; i++) {
      var ins = M.instrs[i];
      var cls = 'row';
      if (i === at) cls += ' cur';
      else if (r.line !== null && ins.line === r.line) cls += ' range';   // 同一 Java 行的整段 bci
      var txt = String(ins.text || (ins.op + (ins.operand ? ' ' + ins.operand : '')));
      txt = txt.replace(/^\s*\d+:\s*/, '');                                // 行号列已有 bci，不重复画
      html += '<div class="' + cls + '"><span class=ln>' + ins.bci + '</span>' + color(txt) +
        (ins.line ? '<em class=src-line>  :  line ' + ins.line + '</em>' : '') + '</div>';
    }
    return html;
  }

  // 跨帧跳变：只比 prev 与 state 的 pc，且必须是连着的下一步（倒放/跳步时不画，见回报）。
  function jumpInfo(state, prev) {
    if (!prev || prev.no !== state.no - 1 || !prev.pc || !state.pc) return null;
    var a = prev.pc, b = state.pc;
    if (a.klass === b.klass && a.method === b.method) return null;
    if (!a.klass || !b.klass) return null;
    var op = (prev.src && prev.src.expect) || (a.cpRef ? 'cp ' + a.cpRef : '') || '指令';
    var back = /return/.test(op);
    return { from: prev.no, op: op, cp: a.cpRef || '', back: back,
             txt: shortCls(b.klass) + '.' + b.method };
  }

  function crumb(state, r) {
    var t = JVM.statusHelpers.curThread(state);
    var f = t && t.frames ? t.frames : [];
    var bits = [], i;
    for (i = f.length - 1; i >= 0; i--) bits.push(f[i].klass + '.' + f[i].method + '(' + (f[i].bci === null || f[i].bci === undefined ? 'native' : f[i].bci) + ')');
    if (!bits.length) bits.push(r.cls ? r.cls + (r.method ? '.' + r.method : '') : (state.pc && state.pc.sym) || '（还没有 Java 帧）');
    return bits;
  }

  // Only two inline formats. All frame text enters the DOM as text nodes.
  function richText(value) {
    var text = String(value || ''), node = document.createDocumentFragment();
    var re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g, m, last = 0;
    while ((m = re.exec(text))) {
      node.append(text.slice(last, m.index));
      var item = document.createElement(m[1] ? 'code' : 'strong');
      item.textContent = m[1] || m[2];
      node.appendChild(item);
      last = re.lastIndex;
    }
    node.append(text.slice(last));
    return node;
  }

  function noteOf(state) {
    function row(title, text, cls) {
      var line = el('div', 'nrow' + (cls ? ' ' + cls : ''));
      var label = document.createElement('b');
      label.textContent = title;
      line.append(label, richText(text));
      return line;
    }
    var block = document.createDocumentFragment();
    block.append(row(state.mode || '这一步', state.what), row('下一步', state.next, 'next'));
    var extra = document.createElement('details');
    var summary = document.createElement('summary');
    summary.textContent = '原理与出处 · ' + (state.tag === 'verified' ? '实测' : state.tag === 'demo' ? '演示时序' : '推演') +
      ' · ' + (state.layer === 'jvms' ? 'JVMS 概念层' : state.layer === 'os' ? 'OS 视角' : 'HotSpot 实现层');
    extra.appendChild(summary);
    if (state.why) extra.appendChild(row('为什么', state.why));
    extra.appendChild(row('出处', state.cite, 'cite'));
    block.appendChild(extra);
    var ev = el('button', 'evjump', '查看取证 E');
    ev.type = 'button';
    ev.addEventListener('click', function () { if (!JVM.ui.term.drawer) JVM.ui.term.toggle(); });
    block.appendChild(ev);
    return block;
  }

  // A sticky header can wrap as the column shrinks. Keep the active line
  // visible unless the reader has scrolled away since the last step.
  var autoTop = new WeakMap();
  function positionRow(col, reset) {
    if (reset) col.scrollLeft = 0;
    if (!reset && !col.clientHeight) return;
    var limit = col.scrollHeight - col.clientHeight;
    if (!reset && Math.abs(col.scrollTop - Math.min(autoTop.get(col) || 0, limit)) > 1) return;
    var cur = col.querySelector('.row.cur');
    if (!cur || !col.clientHeight) {
      col.scrollTop = 0;
    } else {
      var head = col.querySelector('.colhead').offsetHeight;
      var y = cur.offsetTop - col.scrollTop;
      if (reset || y < head || y + cur.offsetHeight > col.clientHeight) {
        col.scrollTop = cur.offsetTop - Math.max(head, col.clientHeight / 2);
      }
    }
    autoTop.set(col, col.scrollTop);
  }

  JVM.ui = JVM.ui || {};
  JVM.ui.code = {
    mode: 'side',
    el: null, noteEl: null, crumbEl: null, switchEl: null,

    mount: function (els) {
      this.el = els.code;
      this.noteEl = els.note;
      var bar = document.createElement('div');
      bar.className = 'colswitch';
      bar.innerHTML = '<span class=cslug>列显隐</span>';
      var self = this;
      this.switchEl = bar;
      [['side', '并排'], ['java', '只看 Java'], ['byte', '只看字节码']].forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn mini' + (p[0] === self.mode ? ' on' : '');
        b.textContent = p[1];
        b.setAttribute('data-mode', p[0]);
        b.addEventListener('click', function () {
          self.mode = p[0];
          [].forEach.call(bar.querySelectorAll('[data-mode]'), function (c) {
            c.className = 'btn mini' + (c.getAttribute('data-mode') === self.mode ? ' on' : '');
          });
          self.render(JVM.state, null);
        });
        bar.appendChild(b);
      });
      this.crumbEl = el('div', 'crumb');
      els.code.appendChild(this.crumbEl);
      this.cols = el('div', 'codelayout-2col');
      this.javaCol = el('div', 'col java');
      this.byteCol = el('div', 'col byte');
      this.cols.appendChild(this.javaCol);
      this.cols.appendChild(this.byteCol);
      els.code.appendChild(this.cols);
      if (window.ResizeObserver) {
        this.observer = new ResizeObserver(function (entries) {
          entries.forEach(function (entry) { positionRow(entry.target, false); });
        });
        this.observer.observe(this.javaCol);
        this.observer.observe(this.byteCol);
      }
    },

    render: function (state, prev) {
      if (!this.cols) return;
      var r = resolve(state);
      var jp = jumpInfo(state, prev);
      var bits = crumb(state, r), i;
      var crumbHtml = '';
      for (i = 0; i < bits.length; i++) {
        crumbHtml += '<button type=button class=cseg data-f=' + i + '>' + esc(bits[i]) + '</button>' +
          (i < bits.length - 1 ? '<span class=carrow>→</span>' : '');
      }
      this.crumbEl.innerHTML = '<span class=clabel>栈 / 面包屑</span>' + crumbHtml +
        (r.error ? ' <span class=err>' + esc(r.error) + '</span>' : '') +
        '<span class=cfile>' + esc(srcFileLabel(state, r)) + '</span>';
      var self = this;
      [].forEach.call(this.crumbEl.querySelectorAll('.cseg'), function (b) {
        b.addEventListener('click', function () {
          var idx = parseInt(b.getAttribute('data-f'), 10);
          var t = JVM.statusHelpers.curThread(state);
          var f = t && t.frames ? t.frames[t.frames.length - 1 - idx] : null;
          if (!f) return;
          JVM.ui.jvm.openFrames[t.tid + '#' + f.klass + '.' + f.method + '#' + (t.frames.length - 1 - idx)] = true;
          JVM.ui.jvm.focusTid = t.tid;
          JVM.ui.tabs.show('jvm');
          JVM.ui.jvm.render(state, null);
        });
      });

      this.javaCol.innerHTML = colHead(r, 'left') + (jp ? jumpLine(jp) : '') + javaRows(state, r);
      this.byteCol.innerHTML = colHead(r, 'right') + byteRows(state, r);
      this.cols.className = 'codelayout-2col' + (this.mode === 'java' ? ' only-java' : this.mode === 'byte' ? ' only-byte' : '');
      if (this.noteNo !== state.no) {
        var expanded = this.noteEl.querySelector('details[open]');
        this.noteEl.replaceChildren(noteOf(state));
        this.noteEl.querySelector('details').open = !!expanded;
        this.noteEl.scrollTop = 0;
        this.noteNo = state.no;
      }
      if (!prev || prev.no !== state.no) {
        positionRow(this.javaCol, true);
        positionRow(this.byteCol, true);
      }
    }
  };

  function srcFileLabel(state, r) {
    var S = state.src || {};
    var kind = { java: 'Java 源码', byte: '字节码', cpp: 'HotSpot C++', os: 'OS / ELF', native: 'JNI native', c: 'C 源码' }[r.kind] || r.kind;
    return kind + ' · ' + (S.cls || '—') + (S.file ? ' · ' + S.file : '') + (r.entry && r.entry.kind === 'library' ? '（运行时镜像）' : '');
  }
  function colHead(r, side) {
    if (side === 'left') {
      var L = r.lang === 'symbol' ? '函数符号' : r.lang === 'c' ? 'C 源码 ' : r.lang === 'library' ? '库（无 .java）' : 'Java 源码';
      return '<div class=colhead>' + esc(L) + ' <em>' + esc(r.file || r.cls || '—') + (r.line ? ' 第 ' + r.line + ' 行' : '') + '</em></div>';
    }
    return '<div class=colhead>字节码 <em>' + esc(r.cls || '—') + (r.method ? ' · ' + esc(shortM(r.method)) : '') +
      (r.bci === null || r.bci === undefined ? '' : ' · bci ' + r.bci) + '</em></div>';
  }
  function shortM(m) { return String(m).split(':')[0] + ':' + (String(m).split(':')[1] || ''); }
  function jumpLine(jp) {
    return '<div class="row jump">' + (jp.back ? '↩ 由步 ' : '↓ 由步 ') + jp.from + ' 的 ' + esc(jp.op) +
      (jp.cp ? ' ' + esc(jp.cp) : '') + (jp.back ? ' 弹栈回到 ' : ' 进入 ') + esc(jp.txt) + '</div>';
  }

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }
})();
