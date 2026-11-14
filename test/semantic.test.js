/**
 * 语义索引与检索组件测试：索引格式、与 db 的一致性、RRF 融合与评测集完整性。
 * 端到端构建与指标见 db/reports/semantic.json；口径见 docs/rag-acceptance.md。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { getDb } from '../server/db.js';
import { articleRecords, corpusHash, readIndex, writeIndex } from '../scripts/lib/semantic-common.js';
import { parseIndex, topK } from '../public/semantic/index.js';
import { fuse } from '../public/semantic/fusion.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const META = path.join(ROOT, 'db', 'semantic', 'meta.json');
const INDEX = path.join(ROOT, 'db', 'semantic', 'index.bin');
const EVAL = path.join(ROOT, 'test', 'fixtures', 'semantic-eval.json');

function requireArtifacts() {
  assert.ok(fs.existsSync(INDEX), '缺少 db/semantic/index.bin：先运行 npm run build:semantic');
  assert.ok(fs.existsSync(META), '缺少 db/semantic/meta.json：先运行 npm run build:semantic');
  return { meta: JSON.parse(fs.readFileSync(META, 'utf8')), index: readIndex(INDEX) };
}

test('语义索引的计数、维度与排序与 meta 一致', () => {
  const { meta, index } = requireArtifacts();
  assert.equal(meta.version, 1);
  assert.equal(meta.count, 31311);
  assert.equal(meta.dim, 512);
  assert.equal(meta.order, 'article-id-asc');
  assert.equal(index.count, meta.count);
  assert.equal(index.dim, meta.dim);
  assert.equal(meta.dtype, 'int8');
  assert.equal(meta.pooling, 'cls');
  assert.equal(meta.normalized, true);
  assert.equal(meta.maxTokens, 512);
  assert.ok(meta.truncated / meta.count <= 0.02, '截断比例超过 2%');
});

test('索引与 db 重算的 corpusHash 一致，scale 全部为正且有限', () => {
  const { meta, index } = requireArtifacts();
  const db = getDb();
  assert.equal(corpusHash(articleRecords(db)), meta.corpusHash);
  for (let i = 0; i < index.count; i += 1) {
    assert.ok(Number.isFinite(index.scales[i]) && index.scales[i] > 0, `第 ${i} 条 scale 异常`);
  }
});

test('浏览器索引解析器能读取同一份索引', () => {
  const { meta } = requireArtifacts();
  const bytes = fs.readFileSync(INDEX);
  const parsed = parseIndex(bytes);
  assert.equal(parsed.count, meta.count);
  assert.equal(parsed.dim, meta.dim);
  assert.equal(parsed.vectors.length, meta.count * meta.dim);
});

test('RRF 融合：同分按 BM25 名次、再按条文 id 稳定排序', () => {
  const { order, rows } = fuse(['b', 'a', 'c'], ['c', 'd'], { k: 60 });
  assert.deepEqual(order, ['c', 'b', 'a', 'd']);
  assert.equal(rows[0].score, 1 / 63 + 1 / 61);
  const again = fuse(['b', 'a', 'c'], ['c', 'd'], { k: 60 });
  assert.deepEqual(again.order, order);
  assert.deepEqual(fuse([], ['b', 'a']).order, ['b', 'a']);
  assert.deepEqual(fuse(['a'], []).order, ['a']);
});

test('topK 在合成索引上返回稳定顺序', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'law-semantic-'));
  const file = path.join(dir, 'index.bin');
  try {
    const count = 4;
    const dim = 4;
    const scales = new Float32Array([1, 1, 1, 1]);
    const vectors = Int8Array.from([
      10, 0, 0, 0,
      0, 10, 0, 0,
      5, 5, 0, 0,
      -10, 0, 0, 0,
    ]);
    writeIndex(file, count, dim, scales, vectors);
    const index = parseIndex(fs.readFileSync(file));
    const query = Float32Array.from([1, 0, 0, 0]);
    assert.deepEqual(topK(query, index, 2).map((row) => row.index), [0, 2]);
    assert.deepEqual(topK(query, index, 2).map((row) => Math.round(row.score)), [10, 5]);

    const allowed = Uint8Array.from([0, 1, 0, 1]);
    assert.deepEqual(topK(query, index, 2, { allowed }).map((row) => row.index), [1, 3], '只能返回允许的行');
    assert.deepEqual(topK(query, index, 2, { allowed: new Uint8Array(count) }), [], '没有允许行时返回空');
    assert.throws(() => topK(query, index, 2, { allowed: new Uint8Array(1) }), /长度/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('评测集 50 条、查询不含条号、expected 指向真实条文', () => {
  const fixture = JSON.parse(fs.readFileSync(EVAL, 'utf8'));
  const db = getDb();
  assert.equal(fixture.queries.length, 50);
  const seen = new Set();
  for (const item of fixture.queries) {
    assert.ok(!seen.has(item.id), `id 重复：${item.id}`);
    seen.add(item.id);
    assert.ok(!/\d+\s*条|第[一二三四五六七八九十百千零〇两]+条/.test(item.query), `查询含条号：${item.id}`);
    assert.ok(item.expected.length >= 1 && item.expected.length <= 3);
    for (const id of item.expected) assert.ok(db.articles.has(id), `不存在的条文：${id}`);
  }
});
