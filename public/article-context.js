/* 文章上下文：从条文块读取条文身份，并只在页面存在锚点时启动页面装配；细节见 docs/web-ui.md。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  var FIELDS = [
    ['articleId', 'data-article-id'],
    ['docId', 'data-doc-id'],
    ['law', 'data-law'],
    ['number', 'data-number'],
    ['slug', 'data-slug'],
    ['date', 'data-date'],
    ['category', 'data-category'],
  ];

  function emptyContext() {
    return { articleId: '', docId: '', law: '', number: '', slug: '', date: '', category: '' };
  }

  function read(el) {
    var ctx = emptyContext();
    if (!el || typeof el.getAttribute !== 'function') return ctx;
    FIELDS.forEach(function (field) {
      ctx[field[0]] = el.getAttribute(field[1]) || '';
    });
    return ctx;
  }

  function mount(opts) {
    var options = opts || {};
    var selectors = options.selectors || [];
    var doc = options.doc || root.document || null;
    if (!doc) return false;
    for (var i = 0; i < selectors.length; i++) {
      if (!doc.querySelector(selectors[i])) continue;
      if (typeof options.start === 'function') options.start();
      return true;
    }
    return false;
  }

  root.LawArticleContext = {
    read: read,
    mount: mount,
  };
})();
