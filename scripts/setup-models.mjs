/**
 * 下载并校验 BGE-small-zh-v1.5 的 ONNX 权重、词表与分词配置。
 * 产物落在 data/models/（已忽略提交），来源、许可与校验口径见 docs/portable-file.md。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REVISION = '75c43b069aac4d136ba6bc1122f995fedcfd2781';
const BASE = `https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/${REVISION}`;
const DIR = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5');

const FILES = [
  { path: 'onnx/model_int8.onnx', sha256: 'b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5', size: 23903394 },
  { path: 'vocab.txt', sha256: '45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c', size: 109540 },
  { path: 'config.json', sha256: 'd4193ead3a810fd694fa8a31d7fc72fbaebc0668b603e398734bf2f6538ff42f', size: 716 },
  { path: 'tokenizer.json', sha256: '48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26', size: 439125 },
];

const MIT_LICENSE = `MIT License

Copyright (c) 2022 staoxiao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const SOURCE = `# 模型来源

- 模型：BGE-small-zh-v1.5（BAAI/bge-small-zh-v1.5），MIT License。
- 转换与分发：Xenova/bge-small-zh-v1.5（HuggingFace），revision ${REVISION}。
- 下载地址：${BASE}
- 本项目使用其中的 onnx/model_int8.onnx（int8 量化）、vocab.txt、config.json、tokenizer.json。
- 许可原文见同目录 LICENSE（来自 FlagEmbedding / BAAI 的 MIT 许可）。
`;

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function formatMB(bytes) {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

async function download(url, dest) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  return response;
}

async function ensureFile(entry) {
  const file = path.join(DIR, entry.path);
  if (fs.existsSync(file)) {
    const actual = sha256File(file);
    if (actual === entry.sha256) {
      console.log(`已存在并校验通过：${entry.path}（${formatMB(fs.statSync(file).size)}）`);
      return;
    }
    console.warn(`校验不一致，重新下载：${entry.path}`);
    fs.rmSync(file, { force: true });
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.download`;
  console.log(`下载：${entry.path} …`);
  const response = await download(`${BASE}/${entry.path}`, tmp);
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(tmp, bytes);
  const actual = sha256File(tmp);
  if (actual !== entry.sha256) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`SHA256 不匹配：${entry.path}\n  期望 ${entry.sha256}\n  实际 ${actual}`);
  }
  fs.renameSync(tmp, file);
  console.log(`完成：${entry.path}（${formatMB(bytes.length)}，SHA256 ${actual}）`);
}

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  for (const entry of FILES) await ensureFile(entry);
  fs.writeFileSync(path.join(DIR, 'LICENSE'), MIT_LICENSE);
  fs.writeFileSync(path.join(DIR, 'SOURCE.md'), SOURCE);
  console.log(`模型目录：${path.relative(ROOT, DIR)}`);
  console.log('模型下载与校验完成。');
}

main().catch((error) => {
  console.error(`模型准备失败：${error.message}`);
  process.exitCode = 1;
});
