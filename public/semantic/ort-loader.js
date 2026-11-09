/**
 * ORT Web 装载：wasm 以 ArrayBuffer 注入，单线程、禁用 proxy，运行期不 fetch。
 * 兼容性与 file:// 边界见 docs/portable-file.md。
 */

import * as ort from 'onnxruntime-web/wasm';

export { ort };

export async function createSession(modelBinary, wasmBinary) {
  ort.env.logLevel = 'error';
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmBinary = wasmBinary;
  return ort.InferenceSession.create(modelBinary, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
}
