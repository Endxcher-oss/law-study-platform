/**
 * 浏览器侧语义索引：解析 LSI1 格式、int8 点积与 top-k；allowed 掩码把召回收窄到检索页筛过的条文。
 * 文件格式与量化口径见 docs/architecture.md。
 */

const MAGIC = 'LSI1';
const VERSION = 1;

export function parseIndex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 16) throw new Error('语义索引过短');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== MAGIC) throw new Error('语义索引 magic 不匹配');
  const version = view.getUint32(4, true);
  if (version !== VERSION) throw new Error(`语义索引版本不支持：${version}`);
  const count = view.getUint32(8, true);
  const dim = view.getUint32(12, true);
  if (!count || dim <= 0 || dim > 4096) throw new Error('语义索引维度异常');
  const expected = 16 + count * 4 + count * dim;
  if (bytes.byteLength !== expected) throw new Error('语义索引长度异常');
  const scales = new Float32Array(count);
  for (let i = 0; i < count; i += 1) scales[i] = view.getFloat32(16 + i * 4, true);
  const vectors = new Int8Array(bytes.buffer, bytes.byteOffset + 16 + count * 4, count * dim);
  return { count, dim, scales, vectors };
}

export function topK(query, index, k = 50, options = {}) {
  const { count, dim, scales, vectors } = index;
  const allowed = options.allowed || null;
  if (allowed && allowed.length !== count) throw new Error('语义索引 allowed 掩码长度不一致');
  const limit = Math.min(k, count);
  const heap = [];
  for (let row = 0; row < count; row += 1) {
    if (allowed && !allowed[row]) continue;
    let dot = 0;
    const offset = row * dim;
    for (let d = 0; d < dim; d += 1) dot += query[d] * vectors[offset + d];
    const score = dot / scales[row];
    if (heap.length < limit) {
      heap.push({ index: row, score });
      bubbleUp(heap, heap.length - 1);
    } else if (score > heap[0].score) {
      heap[0] = { index: row, score };
      sinkDown(heap, 0);
    }
  }
  heap.sort((a, b) => b.score - a.score || a.index - b.index);
  return heap;
}

function bubbleUp(heap, at) {
  while (at > 0) {
    const parent = (at - 1) >> 1;
    if (compare(heap[at], heap[parent]) >= 0) break;
    [heap[at], heap[parent]] = [heap[parent], heap[at]];
    at = parent;
  }
}

function sinkDown(heap, at) {
  for (;;) {
    const left = at * 2 + 1;
    const right = left + 1;
    let smallest = at;
    if (left < heap.length && compare(heap[left], heap[smallest]) < 0) smallest = left;
    if (right < heap.length && compare(heap[right], heap[smallest]) < 0) smallest = right;
    if (smallest === at) break;
    [heap[at], heap[smallest]] = [heap[smallest], heap[at]];
    at = smallest;
  }
}

function compare(a, b) {
  return a.score - b.score || a.index - b.index;
}
