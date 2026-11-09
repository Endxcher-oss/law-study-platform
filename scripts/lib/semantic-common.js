/**
 * 语义索引的共享口径：条文排序、构造文本、语料哈希、索引读写与量化。
 * 构建脚本与验收脚本共用；运行期只读取同一格式，见 docs/architecture.md。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MODEL_ID = 'Xenova/bge-small-zh-v1.5';
export const MODEL_FILE = 'onnx/model_int8.onnx';
export const MODEL_SHA256 = 'b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5';
export const DIM = 512;
export const MAX_TOKENS = 512;
export const ORDER = 'article-id-asc';
export const MAGIC = 'LSI1';
export const VERSION = 1;
export const QUERY_INSTRUCTION = '为这个句子生成表示以用于检索相关文章：';

export function articleRecords(db) {
  return db.corpus
    .filter((record) => record.kind === 'article')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function articleText(record) {
  return `《${record.docTitle}》${record.displayNumber} ${record.text}`;
}

export function corpusHash(records) {
  const lines = records.map((record) => `${record.id}\t${articleText(record)}`);
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

export function quantizeVector(vector) {
  let max = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const value = Math.abs(vector[i]);
    if (value > max) max = value;
  }
  const scale = max > 0 ? 127 / max : 1;
  const quantized = new Int8Array(vector.length);
  for (let i = 0; i < vector.length; i += 1) {
    const value = Math.round(vector[i] * scale);
    quantized[i] = value > 127 ? 127 : value < -127 ? -127 : value;
  }
  return { scale, quantized };
}

export function writeIndex(file, count, dim, scales, vectors) {
  const header = Buffer.alloc(16);
  header.write(MAGIC, 0, 'ascii');
  header.writeUInt32LE(VERSION, 4);
  header.writeUInt32LE(count, 8);
  header.writeUInt32LE(dim, 12);
  const scaleBytes = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i += 1) scaleBytes.writeFloatLE(scales[i], i * 4);
  const parts = [header, scaleBytes, Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength)];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat(parts));
}

export function readIndex(file) {
  const buffer = fs.readFileSync(file);
  if (buffer.length < 16) throw new Error('索引文件过短');
  if (buffer.toString('ascii', 0, 4) !== MAGIC) throw new Error('索引 magic 不匹配');
  const version = buffer.readUInt32LE(4);
  if (version !== VERSION) throw new Error(`索引版本不支持：${version}`);
  const count = buffer.readUInt32LE(8);
  const dim = buffer.readUInt32LE(12);
  if (dim <= 0 || dim > 4096) throw new Error(`索引维度异常：${dim}`);
  const expected = 16 + count * 4 + count * dim;
  if (buffer.length !== expected) throw new Error(`索引长度异常：${buffer.length} != ${expected}`);
  const scales = new Float32Array(count);
  for (let i = 0; i < count; i += 1) scales[i] = buffer.readFloatLE(16 + i * 4);
  const vectors = new Int8Array(buffer.buffer, buffer.byteOffset + 16 + count * 4, count * dim);
  return { count, dim, scales, vectors };
}

export function dotWithScale(query, vectors, offset, dim, scale) {
  let sum = 0;
  for (let i = 0; i < dim; i += 1) sum += query[i] * vectors[offset + i];
  return sum / scale;
}
