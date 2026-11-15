# 法律学习平台

把法律条文与最高人民法院司法解释整理成结构化数据库（`db/`），在它们之间建立**条文级关联**，对疑难条文给出**注解 + 依据**，提供**全局检索**，并打包成一份可双击打开的单文件离线站点：数据、样式、脚本与语义检索运行时全部内嵌，不需要 Node，也不需要本地服务器。Node 只在构建期使用。

## 快速开始

```bash
npm ci                    # 安装构建期依赖（esbuild / onnxruntime）
npm run build             # 由 data/raw 构建 db/（约 2.3 秒）
npm run setup:models      # 首次：下载并校验 BGE-small-zh-v1.5（约 24 MB，不提交仓库）
npm run build:semantic    # 编码 31,311 条条文 → db/semantic/（本机约 4 分钟）
npm run build:runtime     # 打包浏览器语义运行时 → build/semantic.bundle.js
npm run export:portable   # 单文件离线站点 → dist-portable/index.html（约 50 MB）
npm test                  # 174 项单元与页面测试
npm run verify            # 数据完整性与引文可核性校验
npm run verify:semantic   # 索引完整性 + 50 条检索评测 → db/reports/semantic.json
npm run stats             # 生成数据统计报表
npm run dev               # 样本预览 → .tmp/site.html（单部法律，仅关键词）
```

导出后双击 `dist-portable/index.html` 即可离线阅读。站内地址是 hash 路由（如 `index.html#/d/civil-code/585`），需要启用 JavaScript：数据由脚本解压并建索引后渲染页面。

## 现在能做什么

- **结构化数据库**：521 部文档全部切成条文，带「法律部门 / 章节 path」与发布、施行日期、制定机关；八个法律部门（宪法相关法、刑法、民法商法、行政法、经济法、社会法、生态环境法、诉讼与非诉讼程序法）与司法解释、行政法规、指导性案例分类齐备。
- **条文主旨（条旨）**：504 条 AIGC 生成的条旨（刑法全典：总则 103 条 + 分则 401 条），按教材习惯排成「第三条 【罪刑法定原则】」，与官方正文分开存放。
- **条文级关联**：2,719 条司法解释 ↔ 法条关联（合计 3,045 处提及），标出**直接引用 / 并列引用 / 同句推断**等级，可回原文核对。
- **疑难注解**：20 条 AIGC 生成，每条附「依据的司法解释 + 逐字引文」，构建时逐字校验。
- **离线语义检索**：站点内置 BGE-small-zh-v1.5（int8）+ ONNX Runtime WebAssembly；检索页把关键词结果与语义结果按 RRF 融合，完全离线、运行期不发起网络请求；语义不可用时自动回退为纯关键词检索。
- **全局检索**：一次检索覆盖条文正文/条号/法名/条旨/注解/关键词/案例七类内容，可按分类、单部法律、是否带注解限定范围，支持 6 种排序与命中快照高亮；搜文件标题全名时该文件的条文整体排在前面；勾选“只搜索裁判文书”则只在《最高人民法院公报》裁判文书里检索。
- **裁判文书**：《最高人民法院公报》裁判文书 445 件（2003–2026 年，判决书/裁定书等，含裁判摘要与文书全文）独立成栏：只收文书正文与客观元数据，**不与法条建立条文级关联**，也不参与默认检索。
- **网页 GUI**：14 个页面，纯 HTML/CSS + 零依赖脚本；手机/平板上页头收成两行、侧栏折成单列、法律总览的目录树可一键收起；深浅色跟随系统设置。
- **单文件离线站点**：整站打进一份 HTML，自带数据、样式、脚本与语义运行时；拷到别的电脑、断网、双击即可使用，没有旁挂资源。

## 文档

| 主题 | 文档 |
| --- | --- |
| 仓库目录与每个文件的职责 | [docs/architecture.md](docs/architecture.md) |
| 代码约定、注释规范、命名与性能约定 | [docs/conventions.md](docs/conventions.md) |
| `db/` 的数据模型与字段 | [docs/data-model.md](docs/data-model.md) |
| `data/raw` → `db/` 流水线与引用抽取引擎 | [docs/pipeline.md](docs/pipeline.md) |
| 司法解释如何“挂”到法条下、注解怎么生成 | [docs/interp-linking.md](docs/interp-linking.md) |
| 全局检索：范围、排序、查询写法、实现要点 | [docs/search.md](docs/search.md) |
| 网页 GUI：页面清单与条文页结构 | [docs/web-ui.md](docs/web-ui.md) |
| 单文件离线站点：一份 HTML 带走整站 | [docs/portable-file.md](docs/portable-file.md) |
| 离线语义检索：方案、架构与实施阶段 | [docs/rag-plan.md](docs/rag-plan.md) |
| 离线语义检索：验收标准与流程 | [docs/rag-acceptance.md](docs/rag-acceptance.md) |
| 质量保障：`verify` 校验什么、测试覆盖 | [docs/quality.md](docs/quality.md) |
| 如何扩展：加法条、加分类、加注解、换存储 | [docs/extending.md](docs/extending.md) |
| 已知边界与取舍 | [docs/limits.md](docs/limits.md) |
| 数据来源与许可 | [docs/data-source.md](docs/data-source.md) |
| 刑法条旨的可信来源调研 | [docs/criminal-law-rubrics-sources.md](docs/criminal-law-rubrics-sources.md) |

## 仓库一览

```
law-study-platform/
├── data/      只读语料 data/raw/ + AIGC 生成的注解 data/annotations/curated.mjs
├── scripts/   离线数据流水线（build-db / verify-db / stats / export-portable / setup-models / build-semantic / build-runtime / verify-semantic + lib/）
├── db/        构建产物：结构化数据库（只读，随时可重建）
├── core/      站点实现：数据层、检索、路由、14 个页面
├── public/    前端交互（style.css / app.js / article-context.js / article-link.js / marks-store.js / note-format.js / highlight-plan.js / citation-picker.js / editor-shell.js / mark-editor.js / tags.js / marks.js / graph.js / semantic/）
├── test/      node:test 测试
└── docs/      详细文档
```

完整清单（含每个文件的一句话说明）见 [docs/architecture.md](docs/architecture.md)。

---

语料来自上游 CC0 公开数据集，详见 [docs/data-source.md](docs/data-source.md) 与 `data/raw/LICENSE`。已知边界（规模上限、机器抽取的误判风险等）见 [docs/limits.md](docs/limits.md)。
