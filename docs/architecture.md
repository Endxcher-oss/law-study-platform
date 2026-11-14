# 目录结构

代码约定与注释规范见 [conventions.md](conventions.md)；各文件头部只保留一段概括说明，细节都在 `docs/`。

```
law-study-platform/
├── package.json              # 脚本入口：build / verify / stats / start / test / setup:models / build:semantic / build:runtime / verify:semantic / export:portable
├── docs/                     # 详细文档（数据模型 / 流水线 / 关联 / 检索 / API / 单文件…）
├── data/
│   ├── raw/                  # 只读语料（上游 CC0 语料，未经改写）
│   │   ├── laws/             #   521 部法律/司法解释/行政法规 JSON + index.json + manifest
│   │   ├── guiding-cases/    #   278 件指导性案例 JSON + manifest.json
│   │   ├── gazette-cases/    #   445 件《最高人民法院公报》裁判文书 JSON + manifest.json
│   │   └── LICENSE           #   语料来源与许可（CC0-1.0）
│   ├── taxonomy/departments.json  # ★ 法律部门权威映射（docId → 部门）
│   ├── taxonomy/crime-names.json  # ★ 分则罪名的官方对照（条旨校对依据，不进 db）
│   └── annotations/
│       ├── curated.mjs       # ★ AIGC 生成的疑难注解（编辑层收录的业务文件）
│       └── rubrics.mjs       # ★ AIGC 生成的条文主旨（条旨）
├── scripts/                  # 数据流水线（离线，可重复执行）
│   ├── build-db.js           #   主构建：raw → db/
│   ├── verify-db.js          #   数据校验（含注解引文逐字比对）
│   ├── stats.js              #   统计报表 → db/reports/stats.json
│   ├── export-portable.js      #   ★ 单文件导出：整站 + 数据 → dist-portable/index.html（见 docs/portable-file.md）
│   └── lib/
│       ├── clean.js          #   正文清洗（去页眉页脚/空格/繁体标点归一）
│       ├── cn-num.js         #   中文数字 ⇄ 阿拉伯数字、条号解析
│       ├── refs.js          #   ★ 引用抽取引擎（谁引用了哪一条）
│       └── taxonomy.js       #   ★ 分类定义（八个法律部门 + 三类文件）与排序
├── db/                       # ★ 构建产物：结构化数据库（只读，可随时重建）
│   ├── catalog.json          #   文档目录（数组，521 项）
│   ├── codes/                #   法律条文（312 部，一部一文件）
│   ├── interpretations/      #   司法解释条文（175 部，一部一文件）
│   ├── regulations/          #   行政法规条文（32 部，一部一文件）
│   ├── cases/guiding.json    #   指导性案例（278 件）+ manifest.json
│   ├── cases/gazette.json    #   公报裁判文书（445 件，独立收录、不与条文关联）
│   ├── annotations/          #   curated.json / index.json
│   ├── links.json            #   ★ 条文级关联表（2,717 条，合计 3,043 处提及）
│   ├── rubrics.json          #   条文主旨（条旨，AIGC 生成的编辑层）
│   ├── tags.json             #   关联法条索引（文书/案例 → 法名与条号标签）
│   ├── taxonomy.json         #   分类树（11 类，含每类文档/条文数）
│   ├── taxonomy.map.json     #   文档 → 分类 id
│   ├── meta.json             #   元信息、计数、覆盖度
│   ├── semantic/             #   ★ 语义索引：index.bin（LSI1）+ meta.json（构建产物）
│   └── reports/              #   build-report.json、stats.json、semantic.json
├── server/                   # 服务端（原生 http，无框架）
│   ├── index.js              #   HTTP adapter：静态资源、API、启动
│   ├── routes.js             #   ★ 页面路由表：路径 + 查询 → 页面调用（HTTP 与单文件共用）
│   ├── db.js                 #   载入 db/ 并建索引（供 API 与页面共用）
│   ├── search.js             #   ★ 检索：查询解析、加权打分、分面、快照高亮（浏览器端复用同一份）
│   ├── pages.js              #   ★ 服务端渲染的 14 个页面
│   ├── api.js                #   14 个 JSON API
│   ├── html.js               #   极简模板/转义工具（只依赖 constants.js，浏览器可加载）
│   └── constants.js          #   展示层常量：法律位阶、关联可靠度分级
├── public/                   # 前端增强（零依赖，禁用 JS 也能用）
│   ├── style.css             #   印刷风格的排版与配色
│   ├── app.js                #   搜索建议、目录跳转、复制条文、快捷键
│   ├── article-context.js    #   文章上下文：从条文块读出条文身份，只在锚点存在时启动装配
│   ├── article-link.js       #   条文链接：服务端站点与单文件导出的链接产出与引用识别
│   ├── marks-store.js        #   标注存储：本地记录读写、按条文汇总、残缺清理与变更通知
│   ├── note-format.js        #   标注格式：Markdown 与编辑器 DOM 的双向转换
│   ├── highlight-plan.js     #   标注落点：文章级偏移 → 每段局部涂色区间与找不到位置的标注 id
│   ├── citation-picker.js    #   引用选择器：打开/查询/候选/当前项与过期响应序号守卫
│   ├── editor-shell.js       #   编辑器外壳：窗口、拖拽、缩放、浮动/全屏布局、焦点与滚动锁
│   ├── mark-editor.js        #   标注编辑器：contenteditable、工具栏、自动保存与选择器接线
│   ├── tags.js               #   用户标签：条文侧栏与 /tags 集合页（localStorage）
│   ├── marks.js              #   标注页面装配：选区捕获、创建标注、正文涂色与 /marks 汇总
│   ├── graph.js              #   条文关系图谱：全屏对话框里的静态 SVG，可拖动/缩放/复位
│   ├── portable-app.js         #   单文件站点入口：hash 路由 + 内嵌数据装载 + 语义融合
│   └── semantic/             #   浏览器语义运行时（esbuild 入口）
│       ├── runtime.js        #     init(payload) / search(query) / fuse
│       ├── ort-loader.js     #     ORT Web 会话，wasmBinary 注入、单线程
│       ├── tokenizer.js      #     包装 scripts/lib/bert-tokenizer.js
│       ├── index.js          #     LSI1 解析、int8 点积、topK（可按 allowed 掩码收窄）
│       ├── config.js         #     相似度下限与低于下限的过滤
│       └── fusion.js         #     RRF k=60
└── test/                     # node:test 测试（197 项）
    ├── refs.test.js          #   引用抽取引擎
    ├── db.test.js            #   数据库结构与不变式
    ├── search.test.js        #   检索、排序、分页、高亮
    ├── server.test.js        #   端到端 HTTP 冒烟（随机端口起真服务）
    ├── routes.test.js        #   页面路由表：路径解析与 renderRoute 分派
    ├── links.test.js         #   服务端条文 id → 页面地址的还原与降级
    ├── portable.test.js      #   单文件导出：hash 路由、内联资源与内嵌数据
    ├── article-context.test.js  #   文章上下文：属性读取兜底与锚点启动门
    ├── article-link.test.js     #   条文链接：两种发布形态的产出与引用识别
    ├── marks-store.test.js      #   标注存储：增删、汇总、订阅通知与残缺清理
    ├── note-format.test.js      #   标注格式：Markdown ↔ 编辑器 DOM 往返
    ├── highlight-plan.test.js   #   标注落点：区间计算、合并与孤儿标注
    ├── citation-picker.test.js  #   引用选择器：候选、当前项与乱序响应
    ├── tags.test.js             #   条目标签：命名、去重、交集与排序
    ├── tokenizer.test.js        #   BERT 分词器与 golden fixture 对齐
    ├── semantic.test.js         #   语义索引格式、RRF 与评测口径
    ├── semantic-floor.test.js   #   相似度下限：评测集与 hard-negative 场景
    ├── hybrid.test.js           #   混合检索：语义召回服从分类 / 单部法律 / 注解筛选
    └── docs.test.js             #   文档一致性：README/docs 的链接与锚点可达
```

## 构建期依赖与运行期边界

`dependencies` 仍为空，服务端运行期只用 Node 标准库。语义检索的构建期工具放在 `devDependencies`：`onnxruntime-node`（编码条文）、`onnxruntime-web`（浏览器运行时与 wasm）、`esbuild`（把 `public/semantic/*` 打成 IIFE）。模型与 wasm 不提交仓库，由 `npm run setup:models` 下载到 `data/models/`；导出时以 gzip+base64 内嵌，运行期不读文件、不联网。

`public/semantic/*` 是唯一允许引入打包器的前端代码；其余 `public/*.js` 仍按模块原文拼接内联。浏览器侧与服务端共享 `scripts/lib/bert-tokenizer.js`，保证查询与索引同一分词口径。

## 语义索引

- 覆盖 `db/codes`、`db/interpretations`、`db/regulations` 的全部条文（31,311 条），不含指导性案例与裁判文书。
- 索引按条文 id 字典序排列（`order = "article-id-asc"`），运行期对 `db.corpus` 的条文做同样排序后按下标取回 id，索引里不重复存 id。
- `index.bin`（小端）：`magic "LSI1"`、`version=1`、`count`、`dim=512`，随后 `count` 个 float32 比例因子与 `count × 512` 个 int8 向量；相似度用 `(Σ q_i × int8_i) / scale`。
- 构造文本为 `《法名》第X条 条文正文`；`corpusHash` 是对按 id 排序的 `id + "\t" + 构造文本` 行用 `\n` 连接后求 SHA256（不含末尾换行），用来发现索引与 `db/` 不一致。
- `meta.tokenizerSha256` 是实际使用的 `vocab.txt` 的 SHA256；查询加 BGE 检索指令前缀（记录在 `meta.queryInstruction`），文档不加；CLS 池化后 L2 归一化。
- 截断：超过 512 token 的条文截到 510 个正文 token 并计入 `meta.truncated`；截断比例超过 2% 需要回到切块方案。

## 数据层（`server/db.js`）要点

- `db/` 是唯一数据源，这一层**不做再加工**，只建内存索引（改数据请改 `scripts/` 后重新构建）。
- 全部文档一次性载入（约 4.6M 字正文，另有 445 件公报裁判文书约 475 万字，见 `docs/data-source.md`），换页零延迟；条文对象同时充当检索语料（含预先算好的小写副本），不做二次拷贝。
- 对上层只暴露只读视图：`docs / articles / links / annotations / cases`，以及反查 Map（`linksByTarget`、`interpByLaw`、`casesByArticle`…）。
