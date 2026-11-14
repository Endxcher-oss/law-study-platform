/**
 * 浏览器语义检索运行时入口：init(payload) / search(query, { topK, allowedIds }) / ready。
 * 懒加载、失败即降级，运行期不发起网络请求；细节见 docs/portable-file.md。
 */

import { createTokenizer } from './tokenizer.js';
import { createSession, ort } from './ort-loader.js';
import { parseIndex, topK } from './index.js';
import { fuse } from './fusion.js';
import { aboveFloor } from './config.js';

export { fuse };

export let ready = false;
let state = null;
let initPromise = null;
let failure = null;

export function status() {
  return { ready, failed: Boolean(failure), error: failure ? failure.message : null, count: state ? state.count : 0 };
}

async function doInit(payload) {
  const meta = payload.meta || {};
  const ids = payload.ids;
  if (!Array.isArray(ids) || !ids.length) throw new Error('缺少条文 id 列表');
  const tokenizer = createTokenizer(payload.vocab, { maxLength: meta.maxTokens || 512 });
  const index = parseIndex(payload.index);
  if (index.dim !== (meta.dim || index.dim)) throw new Error('语义索引维度与 meta 不一致');
  if (index.count !== ids.length) throw new Error(`语义索引条数 ${index.count} 与条文数 ${ids.length} 不一致`);
  const session = await createSession(new Uint8Array(payload.model), payload.wasm);
  const rowById = new Map();
  ids.forEach((id, row) => rowById.set(id, row));
  state = {
    session,
    tokenizer,
    index,
    ids,
    rowById,
    instruction: meta.queryInstruction || '',
    maxLength: meta.maxTokens || 512,
    count: index.count,
  };
  ready = true;
  return state;
}

export function init(payload) {
  if (ready) return Promise.resolve(state);
  if (failure) return Promise.reject(failure);
  if (!initPromise) {
    initPromise = doInit(payload).catch((error) => {
      failure = error;
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

function prepareInputs(tokenizer, text, maxLength) {
  const encoded = tokenizer.encode(text, { maxLength });
  const length = encoded.inputIds.length;
  const inputIds = new BigInt64Array(length);
  const attentionMask = new BigInt64Array(length);
  const tokenTypeIds = new BigInt64Array(length);
  for (let i = 0; i < length; i += 1) {
    inputIds[i] = BigInt(encoded.inputIds[i]);
    attentionMask[i] = 1n;
    tokenTypeIds[i] = 0n;
  }
  return { inputIds, attentionMask, tokenTypeIds, length };
}

async function embedQuery(text) {
  const { tokenizer, session, instruction, maxLength } = state;
  const input = prepareInputs(tokenizer, instruction + text, maxLength);
  const feeds = {
    input_ids: new ort.Tensor('int64', input.inputIds, [1, input.length]),
    attention_mask: new ort.Tensor('int64', input.attentionMask, [1, input.length]),
    token_type_ids: new ort.Tensor('int64', input.tokenTypeIds, [1, input.length]),
  };
  const output = await session.run(feeds);
  const hidden = output.last_hidden_state.data;
  const vector = new Float32Array(state.index.dim);
  let norm = 0;
  for (let d = 0; d < vector.length; d += 1) {
    const value = hidden[d];
    vector[d] = value;
    norm += value * value;
  }
  norm = Math.sqrt(norm) || 1;
  for (let d = 0; d < vector.length; d += 1) vector[d] /= norm;
  return vector;
}

function allowedMask(ids) {
  const mask = new Uint8Array(state.index.count);
  for (const id of ids) {
    const row = state.rowById.get(id);
    if (row !== undefined) mask[row] = 1;
  }
  return mask;
}

export async function search(query, options = {}) {
  if (!ready) throw failure || new Error('语义检索未初始化');
  const text = String(query || '').trim();
  if (!text) return { ids: [], scores: [], ms: 0, rawCount: 0 };
  const started = performance.now();
  const vector = await embedQuery(text);
  const allowed = options.allowedIds == null ? null : allowedMask(options.allowedIds);
  const top = topK(vector, state.index, options.topK || 50, { allowed });
  const kept = aboveFloor(top);
  const result = kept.map((row) => state.ids[row.index]);
  return { ids: result, scores: kept.map((row) => row.score), ms: performance.now() - started, rawCount: top.length };
}
