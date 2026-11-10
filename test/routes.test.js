/**
 * 页面路由表测试：路径 → 页面与参数的解析，以及 renderRoute 的分派。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getDb } from '../server/db.js';
import { resolveRoute, renderRoute } from '../server/routes.js';

test('路径解析成页面与参数', () => {
  const pages = [
    ['/', 'home'],
    ['/classifications', 'classifications'],
    ['/classification/civil-commercial', 'classification'],
    ['/d/civil-code', 'doc'],
    ['/d/civil-code/585', 'article'],
    ['/search', 'search'],
    ['/notes', 'notes'],
    ['/cases', 'cases'],
    ['/case/guiding-1', 'case'],
    ['/gazettes', 'gazettes'],
    ['/gazette/gazette-2026-05-7c4fa0f5', 'gazette'],
    ['/tags', 'tags'],
    ['/marks', 'marks'],
    ['/about', 'about'],
  ];
  for (const [pathname, page] of pages) {
    assert.equal(resolveRoute(pathname).page, page, pathname);
  }
  assert.deepEqual(resolveRoute('/classification/civil-commercial').params, { id: 'civil-commercial' });
  assert.deepEqual(resolveRoute('/d/civil-code/585').params, { docId: 'civil-code', slug: '585' });
  assert.deepEqual(resolveRoute('/d/civil-code').params, { docId: 'civil-code' });
});

test('条文档地址带 a 参数时解析成条文页', () => {
  const route = resolveRoute('/d/civil-code', { a: '585' });
  assert.equal(route.page, 'article');
  assert.deepEqual(route.params, { docId: 'civil-code', slug: '585' });
  assert.equal(resolveRoute('/d/civil-code', { a: '' }).page, 'doc');
});

test('未知路径落到 notFound', () => {
  const route = resolveRoute('/missing/page');
  assert.equal(route.page, 'notFound');
  assert.deepEqual(route.params, { pathname: '/missing/page' });
});

test('renderRoute 分派到对应页面函数', () => {
  const db = getDb();
  assert.match(renderRoute(db, resolveRoute('/'), {}), /法律学习平台/);
  assert.match(renderRoute(db, resolveRoute('/d/civil-code/585'), {}), /第五百八十五条/);
  assert.match(renderRoute(db, resolveRoute('/d/civil-code'), { q: '合同' }), /民法典/);
  assert.match(renderRoute(db, resolveRoute('/search'), { q: '违约金' }), /违约金/);
  assert.equal(renderRoute(db, resolveRoute('/missing'), {}).status, 404);
});
