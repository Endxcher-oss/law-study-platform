/**
 * 混合检索的筛选一致性：语义召回的注入与二次渲染都必须服从分类、单部法律与“只看有注解”。
 * 语义 id 用合成的全库条文模拟（真实语义 top-50 同样是全库的），不加载模型。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getDb } from '../server/db.js';
import { search as runSearch, filterRecordIds } from '../server/search.js';
import { searchPage, searchQueryOptions } from '../server/pages.js';
import { fuse } from '../public/semantic/fusion.js';

const db = getDb();
const articleById = new Map(db.corpus.filter((record) => record.kind === 'article').map((record) => [record.id, record]));
const articleByPath = new Map([...articleById.values()].map((record) => [`${record.docId}/${record.slug}`, record]));

function hybridFor(query, semanticIds) {
  const opts = searchQueryOptions(query);
  const bm25 = runSearch(db, { ...opts, page: 1, pageSize: 50 });
  const fused = fuse(
    bm25.items.map((item) => item.id).slice(0, 50),
    semanticIds,
    { k: 60 },
  );
  return { status: 'ready', order: fused.order, records: articleById, bm25 };
}

function renderedCards(html) {
  const results = html.slice(html.indexOf('<section class="results">'));
  return [...results.matchAll(/<a href="\/d\/([a-z0-9-]+)\/([0-9-]+)" class="result-num"/g)].map((match) =>
    articleByPath.get(`${match[1]}/${match[2]}`),
  );
}

function declaredTotal(html) {
  return Number(/命中 <strong>(\d+)<\/strong>/.exec(html)?.[1]);
}

const outOfCriminal = [...articleById.values()].filter((record) => record.division !== 'criminal').slice(0, 50).map((record) => record.id);
const unannotated = [...articleById.values()].filter((record) => !record.hasAnnotation).slice(0, 50).map((record) => record.id);

test('语义召回候选与 BM25 共用筛选口径', () => {
  assert.equal(filterRecordIds(articleById, searchQueryOptions({ q: '违约金' })), null, '不筛选时不加掩码');

  const criminal = filterRecordIds(articleById, searchQueryOptions({ q: '违约金', scope: 'criminal' }));
  assert.ok(criminal.length > 0);
  assert.ok(criminal.every((id) => articleById.get(id).division === 'criminal'));

  const doc = filterRecordIds(articleById, searchQueryOptions({ q: '违约金', doc: 'criminal-law' }));
  assert.ok(doc.length > 0);
  assert.ok(doc.every((id) => articleById.get(id).docId === 'criminal-law'));

  const annotated = filterRecordIds(articleById, searchQueryOptions({ q: '违约金', annotated: '1' }));
  assert.ok(annotated.length > 0);
  assert.ok(annotated.every((id) => articleById.get(id).hasAnnotation));
});

test('混合检索：勾选“刑法”后，越界的语义 id 不得渲染或计入命中', () => {
  const query = { q: '违约金', scope: 'criminal' };
  const hybrid = hybridFor(query, outOfCriminal);
  const html = searchPage(db, query, hybrid);

  assert.equal(hybrid.bm25.total, 0, '基线：刑法分类下没有“违约金”关键词命中');
  assert.equal(declaredTotal(html), 0, '越界的语义结果不应把命中数抬高');
  assert.deepEqual(renderedCards(html), [], '不应渲染刑法以外的条文');
});

test('混合检索：勾选“司法解释”后，注入的民法条文不得出现在结果里', () => {
  const query = { q: '违约金', scope: 'interpretation' };
  const hybrid = hybridFor(query, outOfCriminal);
  const html = searchPage(db, query, hybrid);

  assert.ok(hybrid.bm25.total > 0);
  const cards = renderedCards(html);
  assert.ok(cards.length > 0, 'BM25 命中应保留');
  assert.ok(cards.every((record) => record.category === '司法解释'), '结果只能是司法解释');
  assert.equal(declaredTotal(html), hybrid.bm25.total, '命中数不应把越界的语义结果算进去');
});

test('混合检索：单部法律限定同样约束语义结果', () => {
  const query = { q: '违约金', doc: 'criminal-law' };
  const hybrid = hybridFor(query, outOfCriminal);
  const html = searchPage(db, query, hybrid);

  assert.equal(declaredTotal(html), 0);
  assert.deepEqual(renderedCards(html), []);
});

test('混合检索：“只看有注解”同样约束语义结果', () => {
  const query = { q: '违约金', annotated: '1' };
  const hybrid = hybridFor(query, unannotated);
  const html = searchPage(db, query, hybrid);

  assert.ok(hybrid.bm25.total > 0);
  const cards = renderedCards(html);
  assert.ok(cards.every((record) => record.hasAnnotation), '只能渲染有注解的条文');
  assert.equal(declaredTotal(html), hybrid.bm25.total);
});

test('混合检索：语义结果全部低于下限时保留 BM25 并提示', () => {
  const query = { q: '违约金', scope: 'interpretation' };
  const opts = searchQueryOptions(query);
  const bm25 = runSearch(db, { ...opts, page: 1, pageSize: 50 });
  const hybrid = {
    status: 'ready',
    order: bm25.items.map((item) => item.id),
    records: articleById,
    bm25,
    semanticCount: 0,
    semanticRawCount: 50,
  };
  const html = searchPage(db, query, hybrid);

  assert.match(html, /语义无足够相近结果/);
  assert.doesNotMatch(html, /混合检索：BM25 \+ 语义/);
  assert.equal(declaredTotal(html), bm25.total);
  assert.ok(renderedCards(html).length > 0, 'BM25 结果应保留');
});

test('混合检索：BM25 也为 0 且语义全低于下限时显示没有命中', () => {
  const query = { q: '违约金', scope: 'criminal' };
  const opts = searchQueryOptions(query);
  const bm25 = runSearch(db, { ...opts, page: 1, pageSize: 50 });
  const hybrid = {
    status: 'ready',
    order: [],
    records: articleById,
    bm25,
    semanticCount: 0,
    semanticRawCount: 50,
  };
  const html = searchPage(db, query, hybrid);

  assert.match(html, /语义无足够相近结果。/);
  assert.doesNotMatch(html, /已按关键词结果展示/);
  assert.match(html, /没有命中结果/);
  assert.deepEqual(renderedCards(html), []);
});

test('混合检索：没有语义候选时不显示下限提示', () => {
  const query = { q: '违约金', scope: 'interpretation' };
  const opts = searchQueryOptions(query);
  const bm25 = runSearch(db, { ...opts, page: 1, pageSize: 50 });
  const hybrid = {
    status: 'ready',
    order: bm25.items.map((item) => item.id),
    records: articleById,
    bm25,
    semanticCount: 0,
    semanticRawCount: 0,
  };
  const html = searchPage(db, query, hybrid);

  assert.doesNotMatch(html, /语义无足够相近结果/);
  assert.ok(renderedCards(html).length > 0, 'BM25 结果应保留');
});
