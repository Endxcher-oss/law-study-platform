/**
 * 相似度下限验收：50 条评测集不得掉召回；抢劫 / 抢夺 / 违约金三组 hard-negative 场景达标。
 * 需要模型与语义索引：先运行 npm run setup:models 与 npm run build:semantic。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { getDb } from '../server/db.js';
import { NodeEmbedder } from '../scripts/lib/embedder-node.js';
import { QUERY_INSTRUCTION, articleRecords, readIndex } from '../scripts/lib/semantic-common.js';
import { topK } from '../public/semantic/index.js';
import { aboveFloor, SEMANTIC_MIN_SCORE } from '../public/semantic/config.js';
import { search as runSearch, filterRecordIds } from '../server/search.js';
import { searchQueryOptions } from '../server/pages.js';
import { fuse } from '../public/semantic/fusion.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const MODEL = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5', 'onnx', 'model_int8.onnx');
const VOCAB = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5', 'vocab.txt');
const INDEX = path.join(ROOT, 'db', 'semantic', 'index.bin');
const FLOOR = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'semantic-floor.json'), 'utf8'));
const EVAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'semantic-eval.json'), 'utf8'));
const READY = fs.existsSync(MODEL) && fs.existsSync(VOCAB) && fs.existsSync(INDEX);
const SKIP = READY ? false : '缺少模型或语义索引：先运行 npm run setup:models 与 npm run build:semantic';

let setupPromise = null;
function setup() {
  if (!setupPromise) {
    setupPromise = (async () => {
      const db = getDb();
      const records = articleRecords(db);
      const ids = records.map((record) => record.id);
      const byId = new Map(records.map((record) => [record.id, record]));
      const rowById = new Map(ids.map((id, row) => [id, row]));
      const index = readIndex(INDEX);
      const embedder = await NodeEmbedder.create({
        modelPath: MODEL,
        vocabText: fs.readFileSync(VOCAB, 'utf8'),
      });
      return { records, ids, byId, rowById, index, embedder };
    })();
  }
  return setupPromise;
}

async function keptIds(query, scope) {
  const { ids, byId, rowById, index, embedder } = await setup();
  const allowedIds = scope ? filterRecordIds(byId, { scope }) : null;
  const allowed = allowedIds ? new Uint8Array(index.count) : null;
  if (allowedIds) for (const id of allowedIds) allowed[rowById.get(id)] = 1;
  const vector = await embedder.encodeOne(query, { instruction: QUERY_INSTRUCTION });
  const rows = topK(vector, index, 50, { allowed });
  return aboveFloor(rows, SEMANTIC_MIN_SCORE).map((row) => ids[row.index]);
}

test('相似度下限常量与验收 fixture 一致', () => {
  assert.equal(SEMANTIC_MIN_SCORE, FLOOR.minScore);
});

test('相似度下限不降低 50 条评测的语义 R@10', { skip: SKIP }, async () => {
  const { ids, index, embedder } = await setup();
  const { vectors } = await embedder.encodeBatch(
    EVAL.queries.map((item) => item.query),
    { instruction: QUERY_INSTRUCTION },
  );
  let recall10 = 0;
  for (let i = 0; i < EVAL.queries.length; i += 1) {
    const expected = new Set(EVAL.queries[i].expected);
    const kept = aboveFloor(topK(vectors[i], index, 50), SEMANTIC_MIN_SCORE).map((row) => ids[row.index]);
    if (kept.slice(0, 10).some((id) => expected.has(id))) recall10 += 1;
  }
  assert.equal(recall10, EVAL.queries.length, '下限不得让评测查询掉出 R@10');
});

for (const item of FLOOR.cases) {
  test(`相似度下限 hard-negative：${item.id}`, { skip: SKIP }, async () => {
    const kept = await keptIds(item.query, item.scope);
    const keptSet = new Set(kept);

    if (item.minCount !== undefined) assert.ok(kept.length >= item.minCount, `${item.id} 保留 ${kept.length} 条，少于 ${item.minCount}`);
    if (item.maxCount !== undefined) assert.ok(kept.length <= item.maxCount, `${item.id} 保留 ${kept.length} 条，多于 ${item.maxCount}`);

    if (item.relevant) {
      const hit = item.relevant.filter((id) => keptSet.has(id)).length;
      assert.ok(hit >= item.minRelevant, `${item.id} 相关结果只保留 ${hit} 条，少于 ${item.minRelevant}`);
    }
    if (item.irrelevant) {
      const hit = item.irrelevant.filter((id) => keptSet.has(id));
      assert.ok(hit.length <= item.maxIrrelevant, `${item.id} 无关结果保留 ${hit.length} 条，多于 ${item.maxIrrelevant}：${hit.join(', ')}`);
    }
    for (const id of item.expectPresent || []) {
      assert.ok(keptSet.has(id), `${item.id} 缺少应保留的条文：${id}`);
    }
    if (item.scopeOnly) {
      const { byId } = await setup();
      for (const id of kept) assert.equal(byId.get(id).division, item.scope, `${id} 不在 ${item.scope} 内`);
    }

    const { byId } = await setup();
    const bm25 = runSearch(getDb(), { ...searchQueryOptions({ q: item.query, scope: item.scope }), page: 1, pageSize: 200 });
    const bm25Ids = bm25.items.filter((row) => row.kind === 'article').slice(0, 50).map((row) => row.id);
    const mixed = fuse(bm25Ids, kept, { k: 60 }).order;
    for (const id of item.expectPresent || []) {
      assert.ok(mixed.includes(id), `${item.id} 混合结果缺少应保留的条文：${id}`);
    }
    if (item.scope) {
      if (item.maxCount === 0) assert.equal(mixed.length, 0, `${item.id} 混合结果应为 0`);
      if (item.scopeOnly) {
        for (const id of mixed) assert.equal(byId.get(id).division, item.scope, `${item.id} 混合结果越界：${id}`);
      }
    }
  });
}
