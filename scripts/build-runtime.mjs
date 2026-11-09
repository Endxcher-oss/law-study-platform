/**
 * 打包浏览器语义运行时：public/semantic/* → build/semantic.bundle.js（IIFE）。
 * ORT wasm 单独由导出脚本内嵌；本文件只产出 JS。细节见 docs/portable-file.md。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build', 'semantic.bundle.js');

const BANNER = `/* 法律学习平台语义检索运行时。
 * 含 ONNX Runtime Web（MIT，Copyright (c) Microsoft Corporation）与
 * BGE-small-zh-v1.5 分词/检索口径（模型 MIT，BAAI/FlagEmbedding）。
 * 模型与 wasm 由单文件以 gzip+base64 注入，运行期不联网。
 */`;

async function main() {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'public', 'semantic', 'runtime.js')],
    outfile: OUT,
    bundle: true,
    format: 'iife',
    globalName: 'LawSemantic',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    banner: { js: BANNER },
    define: { 'import.meta.url': JSON.stringify('file:///index.html') },
    logLevel: 'warning',
  });
  if (result.errors.length) throw new Error(result.errors.map((error) => error.text).join('\n'));
  const size = fs.statSync(OUT).size;
  console.log(`语义运行时：${path.relative(ROOT, OUT)}（${(size / 1024).toFixed(1)} KB）`);
}

main().catch((error) => {
  console.error(`打包语义运行时失败：${error.message}`);
  process.exitCode = 1;
});
