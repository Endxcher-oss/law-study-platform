# 单文件离线站点

把整站（页面、样式、检索代码、数据库）打进 **一份 HTML**：拷到别的电脑、断网、双击即可浏览，不需要 Node，也不需要本地服务器。

## 命令

```bash
npm run export:portable      # 产物：dist-portable/index.html，整库约 50 MB（含离线语义检索）
PORTABLE_LITE=1 npm run export:portable   # 轻量版，约 11 MB（仅关键词检索）
```

完整版依赖三样构建产物：`data/models/bge-small-zh-v1.5/`（`npm run setup:models`）、`db/semantic/`（`npm run build:semantic`）与 `build/semantic.bundle.js`（`npm run build:runtime`）。缺任意一项且未设置 `PORTABLE_LITE=1` 时，导出会列出缺失文件与修复命令并退出。

样本导出（只带指定文档，产物约 1 MB，测试用）：

```bash
PORTABLE_LITE=1 PORTABLE_DOCS=civil-code PORTABLE_SKIP_CASES=1 PORTABLE_OUT=/tmp/sample.html node scripts/export-portable.js
```

| 环境变量 | 作用 |
| --- | --- |
| `PORTABLE_OUT` | 输出文件路径，默认 `dist-portable/index.html` |
| `PORTABLE_DOCS` | 逗号分隔的 docId，只打包这些文档；留空为整库（与全量语义索引不兼容，需配合 `PORTABLE_LITE=1`） |
| `PORTABLE_SKIP_CASES` | 设为 `1` 时不打包指导性案例与裁判文书 |
| `PORTABLE_LITE` | 设为 `1` 时导出轻量版：不内嵌模型、wasm 与语义索引，检索只走关键词 |

## 产物包含什么

- `public/style.css` 与 `public/app.js` 原样内联；
- 条文与标注模块按依赖顺序依次内联：`article-context.js` → `article-link.js` → `tags.js` → `marks-store.js` → `note-format.js` → `highlight-plan.js` → `citation-picker.js` → `editor-shell.js` → `mark-editor.js` → `marks.js` → `graph.js`；单文件入口 `portable-app` 的打包产物排在最后；
- 页面渲染模块（`server/db.js`、`server/search.js`、`server/html.js`、`server/pages.js`、`scripts/lib/cn-num.js`、`server/constants.js`）拼接后内联，浏览器里跑的是与服务端同一套渲染与检索代码；
- `db/` 的数据以 JSON → gzip → base64 的形式内嵌在 `#db-data` 脚本里，打开页面时用 `DecompressionStream` 解压，再用 `Database(sources)` 在内存里建索引（不读本地文件）；
- 完整版另含 `semantic-model` / `semantic-wasm` / `semantic-index` / `semantic-vocab` 四个 gzip+base64 节点与一段 `semantic-meta` JSON；语义运行时（`build/semantic.bundle.js`，esbuild IIFE，globalName `LawSemantic`）作为普通脚本内联。轻量版没有这些节点。

模型许可（MIT）原文以 HTML 注释嵌在 `<head>`，查看源码即可看到；ONNX Runtime Web 的 MIT 声明同处。

## 地址与导航

打开后默认首页。站内链接在渲染时被改写成 hash 路由，因此地址栏形如：

```text
index.html#/d/civil-code/585
index.html#/search?q=违约金&scope=civil&scope=social
index.html#/notes?division=civil-commercial&level=key
```

- 页头/页内检索表单由脚本拦截，提交后同样落到 hash；
- 浏览器前进/后退可用；
- 页内锚点（`#sec-…`）保持页面自身跳转，不会被当成路由。

首页在历史里就是**没有 hash 的那一条**（双击打开时浏览器记录的原始条目）。`routeHash()` 把空 hash、`#` 都当成 `#/`，所以从任意页面回退到那条也能重绘首页；不能指望 `history.replaceState()` 把首条改写成 `#/`——`file://` 文档的 origin 是 `null`，Chrome 会直接抛 `SecurityError`。`hashchange` 与 `popstate` 都接到同一个 `syncRoute()`，因为个别 WebView 在 hash 被清空时不发 `hashchange`；路由相同时不重绘，页内锚点（`#sec-…`）也不重绘。

## 与 `npm start` 的区别

- `npm start`：Node 服务端渲染，按需读文件；检索始终是关键词 BM25，不加载语义索引；
- `npm run export:portable`：单文件、`file://` 直接打开，代价是首屏要解压并建索引；完整版约 50 MB，检索页首次使用语义时再懒加载模型与索引；轻量版约 11 MB，只做关键词检索。

## 语义检索的加载与降级

- 只有检索页、查询非空、排序为相关度且范围不是指导性案例/裁判文书时才启用；先渲染关键词结果，再异步补上语义融合，顶部显示「混合检索：BM25 + 语义（RRF）」。分类、单部法律与“只看有注解”同样约束语义召回：语义 top-50 只在筛选后的条文里取，不会把分类之外的条文注入结果。语义 top-50 还先按相似度下限 0.55 过滤；全部低于下限时保留关键词结果：BM25 有结果时提示“语义无足够相近结果，已按关键词结果展示”，BM25 也为 0 时只提示“语义无足够相近结果”。
- 首次触发时依次解压索引、词表、wasm、模型并创建 ORT 会话；解压后立即移除承载 base64 的 `<script>` 节点，释放 DOM 文本。桌面 Chromium 与 Firefox 实测首次查询约 1–1.5 秒就绪（含解压与 ORT 初始化）。
- C4 口径：同一会话从改变检索 hash 到 `.semantic-note.is-ready` 且结果卡片已重绘，包含一次 BM25 扫描、语义编码/索引扫描、融合与最终 DOM 重绘。修后实测 q02–q11 共 10 条：p50 184 ms、p95 232 ms；其中首条 q02 含语义初始化约 0.75 s，其余 149–232 ms。分解约为 BM25 扫描 102–175 ms、首屏 BM25 重绘 1–2 ms、语义编码与扫描 40–49 ms、最终混合重绘约 2 ms。
- ORT 只使用注入的 `wasmBinary`，`numThreads = 1`、`proxy = false`，运行期不 fetch。DevTools 里 `performance.getEntriesByType('resource')` 除文档本身外为空。
- Firefox 把 `file://` 页面的 `location.origin` 报成字符串 `null`，ORT 在模块初始化时拿它当 URL base 会抛错；构建时用 esbuild `define` 把 `location.origin` 固定为 `file:///index.html`（`scripts/build-runtime.mjs`），产物里再出现该标识符就中止构建。
- 初始化或查询失败只打一条 `console.warn` 并永久回退到关键词检索，页面顶部提示「语义检索不可用，已回退为关键词检索。」；删除/破坏索引节点即可复现。

## 已知边界

- 需要支持 `DecompressionStream` 的浏览器（Chrome 80+、Firefox 113+、Safari 16.4+）；语义检索还要求 WebAssembly SIMD；
- 不做跨页的增量加载，所有数据一次进内存；完整版峰值内存按 300 MB 预算（桌面），移动端不做承诺；
- 完整版约 50 MB，打开时浏览器要解析整份 HTML；轻量版约 11 MB，二者都只产出一个 HTML，没有旁挂资源；
- 复制出来的地址是本机文件路径 + hash，不能直接分享给没拿到文件的人。

## 自检

`test/portable.test.js` 覆盖两件事：hash 路由到页面函数的映射（首页、条文页、检索、404），以及样本导出（`PORTABLE_LITE=1`）确实只含内联资源、内嵌数据可被 gunzip 还原。
