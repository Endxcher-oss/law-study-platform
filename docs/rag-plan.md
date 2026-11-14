# 离线语义检索（RAG 检索层）方案

> 状态：已批准并实现（2026-11-09）。builder 按第 12 节交付；verifier 按 [rag-acceptance.md](rag-acceptance.md) 独立验收，验收不通过退回 builder。

## 1. 目标

在单文件离线导出（`npm run export:portable`）里加入**完全离线**的语义检索：

- 查询向量在浏览器内用 ONNX Runtime WebAssembly 计算，运行期不发起任何网络请求；
- 3.1 万条条文的向量与索引在构建期算好，随 HTML 内嵌；
- 检索页把现有 BM25 结果与向量召回按 RRF 融合，默认即混合检索；
- 服务端（`npm start`）行为不变，现有页面、API 与测试不受影响；
- 语义链路不可用时自动退回纯 BM25，不阻断页面。

本项目没有生成模型，这里的「RAG」只覆盖检索层（召回与排序），不生成答案。

## 2. 非目标

- 生成式回答（不引入 LLM）；
- 服务端语义检索（服务端仍用 BM25；索引与 embedder 结构上可复用，但本次不接线）；
- iPhone / 移动端兼容保证（只承诺桌面 Chrome、Firefox、Safari；移动端 best-effort，不做验收项）；
- 多语言、跨语言检索（模型以中文为主）；
- 增量索引：条文变化后重跑构建，不做运行时更新；
- 裁判文书（gazette）与指导性案例（case）的语义检索（索引只覆盖条文）。

## 3. 关键决策（待确认）

| 编号 | 决策 | 选项 | 默认建议 |
| --- | --- | --- | --- |
| D1 | 嵌入模型 | ① bge-small-zh-v1.5 int8（MIT，23.9 MB，现成 ONNX）；② 自量化 m3e-small（社区只有 fp32 ONNX，许可空白） | ① |
| D2 | 落地范围 | ① 仅 portable；② portable + 服务端 | ① |
| D3 | 单文件体积上限 | 60 MB / 65 MB / 放宽 | 65 MB |
| D4 | 模型文件分发 | ① 不提交，`setup:models` 按 SHA256 下载；② 提交进 `data/models/` | ① |
| D5 | 融合方式 | RRF（k=60），BM25 top 50 + 语义 top 50 | 固定 |
| D6 | 移动端 | 不保证（桌面优先） | 固定 |

D1 的理由：`moka-ai/m3e-small` 没有官方或量化 ONNX，唯一社区 ONNX 是 fp32 且许可未声明；同体积下 BGE-small 许可干净（MIT）、C-MTEB 表现更好。若坚持 m3e-small，需新增「自量化」子项并接受许可与精度风险，工程量约增加一天。

## 4. 总体架构

### 4.1 构建期

```text
data/models/…/model_int8.onnx ─┐
db/（31,311 条条文）────────────┼─► scripts/build-semantic.mjs ─► db/semantic/index.bin + meta.json
scripts/lib/bert-tokenizer.js ─┘

public/semantic/* + onnxruntime-web ─► scripts/build-runtime.mjs（esbuild）─► build/semantic.bundle.js

model + wasm + index + bundle ─► scripts/export-portable.js ─► dist-portable/index.html（单文件）
```

### 4.2 运行期

```text
[HTML] 内嵌 base64：model(gzip) · wasm(gzip) · index(gzip) · bundle
   │
   ├─ 首访检索页且带查询：解压 → ORT 会话（wasm 单线程）→ 查询向量
   ├─ 读取索引 → int8 点积 → top 50
   └─ 与 BM25 top 50 做 RRF → 重新渲染结果
```

### 4.3 检索流程

1. 检索页带非空 `q` 且范围是条文（默认或 `scope` 为条文分类）时触发；
2. 查询文本加 BGE 检索指令前缀（见第 5 节），分词、编码、CLS 池化、L2 归一化；
3. 查询向量与筛选范围内的条文 int8 向量做点积（乘每条的比例因子），取 top 50；范围（`scope` / `doc` / `annotated`）与 BM25 共用 `matchesFilters`；
4. BM25 已返回的有序结果取 top 50；语义 top 50 先丢弃低于相似度下限 0.55 的候选；两路按 `1 / (60 + rank)` 累加；
5. 按融合分排序，同分按 BM25 名次、再按条文 id 稳定排序；
6. 结果区顶部显示一行「混合检索：BM25 + 语义」；初始化期间显示加载提示；语义候选全部低于下限时显示「语义无足够相近结果」，BM25 有结果时补「已按关键词结果展示」。

## 5. 模型、分词与向量

### 5.1 模型文件

来源：`Xenova/bge-small-zh-v1.5`（基础模型 `BAAI/bge-small-zh-v1.5`，MIT）。

| 文件 | 大小（字节） | 用途 | SHA256 |
| --- | --- | --- | --- |
| `onnx/model_int8.onnx` | 23,903,394 | 推理权重 | `b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5` |
| `vocab.txt` | 109,540 | WordPiece 词表 | 下载时记录 |
| `config.json` | 716 | 结构参数 | 下载时记录 |
| `tokenizer.json` | 439,125 | 参考分词文件（构建期校验用） | 下载时记录 |

下载地址固定为 HuggingFace `resolve/main` 路径；`scripts/setup-models.mjs` 下载到 `data/models/bge-small-zh-v1.5/`，逐个校验 SHA256，并在同目录写入 `LICENSE`（MIT 原文）与来源说明。`data/models/` 加入 `.gitignore`。

### 5.2 分词器

`scripts/lib/bert-tokenizer.js`：纯 JS 实现 BertNormalizer（含中文按字切分、小写、控制字符清理）+ BasicTokenizer + WordPiece，读 `vocab.txt`，输出 `input_ids / attention_mask / token_type_ids`，最大 512（正文截到 510 + `[CLS]`/`[SEP]`）。

构建期与浏览器共用同一模块（esbuild 打包），保证查询与索引同一口径。正确性用 `test/fixtures/tokenizer-golden.json` 固定：200 条样本（中英混排、标点、数字、生僻字、超长文本）的 token id 由 HuggingFace `tokenizers` 生成一次后提交，`npm test` 离线比对。

### 5.3 向量化

- 池化：取 `last_hidden_state[0][0]`（CLS）后 L2 归一化；
- 查询侧加前缀：`为这个句子生成表示以用于检索相关文章：`；文档侧不加；
- 构建与查询使用同一模型文件、同一最大长度；
- 评测时对比「加/不加前缀」的 MRR，把胜出的选择写进 `meta.json`，运行期读 meta 决定是否加前缀。

### 5.4 文本构造

每条条文一条向量，不切块：

```text
《法名》第X条 <条文正文>
```

条文平均长度远小于 512 token；超过 512 的截断并计数。若截断比例超过 2%，回到切块方案重新评估（验收项 A4）。

## 6. 索引

### 6.1 覆盖范围

`db/codes/`、`db/interpretations/`、`db/regulations/` 的全部条文，共 31,311 条；不含指导性案例与裁判文书。

### 6.2 文件格式

`db/semantic/index.bin`（小端）：

```text
magic   4B   "LSI1"
version 4B   uint32 = 1
count   4B   uint32
dim     4B   uint32 = 512
scales  count × float32   每条的量化比例 s = 127 / max|v|
vectors count × dim × int8
```

`db/semantic/meta.json`：`version / model / modelSha256 / tokenizerSha256 / dim / count / order / dtype / pooling / normalized / maxTokens / queryInstruction / truncated / corpusHash / builtAt`。向量按 `order = "article-id-asc"` 排列（条文 id 字典序），运行期对同源条文做同样排序，索引里不重复存 id。`corpusHash` 为按 id 排序的 `id + "\t" + 构造文本` 的 SHA256，用于确认索引与 `db/` 一致。

相似度：查询向量保持 float32（已归一化），与第 d 条计算 `s_d × Σ q_i × v_i`。

### 6.3 体积

原始索引 31,311 × (512 + 4) B ≈ 16.2 MB；gzip 后接近原大小，base64 后约 21.5 MB。

## 7. 构建流水线

| 命令 | 作用 | 产物 | 预计耗时 |
| --- | --- | --- | --- |
| `npm run setup:models` | 下载并校验模型 | `data/models/bge-small-zh-v1.5/` | 首次 1–2 分钟 |
| `npm run build` | 重建 `db/` | `db/` | 约 2.7 秒 |
| `npm run build:semantic` | 编码 31,311 条并写索引 | `db/semantic/index.bin`、`meta.json` | 桌面 10–40 分钟 |
| `npm run build:runtime` | esbuild 打包浏览器运行时 | `build/semantic.bundle.js` | 数秒 |
| `npm run export:portable` | 导出单文件 | `dist-portable/index.html` | 数秒 |
| `npm run verify:semantic` | 索引完整性 + 50 条评测 | `db/reports/semantic.json` | 1–2 分钟 |

`build:semantic` 支持 `--limit N` 只编码前 N 条，供开发自测；正式验收必须全量。编码用 `onnxruntime-node`，批大小 32、按长度分桶减少 padding；`--threads` 可调，默认 4。构建日志输出进度、截断数、耗时。

依赖（devDependencies）：`onnxruntime-node`、`onnxruntime-web`、`esbuild`。运行期不新增 npm 依赖，浏览器侧全部内联。`conventions.md` 里「零依赖、不引入打包器」改为：服务端运行期仍零依赖；构建期允许 devDependencies 与打包器；导出产物必须自带全部运行时资源。

## 8. 运行期设计

### 8.1 打包

入口 `public/semantic/runtime.js`，esbuild 打成 IIFE（`globalName: LawSemantic`，`target: es2020`，minify）。内部模块：

- `ort-loader.js`：设置 `ort.env.wasm.wasmBinary`、`numThreads = 1`、`proxy = false`，创建会话；
- `tokenizer.js`：包装 `scripts/lib/bert-tokenizer.js`；
- `index.js`：解析索引、点积、top-k；
- `fusion.js`：RRF；
- `runtime.js`：对外 `init(payload)` / `search(query, opts)` / `ready`。

导出时把 `build/semantic.bundle.js` 作为普通脚本内联；wasm 从 `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm` 读取，gzip + base64 内联。

### 8.2 加载与内存

- 懒加载：只在检索页首次需要语义时解压、建会话；其他页面不初始化；
- 解压后立即移除承载 base64 的 `<script>` 节点，释放 DOM 文本；
- 索引 16 MB、模型 24 MB、wasm 15 MB 同时驻留，峰值内存按 300 MB 预算（桌面）；
- `init` 失败（wasm 不支持、内存不足、解析失败）时 `console.warn` 并永久退回 BM25，不重复尝试。

### 8.3 检索页集成

- `public/portable-app.js` 的检索路由改为异步：先取 BM25 结果，再尝试语义；
- 语义结果以 `Map<articleId, rank>` 传给页面渲染层；`server/pages.js` 的检索页接受一个可选参数，缺省时行为与现在完全一致（服务端不受影响）；
- 空查询、`scope=case`、`scope=gazette`、索引缺失时不做语义；语义 top-50 只在分类 / 单部法律 / “只看有注解”筛选后的条文里取，渲染层再按同一口径兜底；
- 相似度下限 0.55 是产品口径，不是模型参数；低于下限的语义候选不进入融合。0.55 由 50 条评测与抢劫 / 抢夺 / 违约金 hard-negative 场景标定，模型或索引重建后必须重新标定。
- URL 参数、分页、排序、表单行为不变；语义会补充 BM25 之外的同范围条文，并按融合分排序。

### 8.4 失败降级

任何一步失败（模型解压、会话创建、编码、索引损坏）都只影响语义增强：页面回退到现有 BM25 结果，控制台一条警告，不弹窗、不阻断。

## 9. 体积与性能预算

| 项 | 大小 |
| --- | --- |
| 现有单文件 | 11.6 MB |
| ORT wasm（gzip + base64） | 5.1 MB |
| int8 模型（gzip + base64） | 21.7 MB |
| 索引（gzip + base64） | 21.5 MB |
| 分词与运行时脚本 | 0.4 MB |
| **合计** | **约 60.3 MB**（上限 65 MB） |

桌面参考（子代理在 Node + ORT wasm 上实测）：短查询编码 17–29 ms，128 token 约 113 ms；查询编码 + 16 MB 索引扫描的 p50 目标 ≤ 250 ms。首访需解压并初始化，目标 ≤ 15 秒。

## 10. 兼容性与边界

- 桌面 Chrome 91+、Firefox 89+、Safari 16.4+（需要 wasm SIMD 与 `DecompressionStream`）；
- `file://` 无法设置 COOP/COEP，ORT 只能单线程，`numThreads = 1`；
- wasm 与模型都以 `ArrayBuffer` 注入，禁止运行时 fetch；
- iPhone / 移动端不做兼容承诺，也不进验收。

## 11. 文件清单

新增：

```text
scripts/setup-models.mjs
scripts/build-semantic.mjs
scripts/build-runtime.mjs
scripts/verify-semantic.mjs
scripts/lib/bert-tokenizer.js
public/semantic/runtime.js
public/semantic/ort-loader.js
public/semantic/tokenizer.js
public/semantic/index.js
public/semantic/fusion.js
test/tokenizer.test.js
test/semantic.test.js
test/fixtures/tokenizer-golden.json
test/fixtures/semantic-eval.json
```

修改：

```text
package.json                # scripts 与 devDependencies
scripts/export-portable.js  # 内嵌模型 / wasm / 索引 / bundle；PORTABLE_LITE 用于快速自测
public/portable-app.js      # 检索路由异步化、语义融合、加载提示
server/pages.js             # 检索页接受可选融合参数（默认行为不变）
public/style.css            # 加载提示与「混合检索」标注的样式
test/portable.test.js       # 加 PORTABLE_LITE=1，断言仍为单文件
README.md                   # 快速开始与文档索引
docs/portable-file.md       # 体积、加载、离线边界
docs/architecture.md        # 新增文件与构建命令
docs/quality.md             # 新脚本与测试计数
docs/conventions.md         # 依赖与打包约定调整
docs/limits.md              # 体积、内存、移动端边界
.gitignore                  # data/models/、build/
```

## 12. 实施阶段

| 阶段 | 内容 | 完成标准 |
| --- | --- | --- |
| 1 | 模型下载脚本、分词器、golden fixture | `npm run setup:models` 校验通过；分词器单测全过 |
| 2 | 构建期索引与 verify 脚本 | 全量索引 count=31,311；`verify:semantic` 能算指标 |
| 3 | 浏览器运行时打包 | `build:runtime` 产出 bundle；Node 侧可加载会话 |
| 4 | portable 内嵌与检索页融合 | 单文件 ≤65 MB；离线可做语义检索；失败自动降级 |
| 5 | 全量构建、文档、自测 | `npm test` 全过；文档与命令一致；验收自测通过 |

每个阶段结束先跑该阶段能跑的最小检查，不提前跑全量验收。

## 13. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 模型许可 | 无法再分发 | 选 MIT 的 BGE；HTML 内保留许可声明 |
| 单文件 60 MB | 首屏慢、内存高 | 懒加载、解压后移除 base64 节点；验收设上限与初始化预算 |
| 构建耗时长 | 迭代慢 | 支持 `--limit` 小样；全量只在最后跑 |
| 分词器与 HF 不一致 | 召回下降 | 200 条 golden fixture；构建期与运行期共用实现 |
| ORT wasm 在 file:// 失效 | 功能不可用 | 一律 `wasmBinary` 注入；桌面三浏览器验收 |
| 融合拉低 BM25 | 检索变差 | 只在 top 50 内融合；BM25 名次作同分兜底；验收比较 R@10 与 MRR |
| 桌面 Safari 内存 | 崩溃 | 初始化失败即降级；移动端不承诺 |
| 评测集过拟合 | 指标虚高 | 评测集在调参前定稿；verifier 抽查 5 条查询不是原文照抄 |

## 14. 验收

按 [rag-acceptance.md](rag-acceptance.md) 执行，A–F 全部通过才算完成；verifier 独立复算指标，不接受 builder 自报。
