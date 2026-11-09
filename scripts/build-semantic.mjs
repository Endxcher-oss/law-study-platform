/**
 * 构建条文语义索引：按条文 id 字典序编码 31,311 条条文，量化后写入 db/semantic/。
 * 索引格式、模型口径与截断策略见 docs/architecture.md；运行期读取见 public/semantic/。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDb } from '../server/db.js';
import { createTokenizer } from './lib/bert-tokenizer.js';
import { NodeEmbedder } from './lib/embedder-node.js';
import {
  DIM,
  MAX_TOKENS,
  MODEL_FILE,
  MODEL_ID,
  MODEL_SHA256,
  ORDER,
  QUERY_INSTRUCTION,
  articleRecords,
  articleText,
  corpusHash,
  quantizeVector,
  writeIndex,
} from './lib/semantic-common.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_DIR = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5');
const OUT_DIR = path.join(ROOT, 'db', 'semantic');

function parseArgs(argv) {
  const options = { limit: 0, threads: 4, instruction: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit') options.limit = Number(argv[++i]);
    else if (arg.startsWith('--limit=')) options.limit = Number(arg.slice(8));
    else if (arg === '--threads') options.threads = Number(argv[++i]);
    else if (arg.startsWith('--threads=')) options.threads = Number(arg.slice(10));
    else if (arg === '--no-instruction') options.instruction = false;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  if (!Number.isInteger(options.limit) || options.limit < 0) throw new Error('--limit 必须是非负整数');
  if (!Number.isInteger(options.threads) || options.threads < 1) throw new Error('--threads 必须是正整数');
  return options;
}

function ensureModel() {
  const modelPath = path.join(MODEL_DIR, MODEL_FILE);
  const vocabPath = path.join(MODEL_DIR, 'vocab.txt');
  if (!fs.existsSync(modelPath) || !fs.existsSync(vocabPath)) {
    throw new Error(`模型文件缺失。先运行：npm run setup:models\n  期望目录：${path.relative(ROOT, MODEL_DIR)}`);
  }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(modelPath)).digest('hex');
  if (actual !== MODEL_SHA256) {
    throw new Error(`模型 SHA256 不匹配：期望 ${MODEL_SHA256}，实际 ${actual}。重新运行 npm run setup:models`);
  }
  return { modelPath, vocabText: fs.readFileSync(vocabPath, 'utf8') };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[index];
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node scripts/build-semantic.mjs [--limit N] [--threads N] [--no-instruction]');
    return;
  }
  const startedAt = new Date();
  const clock = performance.now();
  const { modelPath, vocabText } = ensureModel();
  const db = getDb();
  const all = articleRecords(db);
  const records = options.limit > 0 ? all.slice(0, options.limit) : all;
  if (!records.length) throw new Error('没有可编码的条文');

  const tokenizer = createTokenizer(vocabText, { maxLength: MAX_TOKENS });
  const texts = records.map(articleText);
  let truncatedByTokenize = 0;
  const lengths = texts.map((text) => {
    const encoded = tokenizer.encode(text, { maxLength: MAX_TOKENS });
    if (encoded.truncated) truncatedByTokenize += 1;
    return encoded.length;
  });
  const sortedLengths = [...lengths].sort((a, b) => a - b);
  console.log(
    `准备编码 ${records.length} 条（模型 ${MODEL_ID}，${options.threads} 线程，maxTokens ${MAX_TOKENS}）；` +
      `词元长度 p50=${percentile(sortedLengths, 0.5)} p90=${percentile(sortedLengths, 0.9)} max=${sortedLengths[sortedLengths.length - 1]}；` +
      `预估截断 ${truncatedByTokenize} 条（${((truncatedByTokenize / records.length) * 100).toFixed(2)}%）`,
  );

  const embedder = await NodeEmbedder.create({ modelPath, vocabText, threads: options.threads });
  const order = records.map((record, index) => index).sort((a, b) => lengths[a] - lengths[b] || a - b);
  const vectors = new Int8Array(records.length * DIM);
  const scales = new Float32Array(records.length);
  const batchSize = 32;
  let truncated = 0;
  let done = 0;
  let lastLog = performance.now();

  for (let start = 0; start < order.length; start += batchSize) {
    const slice = order.slice(start, start + batchSize);
    const { vectors: encoded, truncated: batchTruncated } = await embedder.encodeBatch(
      slice.map((index) => texts[index]),
      { maxLength: MAX_TOKENS },
    );
    truncated += batchTruncated;
    for (let i = 0; i < slice.length; i += 1) {
      const index = slice[i];
      const { scale, quantized } = quantizeVector(encoded[i]);
      scales[index] = scale;
      vectors.set(quantized, index * DIM);
    }
    done += slice.length;
    const now = performance.now();
    if (now - lastLog >= 2000 || done === records.length) {
      const elapsed = (now - clock) / 1000;
      const rate = done / elapsed;
      const eta = rate > 0 ? (records.length - done) / rate : 0;
      console.log(
        `  进度 ${done}/${records.length}（${((done / records.length) * 100).toFixed(1)}%）` +
          ` ${elapsed.toFixed(1)}s，${rate.toFixed(1)} 条/s，剩余约 ${eta.toFixed(0)}s，截断累计 ${truncated}`,
      );
      lastLog = now;
    }
  }

  const hash = corpusHash(records);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  writeIndex(path.join(OUT_DIR, 'index.bin'), records.length, DIM, scales, vectors);
  const meta = {
    version: 1,
    model: MODEL_ID,
    modelSha256: MODEL_SHA256,
    tokenizerSha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(MODEL_DIR, 'vocab.txt'))).digest('hex'),
    dim: DIM,
    count: records.length,
    order: ORDER,
    dtype: 'int8',
    pooling: 'cls',
    normalized: true,
    maxTokens: MAX_TOKENS,
    queryInstruction: options.instruction ? QUERY_INSTRUCTION : null,
    truncated,
    corpusHash: hash,
    builtAt: startedAt.toISOString(),
  };
  fs.writeFileSync(path.join(OUT_DIR, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);

  const seconds = ((performance.now() - clock) / 1000).toFixed(1);
  const indexSize = fs.statSync(path.join(OUT_DIR, 'index.bin')).size;
  console.log(
    `完成：count=${records.length} dim=${DIM} truncated=${truncated}（${((truncated / records.length) * 100).toFixed(2)}%）` +
      ` 耗时 ${seconds}s，index.bin ${(indexSize / 1048576).toFixed(1)} MB，corpusHash ${hash.slice(0, 16)}…`,
  );
  if (truncated / records.length > 0.02) console.warn('警告：截断比例超过 2%，按方案需要重新评估切块方案。');
}

main().catch((error) => {
  console.error(`构建语义索引失败：${error.message}`);
  process.exitCode = 1;
});
