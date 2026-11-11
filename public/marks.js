/* 条文标注页装配：捕获条文选区、创建标注、涂色与点击打开，并渲染 /marks 汇总；编辑器内容由 mark-editor 承担，存储与格式由各自模块提供。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var doc = root.document || null;
  var linker = root.LawArticleLink ? root.LawArticleLink.create({ portable: !!root.__DSH_PORTABLE }) : null;
  var format = root.LawNoteFormat ? root.LawNoteFormat.create(linker) : null;
  var store = null;
  var started = false;
  var editor = null;
  var articleEl = null;
  var selectionUpdate = null;
  var pendingSelection = null;
  var pendingBox = null;
  var picker = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function applyHighlights(el, marks) {
    var paras = Array.prototype.slice.call(el.querySelectorAll('p.para'));
    if (!paras.length) return;
    var texts = paras.map(function (p) { return p.textContent; });
    var result = root.LawHighlightPlan.plan(texts, marks);
    paras.forEach(function (p, i) {
      p.innerHTML = root.LawHighlightPlan.renderParagraph(texts[i], result.byParagraph[i] || []);
    });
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

  function openEditor(mark, rect) {
    hidePicker();
    if (!editor) {
      if (!root.LawMarkEditor) return;
      editor = root.LawMarkEditor.create({ store: store, format: format, search: citeSource() });
    }
    editor.open(mark, rect);
  }

  function initArticle() {
    if (editor && editor.isOpen()) editor.close();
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

  var CATEGORY_CLASS = {
    '宪法': 'cat-constitution', '法律': 'cat-law', '行政法规': 'cat-regulation',
    '司法解释': 'cat-interpretation', '指导性案例': 'cat-case', '裁判文书': 'cat-gazette',
  };

  function catBadge(category) {
    return '<span class="badge ' + (CATEGORY_CLASS[category] || 'cat-other') + '">' + esc(category || '其他') + '</span>';
  }

  function sortSummary(rows, mode) {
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
    var sorted = sortSummary(rows, mode);
    var total = store.all().length;

    if (!rows.length) {
      if (empty) empty.hidden = false;
      if (head) head.hidden = true;
      if (list) list.innerHTML = '';
      return;
    }
    if (empty) empty.hidden = true;
    if (head) head.hidden = false;
    if (count) count.textContent = total + ' 处标注 · ' + rows.length + ' 条条文';
    if (list) {
      list.innerHTML = sorted.map(function (r) {
        var title = r.law || r.number ? esc(r.law) + ' ' + esc(r.number) : esc(r.docId) + ' 第' + esc(r.slug) + '条';
        return '<li class="tag-article">' + catBadge(r.category) +
          '<a class="tag-article-title" href="' + linker.href(r.docId, r.slug) + '">' + title + '</a>' +
          '<span class="tag-article-date">' + r.count + ' 处标注</span></li>';
      }).join('');
    }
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

  function citeSource() {
    if (typeof root.__DSH_CITE === 'function') return root.__DSH_CITE;
    if (!root.fetch || !root.Promise) return null;
    return function (q) {
      return root.fetch('/api/suggest?q=' + encodeURIComponent(q), { headers: { accept: 'application/json' } })
        .then(function (res) { return res.ok ? res.json() : null; });
    };
  }

  function start() {
    if (started) return;
    if (!store && root.LawMarkStore) store = root.LawMarkStore.create(root.LawMarkStore.localAdapter(root));
    if (!store) return;
    started = true;
    store.prune();
    initArticle();
    initMarksPage();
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

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
