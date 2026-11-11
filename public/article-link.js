/* 条文链接：为服务端站点与单文件导出拼装条文链接，发布形态由调用方注入的 adapter 决定。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function create(adapter) {
    var portable = !!(adapter && adapter.portable);

    function path(docId, slug) {
      return '/d/' + String(docId == null ? '' : docId) + '/' + String(slug == null ? '' : slug);
    }

    function href(docId, slug) {
      var base = '/d/' + encodeURIComponent(docId == null ? '' : docId) + '/' + encodeURIComponent(slug == null ? '' : slug);
      return portable ? '#' + base : base;
    }

    function fromPath(internalPath) {
      var target = String(internalPath == null ? '' : internalPath);
      if (!portable || target.charAt(0) === '#') return target;
      return '#' + target;
    }

    function citeOf(url) {
      var match = String(url == null ? '' : url).match(/^#?(?:\/[A-Za-z0-9_.-]+)*\/d\/([A-Za-z0-9_-]+)\/(\d+(?:-\d+)?)$/);
      if (!match) return null;
      return { docId: match[1], slug: match[2], path: path(match[1], match[2]) };
    }

    return {
      href: href,
      path: path,
      fromPath: fromPath,
      citeOf: citeOf,
    };
  }

  root.LawArticleLink = {
    create: create,
  };
})();
