/**
 * Node 侧 BGE embedder：onnxruntime-node 会话、CLS 池化、L2 归一化与定长批编码。
 * 只服务构建期与验收脚本；浏览器侧实现见 public/semantic/。
 */

import * as ort from 'onnxruntime-node';

import { DIM, MAX_TOKENS, QUERY_INSTRUCTION } from './semantic-common.js';
import { createTokenizer } from './bert-tokenizer.js';

export class NodeEmbedder {
  constructor(session, tokenizer, options = {}) {
    this.session = session;
    this.tokenizer = tokenizer;
    this.batchSize = options.batchSize || 32;
    this.maxLength = options.maxLength || MAX_TOKENS;
  }

  static async create({ modelPath, vocabText, threads = 4, batchSize = 32 } = {}) {
    ort.env.logLevel = 'error';
    const session = await ort.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
      executionMode: 'sequential',
      graphOptimizationLevel: 'all',
    });
    const tokenizer = createTokenizer(vocabText, { maxLength: MAX_TOKENS });
    return new NodeEmbedder(session, tokenizer, { batchSize });
  }

  async encodeBatch(texts, options = {}) {
    const instruction = options.instruction ?? '';
    const maxLength = options.maxLength || this.maxLength;
    const encoded = texts.map((text) => this.tokenizer.encode(`${instruction}${text}`, { maxLength }));
    const rows = encoded.length;
    let width = 0;
    for (const item of encoded) width = Math.max(width, item.inputIds.length);
    const inputIds = new BigInt64Array(rows * width);
    const attentionMask = new BigInt64Array(rows * width);
    const tokenTypeIds = new BigInt64Array(rows * width);
    for (let r = 0; r < rows; r += 1) {
      const item = encoded[r];
      for (let c = 0; c < width; c += 1) {
        const at = r * width + c;
        const keep = c < item.inputIds.length;
        inputIds[at] = BigInt(keep ? item.inputIds[c] : 0);
        attentionMask[at] = BigInt(keep ? 1 : 0);
        tokenTypeIds[at] = BigInt(keep ? item.tokenTypeIds[c] : 0);
      }
    }
    const feeds = {
      input_ids: new ort.Tensor('int64', inputIds, [rows, width]),
      attention_mask: new ort.Tensor('int64', attentionMask, [rows, width]),
      token_type_ids: new ort.Tensor('int64', tokenTypeIds, [rows, width]),
    };
    const output = await this.session.run(feeds);
    const hidden = output.last_hidden_state.data;
    const vectors = [];
    for (let r = 0; r < rows; r += 1) {
      const vector = new Float32Array(DIM);
      const offset = r * width * DIM;
      let norm = 0;
      for (let d = 0; d < DIM; d += 1) {
        const value = hidden[offset + d];
        vector[d] = value;
        norm += value * value;
      }
      norm = Math.sqrt(norm) || 1;
      for (let d = 0; d < DIM; d += 1) vector[d] /= norm;
      vectors.push(vector);
    }
    return { vectors, truncated: encoded.filter((item) => item.truncated).length };
  }

  async encodeOne(text, options = {}) {
    const { vectors } = await this.encodeBatch([text], options);
    return vectors[0];
  }
}

export { QUERY_INSTRUCTION };
