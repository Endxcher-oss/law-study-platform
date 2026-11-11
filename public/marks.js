/* 条文标注：选中条文文字后在浏览器本地记录标注，正文高亮，/marks 汇总；记录读写与变更通知由 marks-store 承担，禁用 JS 时隐藏入口。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var doc = root.document || null;
  var linker = root.LawArticleLink ? root.LawArticleLink.create({ portable: !!root.__DSH_PORTABLE }) : null;
  var format = root.LawNoteFormat ? root.LawNoteFormat.create(linker) : null;
  var store = null;
  var started = false;
  var editor = null;
  var shell = null;
  var current = null;
  var saveTimer = null;
  var picker = null;
  var pendingBox = null;
  var editorComposing = false;
  var citeRange = null;
  var citeTimer = null;
  var citePicker = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ---------- 定位 ----------

  function applyHighlights(el, marks) {
    var paras = Array.prototype.slice.call(el.querySelectorAll('p.para'));
    if (!paras.length) return;
    var texts = paras.map(function (p) { return p.textContent; });
    var result = root.LawHighlightPlan.plan(texts, marks);
    paras.forEach(function (p, i) {
      p.innerHTML = root.LawHighlightPlan.renderParagraph(texts[i], result.byParagraph[i] || []);
    });
  }

  // ---------- 编辑窗口 ----------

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

  function ensureShell() {
    if (shell) {
      if (shell.mountPoint && shell.mountPoint.isConnected) return;
      var node = shell.mountPoint && shell.mountPoint.parentNode;
      if (node) {
        doc.body.appendChild(node);
        return;
      }
    }
    shell = root.LawEditorShell.create({ onClose: onEditorClose });
    buildEditor();
  }

  function buildEditor() {
    var mount = shell.mountPoint;
    mount.innerHTML = [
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
    editor = mount.querySelector('.mark-editor');
    if (root.LawCitationPicker) {
      citePicker = root.LawCitationPicker.create({ search: searchCite, onChange: renderPicker });
    }
    mount.querySelector('[data-mark-delete]').addEventListener('click', deleteCurrent);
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
    mount.querySelectorAll('.mark-tool').forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        var cmd = btn.getAttribute('data-cmd');
        if (cmd === 'cite') return;
        runCommand(cmd);
      });
    });
    var citeBtn = mount.querySelector('.mark-tool[data-cmd="cite"]');
    if (citeSource()) {
      citeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        openCite();
      });
    } else {
      citeBtn.hidden = true;
    }
    mount.querySelector('.mark-cite-close').addEventListener('click', function (e) {
      e.preventDefault();
      closeCite(true);
    });
    var citeInput = mount.querySelector('.mark-cite-input');
    citeInput.addEventListener('input', function () {
      var q = citeInput.value.trim();
      if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
      if (!q) { citePicker.query(''); return; }
      citeTimer = root.setTimeout(function () { citePicker.query(q); }, 150);
    });
    citeInput.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); citePicker.setIndex(citePicker.index() + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); citePicker.setIndex(citePicker.index() - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); var item = citePicker.current(); if (item) insertCite(item); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCite(true); }
    });
    mount.querySelector('.mark-cite-list').addEventListener('click', function (e) {
      var li = e.target.closest('.mark-cite-item');
      if (!li) return;
      var item = citePicker.items()[Number(li.getAttribute('data-index'))];
      if (item) insertCite(item);
    });
    editor.addEventListener('click', function (e) {
      var link = e.target.closest('a.cite');
      if (!link) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      followCite(link.getAttribute('href'));
    });
  }

  function onEditorClose() {
    saveCurrent();
    closeCite(false);
    citeRange = null;
    current = null;
    refreshPage();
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
    var mount = shell && shell.mountPoint;
    if (!current || !mount || !editor) return;
    var sel = root.getSelection && root.getSelection();
    var node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    var host = node && node.nodeType === 3 ? node.parentNode : node;
    var inside = !!(host && editor.contains(host));
    var flags = inside ? toolFlags(host, function (cmd) {
      try { return doc.queryCommandState(cmd); } catch (err) { return false; }
    }) : {};
    mount.querySelectorAll('.mark-tool').forEach(function (btn) {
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
    var mount = shell && shell.mountPoint;
    var node = mount && mount.querySelector('[data-mark-status]');
    if (node) node.textContent = text;
  }

  function saveCurrent() {
    if (!current || !editor) return;
    if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
    var body = format.serialize(editor).trim();
    var m = current.mark;
    if (!m.id) {
      m.id = uid();
      m.createdAt = Date.now();
    }
    m.body = body;
    m.updatedAt = Date.now();
    store.put(m);
    current.mark = m;
    setStatus(body ? '已自动保存' : '空标注，仍会高亮');
  }

  function deleteCurrent() {
    if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
    if (!current) { if (shell) shell.close(); return; }
    if (current.mark.id) store.remove(current.mark.id);
    current = null;
    closeCite(false);
    if (shell) shell.close();
  }

  function openEditor(mark, rect) {
    if (current) saveCurrent();
    ensureShell();
    current = { mark: mark };
    editor.innerHTML = mark.body ? format.mdToHtml(mark.body) : '';
    setStatus('自动保存');
    hidePicker();
    closeCite(false);
    shell.open({ rect: rect });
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
    if (!root.fetch || !root.Promise) return null;
    return function (q) {
      return root.fetch('/api/suggest?q=' + encodeURIComponent(q), { headers: { accept: 'application/json' } })
        .then(function (res) { return res.ok ? res.json() : null; });
    };
  }

  function citePanel() {
    var mount = shell && shell.mountPoint;
    return mount ? mount.querySelector('.mark-cite') : null;
  }

  function searchCite(q) {
    var source = citeSource();
    if (!source) return null;
    return source(q);
  }

  function renderPicker() {
    var panel = citePanel();
    if (!panel || !citePicker) return;
    var state = citePicker.state();
    panel.querySelector('.mark-cite-list').innerHTML = state.items.map(function (item, i) {
      var label = '《' + esc(item.docShortTitle) + '》' + esc(item.displayNumber);
      var snippet = item.snippet ? esc(String(item.snippet).slice(0, 60)) : '';
      var active = i === state.index;
      return '<li role="option" aria-selected="' + (active ? 'true' : 'false') + '" class="mark-cite-item' +
        (active ? ' is-active' : '') + '" data-index="' + i + '">' +
        '<span class="mark-cite-label">' + label + '</span>' +
        (snippet ? '<span class="mark-cite-snippet">' + snippet + '</span>' : '') +
        '</li>';
    }).join('');
    var empty = panel.querySelector('.mark-cite-empty');
    empty.textContent = '没有匹配的条文';
    empty.hidden = !state.query || !!state.items.length;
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
    var mount = shell && shell.mountPoint;
    var btn = mount && mount.querySelector('.mark-tool[data-cmd="cite"]');
    if (btn) btn.classList.toggle('is-active', !!active);
  }

  function openCite() {
    var panel = citePanel();
    if (!panel || !citeSource() || !citePicker) return;
    if (!panel.hidden) {
      closeCite(true);
      return;
    }
    citeRange = caretRange();
    panel.hidden = false;
    panel.querySelector('.mark-cite-input').value = '';
    citePicker.open();
    markCiteActive(true);
    panel.querySelector('.mark-cite-input').focus();
  }

  function closeCite(focus) {
    var panel = citePanel();
    markCiteActive(false);
    if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
    if (citePicker) citePicker.close();
    if (!panel || panel.hidden) {
      if (focus && editor) editor.focus();
      return;
    }
    panel.hidden = true;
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
    if (shell) shell.close();
    if (href.charAt(0) === '#') root.location.hash = href;
    else root.location.assign(href);
  }

  function insertCite(item) {
    if (!item || !editor) return;
    var html = format.citeLink({
      docId: item.docId,
      slug: item.slug,
      label: '《' + item.docShortTitle + '》' + item.displayNumber,
    });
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
    var ctx = root.LawArticleContext.read(el);
    applyHighlights(el, store.byArticle(ctx.articleId));
  }

  var selectionUpdate = null;
  var pendingSelection = null;
  var articleEl = null;

  function createMarkFromSelection() {
    var el = articleEl;
    var hit = pendingSelection;
    if (!el || !hit) return;
    var ctx = root.LawArticleContext.read(el);
    var mark = {
      id: uid(),
      articleId: ctx.articleId, docId: ctx.docId, law: ctx.law, number: ctx.number,
      slug: ctx.slug, date: ctx.date, category: ctx.category,
      quote: hit.quote, prefix: hit.prefix, suffix: hit.suffix, start: hit.start, end: hit.end,
      segments: hit.segments && hit.segments.length > 1 ? hit.segments : undefined,
      body: '', createdAt: Date.now(), updatedAt: Date.now(),
    };
    store.put(mark);
    pendingSelection = null;
    pendingBox = null;
    hidePicker();
    openEditor(mark, hit.rect);
  }

  function initArticle() {
    if (shell && current) shell.close();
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
      if (!pendingSelection) read();
      if (!pendingSelection) return;
      createMarkFromSelection();
    });

    el.addEventListener('click', function (e) {
      var mk = e.target.closest('mark.user-mark');
      if (!mk) return;
      var id = mk.getAttribute('data-mark-id');
      var found = store.all().filter(function (mark) { return mark.id === id; });
      var mark = found[0];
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
    var rows = store.summary();
    var list = page.querySelector('[data-marks-list]');
    var empty = page.querySelector('[data-marks-empty]');
    var count = page.querySelector('[data-marks-count]');
    var head = page.querySelector('[data-marks-head]');
    var select = page.querySelector('[data-marks-sort]');
    var mode = select ? select.value : 'count';
    var sorted = root.LawMarkStore.sortSummary(rows, mode);
    var total = store.all().length;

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
        '<a class="tag-article-title" href="' + linker.href(r.docId, r.slug) + '">' + title + '</a>' +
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

  function start() {
    if (started) return;
    if (!store && root.LawMarkStore) store = root.LawMarkStore.create(root.LawMarkStore.localAdapter(root));
    if (!store) return;
    started = true;
    store.prune();
    doc.addEventListener('selectionchange', updateTools);
    initArticle();
    initMarksPage();
    doc.addEventListener('click', outsideCiteClick);
    store.subscribe(refreshPage);
  }

  function mountMarks() {
    if (!root.LawArticleContext) return false;
    return root.LawArticleContext.mount({
      selectors: ['#article-text', '[data-marks-page]'],
      start: start,
    });
  }

  function boot() {
    if (!doc) return;
    mountMarks();
    root.addEventListener('dsh:rendered', function () {
      if (started) {
        initArticle();
        initMarksPage();
      } else {
        mountMarks();
      }
    });
  }

  var api = {
    toolFlags: toolFlags,
    toggleTarget: toggleTarget,
    uid: uid,
  };

  root.LawMarks = api;

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
