/**
 * 语义索引验收脚本：索引完整性、50 条评测集的 BM25 / 语义 / 混合指标、延迟与稳定性。
 * 报告写入 db/reports/semantic.json；指标定义见 docs/rag-acceptance.md。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDb } from '../server/db.js';
import { search as runSearch } from '../server/search.js';
import { NodeEmbedder } from './lib/embedder-node.js';
import {
  DIM,
  MODEL_FILE,
  MODEL_ID,
  MODEL_SHA256,
  ORDER,
  articleRecords,
  corpusHash,
  readIndex,
} from './lib/semantic-common.js';
import { fuse } from '../public/semantic/fusion.js';
import { topK } from '../public/semantic/index.js';
import { aboveFloor, SEMANTIC_MIN_SCORE } from '../public/semantic/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_DIR = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5');
const INDEX_DIR = path.join(ROOT, 'db', 'semantic');
const EVAL_FILE = path.join(ROOT, 'test', 'fixtures', 'semantic-eval.json');
const REPORT_FILE = path.join(ROOT, 'db', 'reports', 'semantic.json');

const THRESHOLDS = {
  semanticRecall10: 0.7,
  semanticMrr: 0.45,
  mixedRecall10OverBm25: 0.1,
  mixedRecall10: 0.7,
  nodeEncodeP50: 150,
  nodeEndToEndP50: 250,
  maxTruncatedRatio: 0.02,
};

function parseArgs(argv) {
  const options = { compareInstruction: false, topK: 50 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--compare-instruction') options.compareInstruction = true;
    else if (argv[i] === '--topk') options.topK = Number(argv[++i]);
    else if (argv[i].startsWith('--topk=')) options.topK = Number(argv[i].slice(7));
  }
  return options;
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}

function evaluate(rankedIds, expected) {
  const expectedSet = new Set(expected);
  const top10 = rankedIds.slice(0, 10);
  const recall10 = top10.some((id) => expectedSet.has(id)) ? 1 : 0;
  let mrr = 0;
  for (let i = 0; i < rankedIds.length; i += 1) {
    if (expectedSet.has(rankedIds[i])) {
      mrr = 1 / (i + 1);
      break;
    }
  }
  return { recall10, mrr };
}

function summarize(rows) {
  const n = rows.length || 1;
  return {
    recall10: rows.reduce((sum, row) => sum + row.recall10, 0) / n,
    mrr: rows.reduce((sum, row) => sum + row.mrr, 0) / n,
  };
}

function loadEval() {
  const fixture = JSON.parse(fs.readFileSync(EVAL_FILE, 'utf8'));
  if (!Array.isArray(fixture.queries) || fixture.queries.length !== 50) throw new Error('评测集必须包含 50 条查询');
  const db = getDb();
  const seen = new Set();
  for (const item of fixture.queries) {
    if (seen.has(item.id)) throw new Error(`评测集 id 重复：${item.id}`);
    seen.add(item.id);
    if (!item.query || item.query.trim().length < 4) throw new Error(`查询过短：${item.id}`);
    if (/\d+\s*条|第[一二三四五六七八九十百千零〇两]+条/.test(item.query)) throw new Error(`查询含条号：${item.id}`);
    if (!Array.isArray(item.expected) || !item.expected.length || item.expected.length > 3) throw new Error(`expected 数量不合法：${item.id}`);
    for (const id of item.expected) if (!db.articles.has(id)) throw new Error(`expected 指向不存在的条文：${id}（${item.id}）`);
  }
  return fixture.queries;
}

function bm25Top(db, query, limit = 50) {
  const res = runSearch(db, { q: query, pageSize: 200 });
  return res.items.filter((item) => item.kind === 'article').slice(0, limit).map((item) => item.id);
}

function semanticTop(index, vector, limit) {
  return topK(vector, index, limit).map((row) => row.index);
}

function compareMetrics(rows, topKValue) {
  return { topK: topKValue, ...summarize(rows) };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const startedAt = new Date();
  const clock = performance.now();
  const db = getDb();
  const meta = JSON.parse(fs.readFileSync(path.join(INDEX_DIR, 'meta.json'), 'utf8'));
  const index = readIndex(path.join(INDEX_DIR, 'index.bin'));
  const records = articleRecords(db);
  const ids = records.map((record) => record.id);

  const checks = [];
  const fail = (name, message) => checks.push({ name, ok: false, message });
  const ok = (name, message) => checks.push({ name, ok: true, message });

  for (const field of ['version', 'model', 'modelSha256', 'tokenizerSha256', 'dim', 'count', 'order', 'dtype', 'pooling', 'normalized', 'maxTokens', 'queryInstruction', 'truncated', 'corpusHash', 'builtAt']) {
    if (!(field in meta)) fail('meta 字段', `缺少 ${field}`);
  }
  if (meta.model !== MODEL_ID) fail('模型', `meta.model=${meta.model}`);
  if (meta.modelSha256 !== MODEL_SHA256) fail('模型哈希', `meta.modelSha256=${meta.modelSha256}`);
  if (meta.dim !== DIM) fail('维度', `meta.dim=${meta.dim}`);
  if (meta.order !== ORDER) fail('排序', `meta.order=${meta.order}`);
  if (meta.dtype !== 'int8') fail('量化类型', `meta.dtype=${meta.dtype}`);
  if (index.dim !== DIM || index.count !== meta.count) fail('索引结构', `index ${index.count}×${index.dim}，meta ${meta.count}×${meta.dim}`);
  if (index.count !== ids.length) fail('索引覆盖', `索引 ${index.count} 条，db 条文 ${ids.length} 条`);
  if (meta.count !== ids.length) fail('meta 计数', `meta.count=${meta.count}，db 条文 ${ids.length} 条`);

  let badScales = 0;
  for (let i = 0; i < index.count; i += 1) {
    const scale = index.scales[i];
    if (!(scale > 0) || !Number.isFinite(scale)) badScales += 1;
  }
  if (badScales) fail('量化比例', `${badScales} 条 scale 非正或非有限`);

  const actualHash = corpusHash(records);
  if (actualHash !== meta.corpusHash) fail('语料哈希', `db 重算 ${actualHash} != meta ${meta.corpusHash}`);
  const truncatedRatio = meta.count ? meta.truncated / meta.count : 1;
  if (truncatedRatio > THRESHOLDS.maxTruncatedRatio) fail('截断比例', `${(truncatedRatio * 100).toFixed(2)}% > 2%`);
  if (!fs.existsSync(path.join(MODEL_DIR, MODEL_FILE))) fail('模型文件', '缺少 data/models 权重，先运行 npm run setup:models');
  else {
    const actual = crypto.createHash('sha256').update(fs.readFileSync(path.join(MODEL_DIR, MODEL_FILE))).digest('hex');
    if (actual !== MODEL_SHA256) fail('模型文件哈希', actual);
  }

  const queries = loadEval();
  const embedder = await NodeEmbedder.create({
    modelPath: path.join(MODEL_DIR, MODEL_FILE),
    vocabText: fs.readFileSync(path.join(MODEL_DIR, 'vocab.txt'), 'utf8'),
    threads: 4,
  });

  const bm25Rows = [];
  const bm25TopIds = [];
  for (const item of queries) {
    const order = bm25Top(db, item.query, 50);
    bm25TopIds.push(order);
    bm25Rows.push(evaluate(order, item.expected));
  }

  const encodings = [];
  const encodeTimes = [];
  const endToEndTimes = [];
  for (const item of queries) {
    const begin = performance.now();
    const vector = await embedder.encodeOne(item.query, { instruction: meta.queryInstruction || '' });
    const afterEncode = performance.now();
    const rows = topK(vector, index, 50);
    const order = rows.map((row) => row.index);
    const flooredOrder = aboveFloor(rows).map((row) => row.index);
    const afterScan = performance.now();
    encodeTimes.push(afterEncode - begin);
    endToEndTimes.push(afterScan - begin);
    encodings.push({ vector, order, flooredOrder });
  }

  const semanticRows = [];
  const mixedRows = [];
  const floorSemanticRows = [];
  const floorMixedRows = [];
  const perQuery = [];
  for (let i = 0; i < queries.length; i += 1) {
    const item = queries[i];
    const semanticIds = encodings[i].order.map((row) => ids[row]);
    const flooredIds = encodings[i].flooredOrder.map((row) => ids[row]);
    const mixed = fuse(bm25TopIds[i], semanticIds, { k: 60 }).order;
    const mixedFloored = fuse(bm25TopIds[i], flooredIds, { k: 60 }).order;
    const semanticMetrics = evaluate(semanticIds, item.expected);
    const mixedMetrics = evaluate(mixed, item.expected);
    const floorSemanticMetrics = evaluate(flooredIds, item.expected);
    const floorMixedMetrics = evaluate(mixedFloored, item.expected);
    const bm25Metrics = bm25Rows[i];
    semanticRows.push(semanticMetrics);
    mixedRows.push(mixedMetrics);
    floorSemanticRows.push(floorSemanticMetrics);
    floorMixedRows.push(floorMixedMetrics);
    perQuery.push({
      id: item.id,
      query: item.query,
      expected: item.expected,
      bm25Top10: bm25TopIds[i].slice(0, 10),
      semanticTop10: semanticIds.slice(0, 10),
      mixedTop10: mixed.slice(0, 10),
      floorSemanticTop10: flooredIds.slice(0, 10),
      floorMixedTop10: mixedFloored.slice(0, 10),
      bm25: bm25Metrics,
      semantic: semanticMetrics,
      mixed: mixedMetrics,
      floorSemantic: floorSemanticMetrics,
      floorMixed: floorMixedMetrics,
    });
  }

  const bm25Metrics = summarize(bm25Rows);
  const semanticMetrics = summarize(semanticRows);
  const mixedMetrics = summarize(mixedRows);
  const floorSemanticMetrics = summarize(floorSemanticRows);
  const floorMixedMetrics = summarize(floorMixedRows);

  const stability = [];
  for (const i of [0, 12, 30]) {
    const item = queries[i];
    const runs = [];
    for (let n = 0; n < 3; n += 1) {
      const vector = await embedder.encodeOne(item.query, { instruction: meta.queryInstruction || '' });
      runs.push(semanticTop(index, vector, 10).join(','));
    }
    stability.push({ id: item.id, stable: runs[0] === runs[1] && runs[1] === runs[2], runs });
  }

  let instructionComparison = null;
  if (options.compareInstruction) {
    const instructionRows = [];
    for (const item of queries) {
      const vector = await embedder.encodeOne(item.query, { instruction: '' });
      const semanticIds = semanticTop(index, vector, options.topK).map((row) => ids[row]);
      const mixed = fuse(bm25TopIds[queries.indexOf(item)], semanticIds, { k: 60 }).order;
      instructionRows.push({
        id: item.id,
        semantic: evaluate(semanticIds, item.expected),
        mixed: evaluate(mixed, item.expected),
      });
    }
    instructionComparison = {
      semantic: summarize(instructionRows.map((row) => row.semantic)),
      mixed: summarize(instructionRows.map((row) => row.mixed)),
    };
  }

  const metrics = {
    bm25: bm25Metrics,
    semantic: semanticMetrics,
    mixed: mixedMetrics,
    floor: {
      minScore: SEMANTIC_MIN_SCORE,
      semantic: floorSemanticMetrics,
      mixed: floorMixedMetrics,
    },
    deltas: {
      mixedRecall10OverBm25: mixedMetrics.recall10 - bm25Metrics.recall10,
      mixedMrrOverBm25: mixedMetrics.mrr - bm25Metrics.mrr,
    },
  };
  const latency = {
    encodeP50: percentile(encodeTimes, 0.5),
    encodeP95: percentile(encodeTimes, 0.95),
    endToEndP50: percentile(endToEndTimes, 0.5),
    endToEndP95: percentile(endToEndTimes, 0.95),
  };
  const verdict = {
    semanticRecall10: semanticMetrics.recall10 >= THRESHOLDS.semanticRecall10,
    semanticMrr: semanticMetrics.mrr >= THRESHOLDS.semanticMrr,
    mixedRecall10OverBm25: metrics.deltas.mixedRecall10OverBm25 >= THRESHOLDS.mixedRecall10OverBm25,
    mixedRecall10: mixedMetrics.recall10 >= THRESHOLDS.mixedRecall10,
    mixedMrr: mixedMetrics.mrr >= bm25Metrics.mrr,
    floorSemanticRecall10: floorSemanticMetrics.recall10 >= semanticMetrics.recall10,
    floorMixedRecall10: floorMixedMetrics.recall10 >= mixedMetrics.recall10,
    stability: stability.every((row) => row.stable),
    nodeEncodeP50: latency.encodeP50 <= THRESHOLDS.nodeEncodeP50,
    nodeEndToEndP50: latency.endToEndP50 <= THRESHOLDS.nodeEndToEndP50,
    truncatedRatio: truncatedRatio <= THRESHOLDS.maxTruncatedRatio,
    corpusHash: actualHash === meta.corpusHash,
    scales: badScales === 0,
  };

  const report = {
    generatedAt: startedAt.toISOString(),
    index: { model: meta.model, count: meta.count, dim: meta.dim, order: meta.order, truncated: meta.truncated, corpusHash: meta.corpusHash, queryInstruction: meta.queryInstruction },
    eval: { file: path.relative(ROOT, EVAL_FILE), count: queries.length },
    metrics,
    thresholds: THRESHOLDS,
    latency,
    stability,
    checks,
    verdict,
    instructionComparison,
    perQuery,
    durationMs: Math.round(performance.now() - clock),
  };
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`);

  console.log(`索引：count=${meta.count} dim=${meta.dim} order=${meta.order} truncated=${meta.truncated}`);
  console.log(`BM25    R@10=${bm25Metrics.recall10.toFixed(3)} MRR=${bm25Metrics.mrr.toFixed(3)}`);
  console.log(`语义    R@10=${semanticMetrics.recall10.toFixed(3)} MRR=${semanticMetrics.mrr.toFixed(3)}`);
  console.log(`混合    R@10=${mixedMetrics.recall10.toFixed(3)} MRR=${mixedMetrics.mrr.toFixed(3)}（相对 BM25 R@10 ${metrics.deltas.mixedRecall10OverBm25 >= 0 ? '+' : ''}${metrics.deltas.mixedRecall10OverBm25.toFixed(3)}）`);
  console.log(`下限    ${SEMANTIC_MIN_SCORE} 语义 R@10=${floorSemanticMetrics.recall10.toFixed(3)} MRR=${floorSemanticMetrics.mrr.toFixed(3)}；混合 R@10=${floorMixedMetrics.recall10.toFixed(3)} MRR=${floorMixedMetrics.mrr.toFixed(3)}`);
  console.log(`延迟    encode p50=${latency.encodeP50.toFixed(1)}ms p95=${latency.encodeP95.toFixed(1)}ms；端到端 p50=${latency.endToEndP50.toFixed(1)}ms p95=${latency.endToEndP95.toFixed(1)}ms`);
  console.log(`稳定性  ${stability.map((row) => `${row.id}:${row.stable ? 'OK' : 'FAIL'}`).join(' ')}`);
  if (instructionComparison) console.log(`无指令  语义 R@10=${instructionComparison.semantic.recall10.toFixed(3)} MRR=${instructionComparison.semantic.mrr.toFixed(3)}；混合 R@10=${instructionComparison.mixed.recall10.toFixed(3)} MRR=${instructionComparison.mixed.mrr.toFixed(3)}`);
  const failedChecks = checks.filter((check) => !check.ok);
  if (failedChecks.length) for (const check of failedChecks) console.log(`检查失败：${check.name} — ${check.message}`);
  console.log(`报告：${path.relative(ROOT, REPORT_FILE)}`);
  const failedVerdict = Object.entries(verdict).filter(([, value]) => !value).map(([key]) => key);
  if (failedVerdict.length) console.log(`未达标：${failedVerdict.join(', ')}`);
  else console.log('全部自测指标达标。');
  if (failedChecks.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`语义验收失败：${error.message}`);
  process.exitCode = 1;
});
