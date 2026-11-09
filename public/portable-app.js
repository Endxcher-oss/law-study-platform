/**
 * 单文件离线站点的浏览器端：把 hash 路由映射到 pages.js 的页面函数。
 * 导出脚本会把本文件连同 server/ 一起拼接进 HTML，数据由脚本内嵌。
 */

import { Database } from '../server/db.js';
import { search as runSearch, suggest } from '../server/search.js';
import * as pages from '../server/pages.js';

let currentHash = '';
const positions = new Map();
const hybridCache = new Map();
const bm25Cache = new Map();
const semantic = { status: 'idle', error: null };
let semanticInit = null;
let enhanceSeq = 0;
let articleById = new Map();
let semanticIds = [];

export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const fragmentAt = raw.indexOf('#', 1);
  const route = fragmentAt < 0 ? raw : raw.slice(0, fragmentAt);
  const fragment = fragmentAt < 0 ? '' : raw.slice(fragmentAt + 1);
  const q = route.indexOf('?');
  const pathPart = q < 0 ? route : route.slice(0, q);
  let pathname = '/';
  try {
    pathname = decodeURIComponent(pathPart) || '/';
  } catch {
    pathname = pathPart || '/';
  }
  return { pathname, search: q < 0 ? '' : route.slice(q), fragment };
}

export function routeHash(hash) {
  const raw = String(hash || '');
  if (!raw || raw === '#') return '#/';
  return raw.startsWith('#/') ? raw : '';
}

export function queryOf(search) {
  const params = new URLSearchParams(search || '');
  const query = {};
  for (const [key, value] of params) query[key] = value;
  for (const key of ['scope', 'type']) {
    const values = params.getAll(key);
    if (values.length) query[key] = values.flatMap((value) => value.split(','));
  }
  return query;
}

function pageOf(db, pathname, query) {
  if (pathname === '/' || pathname === '') return pages.homePage(db);
  if (pathname === '/classifications') return pages.classificationsPage(db);
  let m = pathname.match(/^\/classification\/([^/]+)$/);
  if (m) return pages.classificationPage(db, m[1]);
  m = pathname.match(/^\/d\/([^/]+)\/(\d+(?:-\d+)?)$/);
  if (m) return pages.articlePage(db, m[1], m[2]);
  m = pathname.match(/^\/d\/([^/]+)$/);
  if (m) {
    if (query.a) return pages.articlePage(db, m[1], String(query.a));
    return pages.docPage(db, m[1], query);
  }
  if (pathname === '/search') return pages.searchPage(db, query);
  if (pathname === '/notes') return pages.notesPage(db, query);
  if (pathname === '/cases') return pages.casesPage(db, query);
  m = pathname.match(/^\/case\/([^/]+)$/);
  if (m) return pages.casePage(db, m[1]);
  if (pathname === '/gazettes') return pages.gazettesPage(db, query);
  m = pathname.match(/^\/gazette\/([^/]+)$/);
  if (m) return pages.gazettePage(db, m[1]);
  if (pathname === '/tags') return pages.tagsPage(db);
  if (pathname === '/marks') return pages.marksPage(db);
  if (pathname === '/about') return pages.aboutPage(db);
  return pages.notFoundPage(db, `找不到路径：${pathname}`);
}

function semanticEligible(query) {
  if (!String(query.q || '').trim()) return false;
  if (query.gazette === '1') return false;
  if ((query.sort || 'relevance') !== 'relevance') return false;
  const scope = Array.isArray(query.scope) ? query.scope : [];
  return !scope.some((value) => value === 'case' || value === 'gazette');
}

async function decodeSemanticNode(id, asText = false) {
  const node = document.getElementById(id);
  if (!node) return null;
  const binary = atob(node.textContent.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  node.remove();
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return asText ? new Response(stream).text() : new Response(stream).arrayBuffer();
}

async function ensureSemantic() {
  if (semantic.status === 'ready') return true;
  if (semantic.status === 'failed' || semantic.status === 'unavailable') return false;
  if (semanticInit) return semanticInit;
  semanticInit = (async () => {
    const required = ['semantic-model', 'semantic-wasm', 'semantic-index', 'semantic-vocab', 'semantic-meta'];
    if (!required.every((id) => document.getElementById(id))) {
      semantic.status = 'unavailable';
      return false;
    }
    try {
      if (!window.LawSemantic) throw new Error('语义运行时未加载');
      const [model, wasm, index] = await Promise.all([
        decodeSemanticNode('semantic-model'),
        decodeSemanticNode('semantic-wasm'),
        decodeSemanticNode('semantic-index'),
      ]);
      const vocab = await decodeSemanticNode('semantic-vocab', true);
      const metaNode = document.getElementById('semantic-meta');
      const meta = JSON.parse(metaNode.textContent);
      metaNode.remove();
      await window.LawSemantic.init({ model, wasm, index, vocab, ids: semanticIds, meta });
      semantic.status = 'ready';
      semantic.readyAt = performance.now();
      return true;
    } catch (error) {
      semantic.status = 'failed';
      semantic.error = error;
      console.warn('语义检索初始化失败，已回退到关键词检索：', error && error.message ? error.message : error);
      return false;
    }
  })();
  return semanticInit;
}

function ensureBm25(db, hash, query) {
  const cached = bm25Cache.get(hash);
  if (cached) return cached;
  const started = performance.now();
  const opts = pages.searchQueryOptions(query);
  const res = runSearch(db, { ...opts, page: 1, pageSize: Math.max(50, opts.page * opts.pageSize), returnIds: true });
  semantic.lastBm25Ms = performance.now() - started;
  if (bm25Cache.size >= 24) bm25Cache.delete(bm25Cache.keys().next().value);
  bm25Cache.set(hash, res);
  return res;
}

async function computeHybrid(bm25, query) {
  const started = performance.now();
  const bm25Ids = bm25.items.map((item) => item.id).slice(0, 50);
  const result = await window.LawSemantic.search(String(query.q || ''), { topK: 50 });
  const fused = window.LawSemantic.fuse(bm25Ids, result.ids, { k: 60 });
  const bm25All = new Set(bm25.allIds || bm25.items.map((item) => item.id));
  const semanticOnly = result.ids.reduce((count, id) => count + (bm25All.has(id) ? 0 : 1), 0);
  const elapsedMs = performance.now() - started;
  semantic.lastSemanticMs = elapsedMs;
  semantic.lastHybridMs = elapsedMs;
  return { status: 'ready', order: fused.order, records: articleById, total: bm25.total + semanticOnly, bm25, ms: result.ms, elapsedMs };
}

function hybridFor(hash, query, bm25) {
  if (!semanticEligible(query)) return null;
  if (semantic.status === 'unavailable') return { status: 'none', bm25 };
  if (semantic.status === 'failed') return { status: 'failed', bm25 };
  return hybridCache.get(hash) || { status: 'loading', bm25 };
}

function scheduleEnhance(db, hash, query) {
  if (!semanticEligible(query) || hybridCache.has(hash)) return;
  if (semantic.status === 'failed' || semantic.status === 'unavailable') return;
  const seq = (enhanceSeq += 1);
  Promise.resolve()
    .then(async () => {
      const ready = await ensureSemantic();
      if (seq !== enhanceSeq || currentHash !== hash) return;
      if (!ready) {
        draw(db, hash);
        return;
      }
      const hybrid = await computeHybrid(ensureBm25(db, hash, query), query);
      if (seq !== enhanceSeq || currentHash !== hash) return;
      hybridCache.set(hash, hybrid);
      draw(db, hash);
    })
    .catch((error) => {
      semantic.status = 'failed';
      semantic.error = error;
      console.warn('语义检索不可用，已回退到关键词检索：', error && error.message ? error.message : error);
      if (seq === enhanceSeq && currentHash === hash) draw(db, hash);
    });
}

export function renderPage(db, hash, options = {}) {
  const { pathname, search } = parseHash(hash);
  const out = pathname === '/search' ? pages.searchPage(db, queryOf(search), options.hybrid || null) : pageOf(db, pathname, queryOf(search));
  return typeof out === 'string' ? { html: out } : out;
}


async function decodeSources() {
  const script = document.getElementById('db-data');
  const binary = atob(script.textContent.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

export function stripScripts(html) {
  return html.replace(/<script\b(?![^>]*type="application\/json")[^>]*>[\s\S]*?<\/script>/gi, '');
}

function draw(db, hash, { reset = false } = {}) {
  const drawStarted = performance.now();
  const { pathname, search } = parseHash(hash);
  const query = queryOf(search);
  let hybrid = null;
  if (pathname === '/search' && semanticEligible(query)) {
    hybrid = hybridFor(hash, query, ensureBm25(db, hash, query));
  }
  const { html } = renderPage(db, hash, { hybrid });
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const body = stripScripts(parsed.body.innerHTML).replace(/\bhref="\/(?!\/)/g, 'href="#/');
  document.title = parsed.title;
  document.body.innerHTML = body;
  window.dispatchEvent(new Event('dsh:rendered'));
  const renderMs = performance.now() - drawStarted;
  semantic.lastRenderMs = renderMs;
  if (hybrid && hybrid.status === 'loading') semantic.lastBm25RenderMs = renderMs;
  if (hybrid && hybrid.status === 'ready') semantic.lastHybridRenderMs = renderMs;
  currentHash = hash;
  const { fragment } = parseHash(hash);
  if (fragment && !reset) {
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(fragment));
    } catch {
      target = document.getElementById(fragment);
    }
    if (target) {
      target.scrollIntoView();
      return;
    }
  }
  if (reset) positions.delete(hash);
  window.scrollTo(0, reset ? 0 : positions.get(hash) || 0);
  if (pathname === '/search') scheduleEnhance(db, hash, query);
}

export async function boot() {
  if (typeof document === 'undefined') return;

  let db;
  try {
    db = new Database(await decodeSources());
  } catch (error) {
    document.body.innerHTML = `<p class="empty">数据装载失败：${error.message}</p>`;
    return;
  }
  window.__DSH_CITE = (q) => suggest(db, String(q || ''));
  window.__DSH_SEMANTIC_STATUS = () => ({
    status: semantic.status,
    error: semantic.error ? String(semantic.error.message || semantic.error) : null,
    cached: hybridCache.size,
    readyAt: semantic.readyAt || null,
    lastHybridMs: semantic.lastHybridMs || null,
    lastBm25Ms: semantic.lastBm25Ms || null,
    lastBm25RenderMs: semantic.lastBm25RenderMs || null,
    lastSemanticMs: semantic.lastSemanticMs || null,
    lastHybridRenderMs: semantic.lastHybridRenderMs || null,
    lastRenderMs: semantic.lastRenderMs || null,
  });
  articleById = new Map(db.corpus.filter((record) => record.kind === 'article').map((record) => [record.id, record]));
  semanticIds = [...articleById.keys()].sort();

  currentHash = routeHash(document.location.hash);
  if (window.history && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  window.addEventListener(
    'scroll',
    () => {
      if (currentHash) positions.set(currentHash, window.scrollY);
    },
    { passive: true },
  );

  const syncRoute = () => {
    positions.set(currentHash, window.scrollY);
    const next = routeHash(document.location.hash);
    if (!next || next === currentHash) return;
    try {
      draw(db, next);
    } catch (error) {
      document.body.innerHTML = `<p class="empty">页面渲染失败：${error.message}</p>`;
    }
  };
  window.addEventListener('hashchange', syncRoute);
  window.addEventListener('popstate', syncRoute);

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(form)) params.append(name, value);
    const action = form.getAttribute('action') || '/search';
    const search = params.toString();
    const next = `#${action}${search ? `?${search}` : ''}`;
    if (document.location.hash === next) draw(db, next, { reset: true });
    else document.location.hash = next;
  });

  document.addEventListener('click', (event) => {
    const inside = event.target.closest('.multi-select');
    for (const details of document.querySelectorAll('.multi-select[open]')) {
      if (details !== inside) details.removeAttribute('open');
    }
    const top = event.target.closest('a[href="#top"]');
    if (top) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!href || href === '#' || href.startsWith('#/')) return;
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(href.slice(1)));
    } catch {
      target = null;
    }
    if (!target) return;
    event.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  try {
    draw(db, routeHash(document.location.hash));
  } catch (error) {
    document.body.innerHTML = `<p class="empty">页面渲染失败：${error.message}</p>`;
  }
}
