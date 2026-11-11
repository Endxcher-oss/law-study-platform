/**
 * 单文件导出：把 db 数据、样式、脚本与页面渲染模块打成一份可双击打开的 HTML。
 * 用法与限制见 docs/portable-file.md。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB = path.join(ROOT, 'db');
const OUT = path.resolve(process.env.PORTABLE_OUT || path.join(ROOT, 'dist-portable', 'index.html'));

const SEMANTIC_FILES = {
  model: 'data/models/bge-small-zh-v1.5/onnx/model_int8.onnx',
  vocab: 'data/models/bge-small-zh-v1.5/vocab.txt',
  index: 'db/semantic/index.bin',
  meta: 'db/semantic/meta.json',
  bundle: 'build/semantic.bundle.js',
  wasm: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
  license: 'data/models/bge-small-zh-v1.5/LICENSE',
};

const SEMANTIC_FIX = {
  model: 'npm run setup:models',
  vocab: 'npm run setup:models',
  license: 'npm run setup:models',
  index: 'npm run build:semantic',
  meta: 'npm run build:semantic',
  bundle: 'npm run build:runtime',
  wasm: 'npm install',
};

const NODE_STUBS = {
  'node:fs': `var fail = function () { throw new Error('单文件版本不读取本地文件'); };
return { default: { existsSync: function () { return false; }, readFileSync: fail, readdirSync: fail, statSync: fail } };`,
  'node:path': `var path = {
  sep: '/',
  dirname: function (p) { var i = p.lastIndexOf('/'); return i <= 0 ? (i === 0 ? '/' : '.') : p.slice(0, i); },
  basename: function (p) { return p.slice(p.lastIndexOf('/') + 1); },
  resolve: function () {
    var out = '';
    for (var i = 0; i < arguments.length; i += 1) {
      var p = String(arguments[i] || '');
      out = p.charAt(0) === '/' ? p : out + '/' + p;
    }
    var parts = out.split('/');
    var stack = [];
    for (var j = 0; j < parts.length; j += 1) {
      var s = parts[j];
      if (!s || s === '.') continue;
      if (s === '..') stack.pop(); else stack.push(s);
    }
    return '/' + stack.join('/');
  }
};
path.join = function () {
  var parts = [];
  for (var i = 0; i < arguments.length; i += 1) if (arguments[i]) parts.push(String(arguments[i]));
  return path.resolve(parts.join('/'));
};
return { default: path, join: path.join, dirname: path.dirname, basename: path.basename, resolve: path.resolve, sep: '/' };`,
  'node:url': `return { fileURLToPath: function (url) { return String(url).replace(/^file:\\/\\//, ''); } };`,
};

function moduleKey(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/').replace(/\.js$/, '');
}

function resolveSpec(fromKey, spec) {
  if (spec.startsWith('node:')) return spec;
  const base = path.posix.dirname(`${fromKey}.js`);
  return path.posix.normalize(path.posix.join(base, spec)).replace(/\.js$/, '');
}

function transformModule(key, source) {
  const deps = [];
  const names = [];

  let body = source.replace(/^import\s+([\s\S]*?)\s+from\s+'([^']+)';?/gm, (full, clause, spec) => {
    const dep = resolveSpec(key, spec);
    deps.push(dep);
    const text = clause.trim();
    if (text.startsWith('* as ')) return `const ${text.slice(5).trim()} = __req(${JSON.stringify(dep)});`;
    if (text.startsWith('{')) {
      const bindings = text
        .replace(/^\{|\}$/g, '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => item.replace(/\s+as\s+/, ': '));
      return `const { ${bindings.join(', ')} } = __req(${JSON.stringify(dep)});`;
    }
    return `const ${text} = __req(${JSON.stringify(dep)}).default;`;
  });

  body = body.replace(/^import\s+'([^']+)';?/gm, (full, spec) => {
    const dep = resolveSpec(key, spec);
    deps.push(dep);
    return `__req(${JSON.stringify(dep)});`;
  });

  const hadDefault = /^export\s+default\s+/m.test(body);
  body = body.replace(/^export\s+default\s+/gm, 'const __default = ');

  body = body.replace(/^export\s+(async\s+)?(function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm, (full, asyncWord, kind, name) => {
    names.push(name);
    return `${asyncWord || ''}${kind} ${name}`;
  });

  body = body.replace(/^export\s+class\s+([A-Za-z_$][\w$]*)/gm, (full, name) => {
    names.push(name);
    return `class ${name}`;
  });

  body = body.replace(/^export\s*\{([^}]*)\}\s*;?/gm, (full, inner) => {
    for (const part of inner.split(',')) {
      const item = part.trim();
      if (!item) continue;
      const m = item.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
      if (m) names.push(m[2] ? `${m[2]}: ${m[1]}` : m[1]);
    }
    return '';
  });

  body = body.replace(/import\.meta\.url/g, JSON.stringify('file:///law-study-platform/index.js'));

  const unique = [...new Set(names)];
  if (hadDefault) unique.push('default: __default');
  return { body, deps, exports: unique };
}

function buildBundle(entry) {
  const defs = [];
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const key = queue.shift();
    if (seen.has(key)) continue;
    seen.add(key);
    if (key.startsWith('node:')) {
      defs.push(`__def(${JSON.stringify(key)}, function () {\n${NODE_STUBS[key]}\n});`);
      continue;
    }
    const file = path.join(ROOT, `${key}.js`);
    const { body, deps, exports } = transformModule(key, fs.readFileSync(file, 'utf8'));
    for (const dep of deps) if (!seen.has(dep)) queue.push(dep);
    defs.push(`__def(${JSON.stringify(key)}, function () {\n${body}\nreturn { ${exports.join(', ')} };\n});`);
  }
  return `(function () {
"use strict";
var __defs = {};
var __cache = {};
function __def(key, factory) { __defs[key] = factory; }
function __req(key) {
  if (!(key in __cache)) {
    if (!__defs[key]) throw new Error('缺少模块：' + key);
    __cache[key] = __defs[key]();
  }
  return __cache[key];
}
${defs.join('\n')}
__req(${JSON.stringify(entry)}).boot();
})();`;
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(DB, rel), 'utf8'));
}

function gzipBase64(buffer) {
  return zlib.gzipSync(buffer, { level: 9 }).toString('base64');
}

function corpusHashOfDocs(docs) {
  const rows = [];
  for (const doc of docs) {
    for (const article of doc.articles) {
      rows.push({ id: article.id, text: `《${doc.title}》${article.displayNumber} ${article.text}` });
    }
  }
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return crypto.createHash('sha256').update(rows.map((row) => `${row.id}\t${row.text}`).join('\n')).digest('hex');
}

function buildSemanticAssets(sources) {
  if (process.env.PORTABLE_LITE === '1') return { scripts: '', license: '', sizes: {} };
  if ((process.env.PORTABLE_DOCS || '').trim()) {
    throw new Error('样本导出（PORTABLE_DOCS）与全量语义索引不兼容；请设置 PORTABLE_LITE=1 只导出轻量单文件。');
  }
  const missing = Object.entries(SEMANTIC_FILES)
    .filter(([, rel]) => !fs.existsSync(path.join(ROOT, rel)))
    .map(([key, rel]) => `  - ${rel}（修复：${SEMANTIC_FIX[key]}）`);
  if (missing.length) {
    throw new Error(`缺少语义产物，无法内嵌：\n${missing.join('\n')}\n先运行上述命令，或设置 PORTABLE_LITE=1 只导出轻量单文件。`);
  }
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.meta), 'utf8'));
  const expectedHash = corpusHashOfDocs(sources.docs);
  if (meta.count !== sources.docs.reduce((sum, doc) => sum + doc.articles.length, 0) || meta.corpusHash !== expectedHash) {
    throw new Error('语义索引与当前 db/ 不一致，先重新运行 npm run build:semantic。');
  }
  const model = gzipBase64(fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.model)));
  const wasm = gzipBase64(fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.wasm)));
  const index = gzipBase64(fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.index)));
  const vocab = gzipBase64(fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.vocab)));
  const licenseText = fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.license), 'utf8');
  const license = `<!--
BGE-small-zh-v1.5（Xenova/bge-small-zh-v1.5，基础模型 BAAI/bge-small-zh-v1.5）以 MIT 许可分发。
ONNX Runtime Web 以 MIT 许可分发，Copyright (c) Microsoft Corporation。
以下为模型许可原文：

${licenseText.trim()}
-->`;
  const scripts = `<script id="semantic-meta" type="application/json">${JSON.stringify(meta)}</script>
<script id="semantic-vocab" type="application/gzip-base64">${vocab}</script>
<script id="semantic-model" type="application/gzip-base64">${model}</script>
<script id="semantic-wasm" type="application/gzip-base64">${wasm}</script>
<script id="semantic-index" type="application/gzip-base64">${index}</script>`;
  return {
    scripts,
    license,
    sizes: {
      model: model.length,
      wasm: wasm.length,
      index: index.length,
      vocab: vocab.length,
    },
  };
}

function listDocs() {
  const docs = [];
  for (const dir of ['codes', 'interpretations', 'regulations']) {
    const full = path.join(DB, dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full).filter((file) => file.endsWith('.json')).sort()) {
      docs.push(JSON.parse(fs.readFileSync(path.join(full, name), 'utf8')));
    }
  }
  return docs;
}

function buildSources() {
  const only = (process.env.PORTABLE_DOCS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  let docs = listDocs();
  if (only.length) docs = docs.filter((doc) => only.includes(doc.id));
  const skipCases = process.env.PORTABLE_SKIP_CASES === '1';
  return {
    'meta.json': readJson('meta.json'),
    'taxonomy.json': readJson('taxonomy.json'),
    'taxonomy.map.json': readJson('taxonomy.map.json'),
    'catalog.json': readJson('catalog.json'),
    'links.json': readJson('links.json'),
    'annotations/curated.json': readJson('annotations/curated.json'),
    'rubrics.json': readJson('rubrics.json'),
    'tags.json': fs.existsSync(path.join(DB, 'tags.json')) ? readJson('tags.json') : null,
    'cases/guiding.json': skipCases ? null : readJson('cases/guiding.json'),
    'cases/gazette.json': skipCases ? null : readJson('cases/gazette.json'),
    docs,
  };
}

function main() {
  const sources = buildSources();
  const data = zlib.gzipSync(Buffer.from(JSON.stringify(sources)), { level: 6 }).toString('base64');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const articleContext = fs.readFileSync(path.join(ROOT, 'public', 'article-context.js'), 'utf8');
  const articleLink = fs.readFileSync(path.join(ROOT, 'public', 'article-link.js'), 'utf8');
  const tags = fs.readFileSync(path.join(ROOT, 'public', 'tags.js'), 'utf8');
  const marksStore = fs.readFileSync(path.join(ROOT, 'public', 'marks-store.js'), 'utf8');
  const noteFormat = fs.readFileSync(path.join(ROOT, 'public', 'note-format.js'), 'utf8');
  const highlightPlan = fs.readFileSync(path.join(ROOT, 'public', 'highlight-plan.js'), 'utf8');
  const citationPicker = fs.readFileSync(path.join(ROOT, 'public', 'citation-picker.js'), 'utf8');
  const editorShell = fs.readFileSync(path.join(ROOT, 'public', 'editor-shell.js'), 'utf8');
  const markEditor = fs.readFileSync(path.join(ROOT, 'public', 'mark-editor.js'), 'utf8');
  const marks = fs.readFileSync(path.join(ROOT, 'public', 'marks.js'), 'utf8');
  const graph = fs.readFileSync(path.join(ROOT, 'public', 'graph.js'), 'utf8');
  const bundle = buildBundle('public/portable-app');
  const semantic = buildSemanticAssets(sources);
  const semanticBundle = semantic.scripts
    ? fs.readFileSync(path.join(ROOT, SEMANTIC_FILES.bundle), 'utf8')
    : '';

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>法律学习平台</title>
${semantic.license}
<style>
${css}
/* 装载提示：纯文字，不带动效 */
.portable-boot { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--bg); color: var(--ink-muted); font-family: var(--sans); font-size: 15px; text-align: center; }
</style>
<script>
window.__DSH_PORTABLE = true;
${app.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${articleContext.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${articleLink.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${tags.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${marksStore.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${noteFormat.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${highlightPlan.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${citationPicker.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${editorShell.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${markEditor.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${marks.replace(/<\/script/gi, '<\\/script')}
</script>
<script>
${graph.replace(/<\/script/gi, '<\\/script')}
</script>
${semantic.scripts}
</head>
<body>
<div class="portable-boot" role="status" aria-live="polite">正在准备离线站点……</div>
<script id="db-data" type="application/gzip-base64">${data}</script>
${semanticBundle ? `<script>\n${semanticBundle.replace(/<\/script/gi, '<\\/script')}\n</script>` : ''}
<script>
${bundle.replace(/<\/script/gi, '<\\/script')}
</script>
</body>
</html>
`;

  const size = Buffer.byteLength(html);
  const limit = 65 * 1024 * 1024;
  if (size > limit) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, html);
    throw new Error(`单文件 ${(size / 1048576).toFixed(1)} MB 超过 65 MB 上限；可用 PORTABLE_LITE=1 导出轻量版。`);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  const semanticLabel = semantic.scripts ? `；语义资源 base64 ${((Object.values(semantic.sizes).reduce((a, b) => a + b, 0)) / 1048576).toFixed(1)} MB` : '；轻量版（无语义）';
  console.log(`单文件：${path.relative(ROOT, OUT)}（${(size / 1048576).toFixed(1)} MB，文档 ${sources.docs.length} 篇${semanticLabel}）`);
}

main();
