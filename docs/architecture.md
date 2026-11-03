# 目录结构

代码约定与注释规范见 [conventions.md](conventions.md)；各文件头部只保留一段概括说明，细节都在 `docs/`。

```
law-study-platform/
├── package.json              # 脚本入口：build / verify / stats / start / test / export:static
├── .github/workflows/        #   pages.yml：构建 + 测试 + 静态导出 + 发布 GitHub Pages
├── docs/                     # 详细文档（数据模型 / 流水线 / 关联 / 检索 / API / 部署…）
├── data/
│   ├── raw/                  # 只读语料（上游 CC0 语料，未经改写）
│   │   ├── laws/             #   521 部法律/司法解释/行政法规 JSON + index.json + manifest
│   │   ├── guiding-cases/    #   278 件指导性案例 JSON + manifest.json
│   │   ├── gazette-cases/    #   445 件《最高人民法院公报》裁判文书 JSON + manifest.json
│   │   └── LICENSE           #   语料来源与许可（CC0-1.0）
│   ├── taxonomy/departments.json  # ★ 法律部门权威映射（docId → 部门）
│   └── annotations/
│       ├── curated.mjs       # ★ AIGC 生成的疑难注解（编辑层收录的业务文件）
│       └── rubrics.mjs       # ★ AIGC 生成的条文主旨（条旨）
├── scripts/                  # 数据流水线（离线，可重复执行）
│   ├── build-db.js           #   主构建：raw → db/
│   ├── verify-db.js          #   数据校验（含注解引文逐字比对）
│   ├── stats.js              #   统计报表 → db/reports/stats.json
│   ├── export-static.js      #   ★ 静态导出：服务端渲染结果 → dist/（部署见 docs/deploy.md）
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
│   └── reports/              #   build-report.json、stats.json
├── server/                   # 服务端（原生 http，无框架）
│   ├── index.js              #   路由 + 静态资源 + 启动
│   ├── db.js                 #   载入 db/ 并建索引（供 API 与页面共用）
│   ├── search.js             #   ★ 检索：查询解析、加权打分、分面、快照高亮（浏览器端复用同一份）
│   ├── pages.js              #   ★ 服务端渲染的 14 个页面
│   ├── api.js                #   14 个 JSON API
│   ├── html.js               #   极简模板/转义工具（只依赖 constants.js，浏览器可加载）
│   └── constants.js          #   展示层常量：法律位阶、关联可靠度分级
├── public/                   # 前端增强（零依赖，禁用 JS 也能用）
│   ├── style.css             #   印刷风格的排版与配色
│   ├── app.js                #   搜索建议、目录跳转、复制条文、快捷键
│   ├── tags.js               #   用户标签：条文侧栏与 /tags 集合页（localStorage）
│   ├── marks.js              #   条文标注：正文高亮、可拖动编辑窗口与 /marks 汇总（localStorage）
│   ├── graph.js              #   条文关系图谱：全屏对话框里的静态 SVG，可拖动/缩放/复位
│   ├── portable-app.js         #   单文件站点入口：hash 路由 + 内嵌数据装载
│   ├── static.js             #   静态站点检索增强（只在 dist/ 里加载）
│   └── static-url.js         #   静态站点链接前缀改写（导出脚本与浏览器共用）
└── test/                     # node:test 测试（94 项）
    ├── refs.test.js          #   引用抽取引擎
    ├── db.test.js            #   数据库结构与不变式
    ├── search.test.js        #   检索、排序、分页、高亮
    ├── server.test.js        #   端到端 HTTP 冒烟（随机端口起真服务）
    ├── export.test.js        #   静态导出：条文地址往返、前缀改写、样本导出结构
    ├── portable.test.js        #   单文件导出：hash 路由、内联资源与内嵌数据
    └── docs.test.js          #   文档一致性：README/docs 的链接与锚点可达
```

## 数据层（`server/db.js`）要点

- `db/` 是唯一数据源，这一层**不做再加工**，只建内存索引（改数据请改 `scripts/` 后重新构建）。
- 全部文档一次性载入（约 4.6M 字正文，另有 445 件公报裁判文书约 475 万字，见 `docs/data-source.md`），换页零延迟；条文对象同时充当检索语料（含预先算好的小写副本），不做二次拷贝。
- 对上层只暴露只读视图：`docs / articles / links / annotations / cases`，以及反查 Map（`linksByTarget`、`interpByLaw`、`casesByArticle`…）。
