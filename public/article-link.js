/* 条文链接：站内链接统一为 hash 路由，规范路径另存（供引文 data-cite 使用）。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function create() {
    function path(docId, slug) {
      return '/d/' + String(docId == null ? '' : docId) + '/' + String(slug == null ? '' : slug);
    }

    function href(docId, slug) {
      return '#/d/' + encodeURIComponent(docId == null ? '' : docId) + '/' + encodeURIComponent(slug == null ? '' : slug);
    }

    function citeOf(url) {
      var match = String(url == null ? '' : url).match(/^#?(?:\/[A-Za-z0-9_.-]+)*\/d\/([A-Za-z0-9_-]+)\/(\d+(?:-\d+)?)$/);
      if (!match) return null;
      return { docId: match[1], slug: match[2], path: path(match[1], match[2]) };
    }

    return {
      href: href,
      path: path,
      citeOf: citeOf,
    };
  }

  root.LawArticleLink = {
    create: create,
  };
})();
