/**
 * 页面路由表：把解码后的路径与查询解析成页面调用，HTTP 与 hash 两个 adapter 共用。
 * adapter 只负责取路径、解码与发送；页面清单见 docs/web-ui.md。
 */

import * as pages from './pages.js';

const ROUTES = [
  { pattern: /^\/$/, page: 'home' },
  { pattern: /^\/classifications$/, page: 'classifications' },
  { pattern: /^\/classification\/([^/]+)$/, page: 'classification', params: ['id'] },
  { pattern: /^\/d\/([^/]+)\/(\d+(?:-\d+)?)$/, page: 'article', params: ['docId', 'slug'] },
  { pattern: /^\/d\/([^/]+)$/, page: 'doc', params: ['docId'] },
  { pattern: /^\/search$/, page: 'search' },
  { pattern: /^\/notes$/, page: 'notes' },
  { pattern: /^\/cases$/, page: 'cases' },
  { pattern: /^\/case\/([^/]+)$/, page: 'case', params: ['id'] },
  { pattern: /^\/gazettes$/, page: 'gazettes' },
  { pattern: /^\/gazette\/([^/]+)$/, page: 'gazette', params: ['id'] },
  { pattern: /^\/tags$/, page: 'tags' },
  { pattern: /^\/marks$/, page: 'marks' },
  { pattern: /^\/about$/, page: 'about' },
];

export function resolveRoute(pathname, query = {}) {
  for (const route of ROUTES) {
    const match = pathname.match(route.pattern);
    if (!match) continue;
    const params = {};
    (route.params || []).forEach((name, index) => {
      params[name] = match[index + 1];
    });
    if (route.page === 'doc' && query.a) {
      return { page: 'article', params: { docId: params.docId, slug: String(query.a) } };
    }
    return { page: route.page, params };
  }
  return { page: 'notFound', params: { pathname } };
}

export function renderRoute(db, route, query, options = {}) {
  switch (route.page) {
    case 'home':
      return pages.homePage(db);
    case 'classifications':
      return pages.classificationsPage(db);
    case 'classification':
      return pages.classificationPage(db, route.params.id);
    case 'article':
      return pages.articlePage(db, route.params.docId, route.params.slug);
    case 'doc':
      return pages.docPage(db, route.params.docId, query);
    case 'search':
      return pages.searchPage(db, query, options.hybrid || null);
    case 'notes':
      return pages.notesPage(db, query);
    case 'cases':
      return pages.casesPage(db, query);
    case 'case':
      return pages.casePage(db, route.params.id);
    case 'gazettes':
      return pages.gazettesPage(db, query);
    case 'gazette':
      return pages.gazettePage(db, route.params.id);
    case 'tags':
      return pages.tagsPage(db);
    case 'marks':
      return pages.marksPage(db);
    case 'about':
      return pages.aboutPage(db);
    default:
      return pages.notFoundPage(db, `找不到路径：${route.params.pathname || ''}`);
  }
}
