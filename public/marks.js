/* 条文标注：选中条文文字后在浏览器本地记录标注，正文高亮，/marks 汇总。数据存 localStorage，禁用 JS 时隐藏入口。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var KEY = 'law-study-platform.marks.v1';
  var WIN_KEY = 'law-study-platform.mark-window.v1';
  var doc = root.document || null;
  var editor = null;
  var win = null;
  var current = null;
  var saveTimer = null;
  var picker = null;
  var pendingBox = null;
  var editorComposing = false;
  var citeRange = null;
  var citeTimer = null;
  var citeItems = [];
  var citeIndex = -1;
  var citeSeq = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function layoutOf(opts) {
    var coarse = !!(opts && opts.coarse);
    var width = opts && typeof opts.width === 'number' ? opts.width : Infinity;
    return coarse || width <= 760 ? 'fullscreen' : 'floating';
  }

  function currentLayout() {
    var coarse = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
    var width = typeof root.innerWidth === 'number' ? root.innerWidth : Infinity;
    return layoutOf({ coarse: coarse, width: width });
  }

  function load() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(KEY);
      var data = raw ? JSON.parse(raw) : null;
      if (data && data.marks && typeof data.marks === 'object') return data;
    } catch (err) { /* 隐私模式或 file:// 限制时退化为空 */ }
    return { version: 1, marks: {} };
  }

  function save(store) {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(store));
    } catch (err) { /* 同上 */ }
  }

  function put(store, mark) {
    store.marks[mark.id] = mark;
    save(store);
    return mark;
  }

  function remove(store, id) {
    if (!store.marks[id]) return false;
    delete store.marks[id];
    save(store);
    return true;
  }

  // ---------- Markdown 渲染（白名单，先转义再拼标签） ----------

  function inline(s) {
    var t = esc(s);
    t = t.replace(/`([^`]+)`/g, function (_, c) { return '<code>' + c + '</code>'; });
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (all, txt, url) {
      var cite = citeOf(url);
      if (cite) {
        return '<a class="cite" href="' + articleHref(cite.docId, cite.slug) + '" data-cite="' + cite.path +
          '" title="Ctrl / Cmd + 点击在新标签页打开">' + txt + '</a>';
      }
      if (/^https?:\/\//i.test(url)) {
        return '<a href="' + url + '" target="_blank" rel="noopener">' + txt + '</a>';
      }
      return all;
    });
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    return t;
  }

  function mdToHtml(md) {
    var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    var list = null;
    var inCode = false;
    var code = [];

    function closeList() {
      if (list) {
        out.push('</' + list + '>');
        list = null;
      }
    }

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (/^```/.test(line)) {
        if (inCode) {
          out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
          code = [];
          inCode = false;
        } else {
          closeList();
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        code.push(line);
        continue;
      }
      if (!line.trim()) {
        closeList();
        continue;
      }
      var m = line.match(/^(#{1,3})\s+(.*)$/);
      if (m) {
        closeList();
        var level = m[1].length + 1;
        out.push('<h' + level + '>' + inline(m[2]) + '</h' + level + '>');
        continue;
      }
      m = line.match(/^>\s?(.*)$/);
      if (m) {
        closeList();
        out.push('<blockquote>' + inline(m[1]) + '</blockquote>');
        continue;
      }
      m = line.match(/^\s*[-*]\s+(.*)$/);
      if (m) {
        if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + inline(m[1]) + '</li>');
        continue;
      }
      m = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (m) {
        if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + inline(m[1]) + '</li>');
        continue;
      }
      closeList();
      out.push('<p>' + inline(line) + '</p>');
    }
    if (inCode) out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
    closeList();
    return out.join('');
  }

  // ---------- 编辑器 HTML -> Markdown ----------

  function inlineMd(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1) return '';
    var tag = node.tagName.toLowerCase();
    var inner = Array.prototype.map.call(node.childNodes, inlineMd).join('');
    if (tag === 'strong' || tag === 'b') return '**' + inner + '**';
    if (tag === 'em' || tag === 'i') return '*' + inner + '*';
    if (tag === 'code') return '`' + inner + '`';
    if (tag === 'a') return '[' + inner + '](' + (node.getAttribute('data-cite') || node.getAttribute('href') || '') + ')';
    if (tag === 'br') return '\n';
    return inner;
  }

  var INLINE_TAGS = { a: 1, strong: 1, b: 1, em: 1, i: 1, code: 1, span: 1, br: 1 };

  function serialize(container) {
    var out = [];
    Array.prototype.forEach.call(container.childNodes, function (node) {
      if (node.nodeType === 3) {
        var t = node.nodeValue.trim();
        if (t) out.push(inlineMd(node));
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = node.tagName.toLowerCase();
      if (INLINE_TAGS[tag]) {
        out.push(inlineMd(node));
        return;
      }
      var inner = Array.prototype.map.call(node.childNodes, inlineMd).join('').trim();
      if (!inner && tag !== 'br') return;
      if (tag === 'h1') out.push('# ' + inner);
      else if (tag === 'h2') out.push('## ' + inner);
      else if (tag === 'h3') out.push('### ' + inner);
      else if (tag === 'blockquote') out.push('> ' + inner);
      else if (tag === 'pre') out.push('```\n' + node.textContent.replace(/\n+$/, '') + '\n```');
      else if (tag === 'ul' || tag === 'ol') {
        var i = 0;
        Array.prototype.forEach.call(node.querySelectorAll('li'), function (li) {
          i += 1;
          var item = Array.prototype.map.call(li.childNodes, inlineMd).join('').trim();
          if (item) out.push((tag === 'ol' ? i + '. ' : '- ') + item);
        });
      } else out.push(inner);
    });
    return out.join('\n\n');
  }

  // ---------- 定位 ----------

  function resolveAnchor(text, mark) {
    var quote = String(mark.quote || '');
    if (!quote) return null;
    if (typeof mark.start === 'number' && text.slice(mark.start, mark.start + quote.length) === quote) {
      return { start: mark.start, end: mark.start + quote.length };
    }
    var at = -1;
    if (mark.prefix) at = text.indexOf(mark.prefix + quote);
    if (at >= 0) {
      var s = at + mark.prefix.length;
      return { start: s, end: s + quote.length };
    }
    at = text.indexOf(quote);
    if (at >= 0) return { start: at, end: at + quote.length };
    return null;
  }

  function anchorRanges(text, mark) {
    var segs = mark.segments && mark.segments.length ? mark.segments : [mark];
    var out = [];
    segs.forEach(function (s) {
      var hit = resolveAnchor(text, s);
      if (hit) out.push(hit);
    });
    return out;
  }

  function mergeSpans(spans) {
    spans.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var merged = [];
    spans.forEach(function (s) {
      var last = merged[merged.length - 1];
      if (last && s.start < last.end) {
        last.end = Math.max(last.end, s.end);
        if (last.ids.indexOf(s.ids[0]) < 0) last.ids.push(s.ids[0]);
      } else {
        merged.push({ start: s.start, end: s.end, ids: s.ids.slice() });
      }
    });
    return merged;
  }

  function applyHighlights(el, marks) {
    var paras = Array.prototype.slice.call(el.querySelectorAll('p.para'));
    if (!paras.length) return;
    var text = paras.map(function (p) { return p.textContent; }).join('');
    var spans = [];
    marks.forEach(function (m) {
      anchorRanges(text, m).forEach(function (hit) {
        spans.push({ start: hit.start, end: hit.end, ids: [m.id] });
      });
    });
    var merged = mergeSpans(spans);
    var lineStart = 0;
    paras.forEach(function (p) {
      var pt = p.textContent;
      var lineEnd = lineStart + pt.length;
      var local = merged.filter(function (s) { return s.end > lineStart && s.start < lineEnd; });
      var out = '';
      var pos = 0;
      local.forEach(function (s) {
        var a = Math.max(0, s.start - lineStart);
        var b = Math.min(pt.length, s.end - lineStart);
        if (b <= pos) return;
        a = Math.max(a, pos);
        out += esc(pt.slice(pos, a));
        out += '<mark class="user-mark" data-mark-id="' + s.ids[0] + '" data-mark-ids="' + s.ids.join(',') + '">' + esc(pt.slice(a, b)) + '</mark>';
        pos = b;
      });
      out += esc(pt.slice(pos));
      p.innerHTML = out;
      lineStart = lineEnd;
    });
  }

  // ---------- 汇总 ----------

  function groupMarks(store) {
    var by = {};
    Object.keys(store.marks).forEach(function (id) {
      var m = store.marks[id];
      var key = m.articleId || (m.docId + ':' + m.number);
      var row = by[key];
      if (!row) {
        row = by[key] = { articleId: key, docId: m.docId, law: m.law, number: m.number, slug: m.slug, category: m.category, count: 0, updatedAt: 0 };
      } else {
        ['docId', 'law', 'number', 'slug', 'category'].forEach(function (field) {
          if (!row[field] && m[field]) row[field] = m[field];
        });
      }
      row.count += 1;
      row.updatedAt = Math.max(row.updatedAt, m.updatedAt || 0);
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }

  // 删除拿不到条文链接的记录（早期版本或异常状态留下的空壳）。
  function pruneMarks(store) {
    var removed = 0;
    Object.keys(store.marks).forEach(function (id) {
      var m = store.marks[id];
      if (!m || !m.docId || !m.slug) {
        delete store.marks[id];
        removed += 1;
      }
    });
    if (removed) save(store);
    return removed;
  }

  function sortMarks(rows, mode) {
    var list = rows.slice();
    list.sort(function (a, b) {
      if (mode === 'recent') {
        if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
        return b.count - a.count || String(a.law).localeCompare(String(b.law), 'zh');
      }
      return b.count - a.count || String(a.law).localeCompare(String(b.law), 'zh') || String(a.number).localeCompare(String(b.number), 'zh');
    });
    return list;
  }

  // ---------- 链接 ----------

  function articleHref(docId, slug) {
    var path = '/d/' + encodeURIComponent(docId) + '/' + encodeURIComponent(slug);
    if (root.__DSH_PORTABLE) return '#' + path;
    var base = doc && doc.body && doc.body.dataset ? doc.body.dataset.base || '' : '';
    return base + path;
  }

  function citeOf(url) {
    var m = String(url || '').match(/^#?(?:\/[A-Za-z0-9_.-]+)*\/d\/([A-Za-z0-9_-]+)\/(\d+(?:-\d+)?)$/);
    if (!m) return null;
    return { docId: m[1], slug: m[2], path: '/d/' + m[1] + '/' + m[2] };
  }

  // ---------- 编辑窗口 ----------

  function geometry() {
    if (currentLayout() === 'fullscreen') return null;
    try {
      var raw = root.localStorage && root.localStorage.getItem(WIN_KEY);
      var g = raw ? JSON.parse(raw) : null;
      if (g && typeof g.width === 'number') return g;
    } catch (err) { /* ignore */ }
    return null;
  }

  function saveGeometry() {
    if (!win || currentLayout() === 'fullscreen') return;
    try {
      root.localStorage.setItem(WIN_KEY, JSON.stringify({
        left: win.offsetLeft, top: win.offsetTop, width: win.offsetWidth, height: win.offsetHeight,
      }));
    } catch (err) { /* ignore */ }
  }

  function ensurePicker() {
    if (picker && picker.isConnected) return picker;
    picker = doc.createElement('button');
    picker.type = 'button';
    picker.className = 'mark-pick';
    picker.hidden = true;
    picker.textContent = '标注';
    picker.setAttribute('aria-label', '给选中的文字添加标注');
    picker.addEventListener('click', function (e) {
      e.preventDefault();
      createMarkFromSelection();
    });
    doc.body.appendChild(picker);
    return picker;
  }

  function placePicker() {
    if (!picker) return;
    if (!pendingBox) { picker.hidden = true; return; }
    var top = pendingBox.top - root.scrollY;
    var bottom = pendingBox.bottom - root.scrollY;
    if (bottom < 0 || top > root.innerHeight) { picker.hidden = true; return; }
    var y = Math.min(Math.max(8, bottom + 10), root.innerHeight - 46);
    picker.style.top = Math.round(y) + 'px';
    picker.style.left = Math.round((pendingBox.left + pendingBox.right) / 2) + 'px';
    picker.hidden = false;
  }

  function hidePicker() {
    if (picker) picker.hidden = true;
  }

  function ensureWindow() {
    if (win && win.isConnected) return;
    win = null;
    win = doc.createElement('div');
    win.className = 'mark-window';
    win.hidden = true;
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-label', '条文标注');
    win.setAttribute('aria-modal', 'false');
    win.innerHTML = [
      '<div class="mark-win-head" data-mark-drag>',
      '<span class="mark-win-title">标注</span>',
      '<span class="mark-win-hint">拖动标题栏移动 · 右下角缩放</span>',
      '<button type="button" class="mark-close" aria-label="关闭">×</button>',
      '</div>',
      '<div class="mark-toolbar" role="toolbar" aria-label="排版工具">',
      '<button type="button" class="mark-tool" data-cmd="bold" title="粗体">B</button>',
      '<button type="button" class="mark-tool" data-cmd="italic" title="斜体"><i>I</i></button>',
      '<button type="button" class="mark-tool" data-cmd="h2" title="标题">H</button>',
      '<button type="button" class="mark-tool" data-cmd="ul" title="无序列表">•</button>',
      '<button type="button" class="mark-tool" data-cmd="ol" title="有序列表">1.</button>',
      '<button type="button" class="mark-tool" data-cmd="quote" title="引用">❝</button>',
      '<button type="button" class="mark-tool" data-cmd="code" title="行内代码">&lt;/&gt;</button>',
      '<button type="button" class="mark-tool" data-cmd="pre" title="代码块">{ }</button>',
      '<button type="button" class="mark-tool" data-cmd="link" title="链接 / 取消链接">↗</button>',
      '<button type="button" class="mark-tool" data-cmd="cite" title="引用条文">§</button>',
      '<span class="mark-tool-sep"></span>',
      '<button type="button" class="mark-tool" data-cmd="undo" title="撤销">↶</button>',
      '<button type="button" class="mark-tool" data-cmd="redo" title="重做">↷</button>',
      '</div>',
      '<div class="mark-cite" hidden>',
      '<div class="mark-cite-head">',
      '<input type="search" class="mark-cite-input" placeholder="搜条文，如“违约金”“585”" aria-label="检索要引用的条文">',
      '<button type="button" class="mark-cite-close" title="关闭引用" aria-label="关闭引用">×</button>',
      '</div>',
      '<ul class="mark-cite-list" role="listbox" aria-label="检索结果"></ul>',
      '<p class="mark-cite-empty" hidden></p>',
      '</div>',
      '<div class="mark-editor" contenteditable="true" data-placeholder="写点什么……" aria-label="标注内容"></div>',
      '<div class="mark-win-foot"><span class="mark-status" data-mark-status></span>',
      '<button type="button" class="mark-delete" data-mark-delete>删除标注</button></div>',
    ].join('');
    doc.body.appendChild(win);
    editor = win.querySelector('.mark-editor');

    win.addEventListener('focusin', function () { win.classList.add('is-focused'); });
    win.addEventListener('focusout', function () {
      root.setTimeout(function () {
        if (win && !win.contains(doc.activeElement)) win.classList.remove('is-focused');
      }, 0);
    });
    win.querySelector('.mark-close').addEventListener('click', closeEditor);
    win.querySelector('[data-mark-delete]').addEventListener('click', deleteCurrent);
    editor.addEventListener('input', function () {
      if (editorComposing) return;
      scheduleSave();
      updateTools();
    });
    editor.addEventListener('compositionstart', function () { editorComposing = true; });
    editor.addEventListener('compositionend', function () {
      editorComposing = false;
      scheduleSave();
    });
    editor.addEventListener('keyup', updateTools);
    editor.addEventListener('mouseup', updateTools);
    editor.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
    });
    win.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || !win.classList.contains('is-compact')) return;
      var items = win.querySelectorAll('button, [contenteditable="true"]');
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    win.querySelectorAll('.mark-tool').forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        var cmd = btn.getAttribute('data-cmd');
        if (cmd === 'cite') return;
        runCommand(cmd);
      });
    });

    var citeBtn = win.querySelector('.mark-tool[data-cmd="cite"]');
    if (citeSource()) {
      citeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        openCite();
      });
    } else {
      citeBtn.hidden = true;
    }

    win.querySelector('.mark-cite-close').addEventListener('click', function (e) {
      e.preventDefault();
      closeCite(true);
    });

    var citeInput = win.querySelector('.mark-cite-input');
    citeInput.addEventListener('input', function () {
      var q = citeInput.value.trim();
      if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
      if (!q) { citeSeq += 1; renderCite([], ''); return; }
      citeTimer = root.setTimeout(function () { queryCite(q); }, 150);
    });
    citeInput.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setCiteIndex(citeIndex + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setCiteIndex(citeIndex - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); if (citeIndex >= 0) insertCite(citeItems[citeIndex]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCite(true); }
    });
    win.querySelector('.mark-cite-list').addEventListener('click', function (e) {
      var li = e.target.closest('.mark-cite-item');
      if (!li) return;
      var item = citeItems[Number(li.getAttribute('data-index'))];
      if (item) insertCite(item);
    });

    editor.addEventListener('click', function (e) {
      var link = e.target.closest('a.cite');
      if (!link) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      followCite(link.getAttribute('href'));
    });

    var head = win.querySelector('[data-mark-drag]');
    head.addEventListener('pointerdown', function (e) {
      if (win.classList.contains('is-compact')) return;
      if (e.target.closest('button')) return;
      var startX = e.clientX;
      var startY = e.clientY;
      var left = win.offsetLeft;
      var top = win.offsetTop;
      function move(ev) {
        win.style.left = Math.max(0, Math.min(root.innerWidth - 80, left + ev.clientX - startX)) + 'px';
        win.style.top = Math.max(0, Math.min(root.innerHeight - 40, top + ev.clientY - startY)) + 'px';
      }
      function up() {
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        saveGeometry();
      }
      doc.addEventListener('pointermove', move);
      doc.addEventListener('pointerup', up);
    });

    if (root.ResizeObserver) {
      new root.ResizeObserver(function () { if (win && !win.hidden) saveGeometry(); }).observe(win);
    }
  }

  function runCommand(name) {
    if (!editor) return;
    editor.focus();
    var sel = root.getSelection();
    if (name === 'bold' || name === 'italic' || name === 'undo' || name === 'redo') {
      doc.execCommand(name, false, null);
    } else if (name === 'h2' || name === 'quote' || name === 'pre') {
      var tag = name === 'quote' ? 'blockquote' : name;
      doc.execCommand('formatBlock', false, toggleTarget(blockNode(sel), tag));
    } else if (name === 'ul') {
      doc.execCommand('insertUnorderedList', false, null);
    } else if (name === 'ol') {
      doc.execCommand('insertOrderedList', false, null);
    } else if (name === 'code') {
      toggleInlineCode(sel);
    } else if (name === 'link') {
      var node = blockNode(sel);
      var anchor = node && node.closest ? node.closest('a') : null;
      if (anchor) {
        doc.execCommand('unlink', false, null);
      } else {
        var url = root.prompt('链接地址（http 或 https）', 'https://');
        if (url && /^https?:\/\//i.test(url)) doc.execCommand('createLink', false, url);
      }
    }
    scheduleSave();
    updateTools();
  }

  function blockNode(sel) {
    if (!sel || !sel.rangeCount || !editor) return null;
    var node = sel.getRangeAt(0).startContainer;
    node = node.nodeType === 3 ? node.parentNode : node;
    return node && editor.contains(node) ? node : null;
  }

  function toggleTarget(node, tag) {
    return node && node.closest && node.closest(tag) ? 'p' : tag;
  }

  function toggleInlineCode(sel) {
    var node = blockNode(sel);
    var code = node && node.closest && node.closest('code');
    if (code && !code.closest('pre')) {
      var parent = code.parentNode;
      while (code.firstChild) parent.insertBefore(code.firstChild, code);
      parent.removeChild(code);
      return;
    }
    var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!range || range.collapsed) return;
    var el = doc.createElement('code');
    try { range.surroundContents(el); } catch (err) { /* 跨节点时跳过 */ }
  }

  function toolFlags(node, commandState) {
    var inPre = !!(node && node.closest && node.closest('pre'));
    var closest = function (sel) { return !!(node && node.closest && node.closest(sel)); };
    return {
      bold: !!commandState('bold'),
      italic: !!commandState('italic'),
      ul: !!commandState('insertUnorderedList'),
      ol: !!commandState('insertOrderedList'),
      h2: closest('h2'),
      quote: closest('blockquote'),
      pre: inPre,
      code: !inPre && closest('code'),
      link: closest('a'),
    };
  }

  function updateTools() {
    if (!win || win.hidden || !editor) return;
    var sel = root.getSelection && root.getSelection();
    var node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    var host = node && node.nodeType === 3 ? node.parentNode : node;
    var inside = !!(host && editor.contains(host));
    var flags = inside ? toolFlags(host, function (cmd) {
      try { return doc.queryCommandState(cmd); } catch (err) { return false; }
    }) : {};
    win.querySelectorAll('.mark-tool').forEach(function (btn) {
      var active = !!flags[btn.getAttribute('data-cmd')];
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function scheduleSave() {
    setStatus('正在保存…');
    if (saveTimer) root.clearTimeout(saveTimer);
    saveTimer = root.setTimeout(saveCurrent, 600);
  }

  function setStatus(text) {
    var node = win && win.querySelector('[data-mark-status]');
    if (node) node.textContent = text;
  }

  function saveCurrent() {
    if (!current || !editor) return;
    if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
    var body = serialize(editor).trim();
    var store = load();
    var m = current.mark;
    if (!m.id) {
      m.id = uid();
      m.createdAt = Date.now();
    }
    m.body = body;
    m.updatedAt = Date.now();
    put(store, m);
    current.mark = m;
    setStatus(body ? '已自动保存' : '空标注，仍会高亮');
    refreshPage();
  }

  function deleteCurrent() {
    if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
    if (!current) { if (win) win.hidden = true; lockScroll(false); return; }
    var store = load();
    if (current.mark.id) remove(store, current.mark.id);
    current = null;
    if (win) { win.hidden = true; win.classList.remove('is-focused'); }
    lockScroll(false);
    refreshPage();
  }

  function closeEditor() {
    saveCurrent();
    closeCite(false);
    citeRange = null;
    if (win) win.hidden = true;
    current = null;
    lockScroll(false);
    refreshPage();
  }

  function lockScroll(lock) {
    if (!doc) return;
    doc.documentElement.classList.toggle('is-mark-locked', !!lock);
  }

  function applyLayout() {
    if (!win) return;
    var compact = currentLayout() === 'fullscreen';
    win.classList.toggle('is-compact', compact);
    win.setAttribute('aria-modal', compact ? 'true' : 'false');
    var hint = win.querySelector('.mark-win-hint');
    if (hint) hint.textContent = compact ? '关闭即保存' : '拖动标题栏移动 · 右下角缩放';
    if (compact) {
      win.style.left = '';
      win.style.top = '';
      win.style.width = '';
      win.style.height = '';
      lockScroll(true);
      return;
    }
    var rect = (current && current.rect) || { left: 16, right: 16, top: 90, bottom: 90 };
    var g = geometry();
    win.style.left = Math.max(8, Math.min(root.innerWidth - 320, (g ? g.left : rect.left))) + 'px';
    win.style.top = Math.max(8, Math.min(root.innerHeight - 240, (g ? g.top : rect.bottom + 10))) + 'px';
    win.style.width = (g ? g.width : 380) + 'px';
    win.style.height = (g ? g.height : 280) + 'px';
    lockScroll(false);
  }

  function openEditor(mark, rect) {
    if (current) saveCurrent();
    ensureWindow();
    current = { mark: mark, rect: rect };
    editor.innerHTML = mark.body ? mdToHtml(mark.body) : '';
    setStatus('自动保存');
    hidePicker();
    closeCite(false);
    applyLayout();
    win.hidden = false;
    win.classList.add('is-focused');
    editor.focus();
    updateTools();
  }

  function outsideCiteClick(e) {
    var panel = citePanel();
    if (!panel || panel.hidden) return;
    var target = e.target;
    if (target && target.closest && (target.closest('.mark-cite') || target.closest('.mark-tool[data-cmd="cite"]'))) return;
    closeCite(false);
  }

  function citeSource() {
    if (typeof root.__DSH_CITE === 'function') return root.__DSH_CITE;
    var base = doc && doc.body && doc.body.dataset ? doc.body.dataset.base : '';
    if (base || !root.fetch || !root.Promise) return null;
    return function (q) {
      return root.fetch('/api/suggest?q=' + encodeURIComponent(q), { headers: { accept: 'application/json' } })
        .then(function (res) { return res.ok ? res.json() : null; });
    };
  }

  function citePanel() {
    return win ? win.querySelector('.mark-cite') : null;
  }

  function renderCite(items, q) {
    var panel = citePanel();
    if (!panel) return;
    citeItems = items;
    citeIndex = items.length ? 0 : -1;
    panel.querySelector('.mark-cite-list').innerHTML = items.map(function (item, i) {
      var label = '《' + esc(item.docShortTitle) + '》' + esc(item.displayNumber);
      var snippet = item.snippet ? esc(String(item.snippet).slice(0, 60)) : '';
      return '<li role="option" aria-selected="' + (i === 0 ? 'true' : 'false') + '" class="mark-cite-item' +
        (i === 0 ? ' is-active' : '') + '" data-index="' + i + '">' +
        '<span class="mark-cite-label">' + label + '</span>' +
        (snippet ? '<span class="mark-cite-snippet">' + snippet + '</span>' : '') +
        '</li>';
    }).join('');
    var empty = panel.querySelector('.mark-cite-empty');
    empty.textContent = '没有匹配的条文';
    empty.hidden = !q || !!items.length;
  }

  function setCiteIndex(next) {
    if (!citeItems.length) return;
    citeIndex = (next + citeItems.length) % citeItems.length;
    var list = citePanel().querySelector('.mark-cite-list');
    Array.prototype.forEach.call(list.children, function (li, i) {
      li.classList.toggle('is-active', i === citeIndex);
      li.setAttribute('aria-selected', i === citeIndex ? 'true' : 'false');
    });
  }

  function queryCite(q) {
    var source = citeSource();
    if (!source) return;
    var mine = ++citeSeq;
    var apply = function (data) {
      if (mine !== citeSeq) return;
      var items = data && data.articles
        ? data.articles.filter(function (a) { return a.kind === 'article' && a.slug; })
        : [];
      renderCite(items, q);
    };
    var out;
    try {
      out = source(q);
    } catch (err) {
      apply(null);
      return;
    }
    if (out && typeof out.then === 'function') out.then(apply, function () { apply(null); });
    else apply(out);
  }

  function caretRange() {
    var sel = root.getSelection && root.getSelection();
    if (sel && sel.rangeCount) {
      var live = sel.getRangeAt(0);
      if (editor.contains(live.startContainer) && editor.contains(live.endContainer)) return live.cloneRange();
    }
    var tail = doc.createRange();
    tail.selectNodeContents(editor);
    tail.collapse(false);
    return tail;
  }

  function markCiteActive(active) {
    var btn = win && win.querySelector('.mark-tool[data-cmd="cite"]');
    if (btn) btn.classList.toggle('is-active', !!active);
  }

  function openCite() {
    var panel = citePanel();
    if (!panel || !citeSource()) return;
    if (!panel.hidden) {
      closeCite(true);
      return;
    }
    citeRange = caretRange();
    panel.hidden = false;
    panel.querySelector('.mark-cite-input').value = '';
    citeSeq += 1;
    renderCite([], '');
    markCiteActive(true);
    panel.querySelector('.mark-cite-input').focus();
  }

  function closeCite(focus) {
    var panel = citePanel();
    markCiteActive(false);
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    citeItems = [];
    citeIndex = -1;
    if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
    if (focus && editor) editor.focus();
  }

  function followCite(href) {
    if (!href) return;
    saveCurrent();
    var opened = null;
    if (typeof root.open === 'function') {
      try {
        opened = root.open(href, '_blank');
      } catch (err) {
        opened = null;
      }
    }
    if (opened) {
      try { opened.opener = null; } catch (err) { /* 同源限制，忽略 */ }
      return;
    }
    closeEditor();
    if (href.charAt(0) === '#') root.location.hash = href;
    else root.location.assign(href);
  }

  function insertCite(item) {
    if (!item || !editor) return;
    var html = '<a class="cite" href="' + articleHref(item.docId, item.slug) + '" data-cite="/d/' + item.docId + '/' + item.slug +
      '" title="Ctrl / Cmd + 点击在新标签页打开">《' + esc(item.docShortTitle) + '》' + esc(item.displayNumber) + '</a>';
    var range = citeRange || caretRange();
    closeCite(false);
    editor.focus();
    var sel = root.getSelection && root.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    doc.execCommand('insertHTML', false, html);
    citeRange = null;
    scheduleSave();
    updateTools();
  }

  function articleContext(el) {
    return {
      articleId: el.getAttribute('data-article-id') || '',
      docId: el.getAttribute('data-doc-id') || '',
      law: el.getAttribute('data-law') || '',
      number: el.getAttribute('data-number') || '',
      slug: el.getAttribute('data-slug') || '',
      date: el.getAttribute('data-date') || '',
      category: el.getAttribute('data-category') || '',
    };
  }

  // ---------- 条文页 ----------

  function selectionInfo(el) {
    var sel = root.getSelection && root.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var text = el.textContent || '';
    var segments = [];
    var rect = null;
    for (var i = 0; i < sel.rangeCount; i++) {
      var range = sel.getRangeAt(i);
      if (range.collapsed) continue;
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) continue;
      var quote = range.toString();
      if (!quote.trim()) continue;
      var pre = doc.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(range.startContainer, range.startOffset);
      var start = pre.toString().length;
      segments.push({
        start: start,
        end: start + quote.length,
        quote: quote,
        prefix: text.slice(Math.max(0, start - 20), start),
        suffix: text.slice(start + quote.length, start + quote.length + 20),
      });
      var box = range.getBoundingClientRect();
      rect = rect
        ? {
            top: Math.min(rect.top, box.top),
            left: Math.min(rect.left, box.left),
            right: Math.max(rect.right, box.right),
            bottom: Math.max(rect.bottom, box.bottom),
          }
        : box;
    }
    if (!segments.length) return null;
    var first = segments[0];
    return {
      start: first.start,
      end: first.end,
      quote: first.quote,
      prefix: first.prefix,
      suffix: first.suffix,
      segments: segments,
      rect: rect,
    };
  }

  function refreshArticle(el) {
    var ctx = articleContext(el);
    var store = load();
    var marks = Object.keys(store.marks).map(function (id) { return store.marks[id]; }).filter(function (m) {
      return m.articleId === ctx.articleId;
    });
    applyHighlights(el, marks);
  }

  var selectionUpdate = null;
  var pendingSelection = null;
  var articleEl = null;

  function createMarkFromSelection() {
    var el = articleEl;
    var hit = pendingSelection;
    if (!el || !hit) return;
    var ctx = articleContext(el);
    var mark = {
      id: uid(),
      articleId: ctx.articleId, docId: ctx.docId, law: ctx.law, number: ctx.number,
      slug: ctx.slug, date: ctx.date, category: ctx.category,
      quote: hit.quote, prefix: hit.prefix, suffix: hit.suffix, start: hit.start, end: hit.end,
      segments: hit.segments && hit.segments.length > 1 ? hit.segments : undefined,
      body: '', createdAt: Date.now(), updatedAt: Date.now(),
    };
    put(load(), mark);
    refreshArticle(el);
    pendingSelection = null;
    pendingBox = null;
    hidePicker();
    openEditor(mark, hit.rect);
  }

  function initArticle() {
    if (win && !win.hidden) closeEditor();
    if (selectionUpdate) {
      selectionUpdate();
      selectionUpdate = null;
    }
    var el = doc.getElementById('article-text');
    var btn = doc.getElementById('mark-pencil');
    if (!el || !btn) return;
    articleEl = el;
    pendingSelection = null;
    pendingBox = null;
    hidePicker();
    btn.hidden = false;
    ensurePicker();
    var raf = root.requestAnimationFrame || function (fn) { return root.setTimeout(fn, 16); };
    var queued = false;

    function read() {
      pendingSelection = selectionInfo(el);
      btn.classList.toggle('is-ready', !!pendingSelection);
      var rect = pendingSelection && pendingSelection.rect;
      pendingBox = rect
        ? {
            top: rect.top + root.scrollY,
            bottom: rect.bottom + root.scrollY,
            left: rect.left + root.scrollX,
            right: rect.right + root.scrollX,
          }
        : null;
      placePicker();
    }

    function update() {
      if (queued) return;
      queued = true;
      raf(function () {
        queued = false;
        read();
      });
    }

    function reposition() {
      placePicker();
    }

    doc.addEventListener('selectionchange', update);
    doc.addEventListener('mouseup', update);
    root.addEventListener('scroll', reposition, { passive: true });
    selectionUpdate = function () {
      doc.removeEventListener('selectionchange', update);
      doc.removeEventListener('mouseup', update);
      root.removeEventListener('scroll', reposition);
    };

    btn.addEventListener('click', function (e) {
      e.preventDefault();
      if (currentLayout() !== 'fullscreen') read();
      if (!pendingSelection) return;
      createMarkFromSelection();
    });

    el.addEventListener('click', function (e) {
      var mk = e.target.closest('mark.user-mark');
      if (!mk) return;
      var id = mk.getAttribute('data-mark-id');
      var store = load();
      var mark = store.marks[id];
      if (!mark) return;
      openEditor(mark, mk.getBoundingClientRect());
    });

    refreshArticle(el);
  }

  // ---------- 标注页 ----------

  var CATEGORY_CLASS = {
    '宪法': 'cat-constitution', '法律': 'cat-law', '行政法规': 'cat-regulation',
    '司法解释': 'cat-interpretation', '指导性案例': 'cat-case', '裁判文书': 'cat-gazette',
  };

  function catBadge(category) {
    return '<span class="badge ' + (CATEGORY_CLASS[category] || 'cat-other') + '">' + esc(category || '其他') + '</span>';
  }

  function renderMarksPage() {
    var page = doc.querySelector('[data-marks-page]');
    if (!page) return;
    var store = load();
    var rows = groupMarks(store);
    var list = page.querySelector('[data-marks-list]');
    var empty = page.querySelector('[data-marks-empty]');
    var count = page.querySelector('[data-marks-count]');
    var head = page.querySelector('[data-marks-head]');
    var select = page.querySelector('[data-marks-sort]');
    var mode = select ? select.value : 'count';
    var sorted = sortMarks(rows, mode);
    var total = Object.keys(store.marks).length;

    if (!rows.length) {
      empty.hidden = false;
      head.hidden = true;
      list.innerHTML = '';
      return;
    }
    empty.hidden = true;
    head.hidden = false;
    count.textContent = total + ' 处标注 · ' + rows.length + ' 条条文';
    list.innerHTML = sorted.map(function (r) {
      var title = r.law || r.number ? esc(r.law) + ' ' + esc(r.number) : esc(r.docId) + ' 第' + esc(r.slug) + '条';
      return '<li class="tag-article">' + catBadge(r.category) +
        '<a class="tag-article-title" href="' + articleHref(r.docId, r.slug) + '">' + title + '</a>' +
        '<span class="tag-article-date">' + r.count + ' 处标注</span></li>';
    }).join('');
  }

  function initMarksPage() {
    var page = doc.querySelector('[data-marks-page]');
    if (!page) return;
    renderMarksPage();
    var select = page.querySelector('[data-marks-sort]');
    if (select) select.addEventListener('change', renderMarksPage);
  }

  function refreshPage() {
    var el = doc && doc.getElementById('article-text');
    if (el) refreshArticle(el);
    renderMarksPage();
  }

  function syncViewport() {
    if (!doc) return;
    var vv = root.visualViewport;
    var height = vv ? vv.height : root.innerHeight || 0;
    var top = vv ? vv.offsetTop : 0;
    doc.documentElement.style.setProperty('--mark-vh', Math.round(height) + 'px');
    doc.documentElement.style.setProperty('--mark-vt', Math.round(top) + 'px');
  }

  function onViewportChange() {
    syncViewport();
    if (win && !win.hidden) applyLayout();
  }

  function boot() {
    if (!doc) return;
    pruneMarks(load());
    doc.addEventListener('selectionchange', updateTools);
    initArticle();
    initMarksPage();
    syncViewport();
    root.addEventListener('resize', onViewportChange);
    root.addEventListener('orientationchange', onViewportChange);
    if (root.visualViewport) {
      root.visualViewport.addEventListener('resize', onViewportChange);
      root.visualViewport.addEventListener('scroll', onViewportChange);
    }
    root.addEventListener('pagehide', function () {
      if (win && !win.hidden) saveCurrent();
    });
    doc.addEventListener('visibilitychange', function () {
      if (doc.visibilityState === 'hidden' && win && !win.hidden) saveCurrent();
    });
    doc.addEventListener('click', outsideCiteClick);
    root.addEventListener('dsh:rendered', function () {
      initArticle();
      initMarksPage();
    });
    root.addEventListener('storage', renderMarksPage);
  }

  var api = {
    KEY: KEY,
    mdToHtml: mdToHtml,
    serialize: serialize,
    resolveAnchor: resolveAnchor,
    mergeSpans: mergeSpans,
    load: load,
    save: save,
    put: put,
    remove: remove,
    groupMarks: groupMarks,
    pruneMarks: pruneMarks,
    toolFlags: toolFlags,
    layoutOf: layoutOf,
    citeOf: citeOf,
    toggleTarget: toggleTarget,
    sortMarks: sortMarks,
    uid: uid,
    anchorRanges: anchorRanges,
  };

  root.LawMarks = api;

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
