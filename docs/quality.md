# 质量保障

| 命令 | 覆盖内容 |
| --- | --- |
| `npm run build` | 全量重建（终态输出计数，构建耗时约 2.3s） |
| `npm run verify` | 目录/条文自洽、id 唯一、关联不变式、注解引文**逐字比对**、条旨指向的条文存在、正文不含【】、案例引用范围与去重、**裁判文书完整性且不带条文关联**、覆盖度对账 |
| `npm run stats` | 各分类分布、关联强度、被引最多条文、注解/案例/年份分布 → `db/reports/stats.json` |
| `npm run setup:models` | 按固定 SHA256 下载并校验 BGE 模型、词表与分词配置，写入 MIT 许可原文 |
| `npm run build:semantic` | 全量编码 31,311 条条文 → `db/semantic/`；支持 `--limit N`、`--threads N` |
| `npm run build:runtime` | esbuild 打包 `public/semantic/*` → `build/semantic.bundle.js` |
| `npm run verify:semantic` | 索引完整性（count/dim/order/corpusHash/scale）、50 条评测的 BM25 / 语义 / 混合 / 下限 R@10 与 MRR、延迟与稳定性 → `db/reports/semantic.json` |
| `npm run export:portable` | 单文件导出：整站 + 数据 + 语义资源打成一份 HTML，供 `file://` 直接打开；`PORTABLE_LITE=1` 只导出关键词版 |
| `npm test` | 197 项：引用抽取 11 + 数据库 23 + 检索 25 + HTTP 端到端 35（含关系图谱与畸形路径）+ 路由 4 + 单文件 4 + 标签 6 + 标注存储 7 + 标注格式 10 + 落点计划 10 + 引用选择器 14 + 文章上下文 12 + 条文链接 8（模块 7 + 服务端 1）+ 分词器 5 + 语义 6 + 混合检索 8 + 相似度下限 6 + 文档 3 |

语义检索的**判据**：

- 索引与 `db/` 的 `corpusHash` 完全一致；全部 scale 为正且有限；截断比例不超过 2%。
- 50 条评测集的查询是条文改写提问，不含法名与条号；`expected` 只指向真实条文；评测集在调参前定稿。
- 语义召回的筛选与 BM25 同一口径（分类 / 单部法律 / 只看有注解）；混合结果不得出现筛选之外的条文，命中数也不得被越界语义结果抬高。
- 相似度下限 0.55：评测集语义 R@10 不降；抢劫 / 抢夺 / 违约金三组 hard-negative 场景达标；全部低于下限时保留 BM25 并提示“语义无足够相近结果”。
- 自测指标（本机）：BM25 R@10 0.660 / MRR 0.600；语义 R@10 1.000 / MRR 0.918；混合 R@10 1.000 / MRR 0.917；下限 0.55 后语义 R@10 1.000 / MRR 0.918、混合 R@10 1.000 / MRR 0.917。报告在 `db/reports/semantic.json`，阈值以 [rag-acceptance.md](rag-acceptance.md) 为准，验收由 verifier 独立复算。

`verify-db.js` 的**关键规则**：

- 注解的 `basis[].quote` 必须在被引条文正文里**逐字出现**（AIGC 注解 20 条 × 全部引文 = 0 告警）。
- `basis[].articleNumber` 与条文的 `displayNumber` 必须一致（防止“第 64 条”指到第 63 条）。
- AIGC 注解可以只有 `references`（外部依据，如法答网/会议纪要）而没有 `basis`，但必须有其一。
- 关联不变式：`t === null ⟺ c === 'document'`；案例的 `related` 不允许出现完全重复的条目（同法、同条、同写法同来源只留一条，构建时合并）；有 `t` 必有 `td`；每条关联必须有 `mentions ≥ 1`，且**不允许两条完全重复的关联**（同源 + 同目标 + 同写法 + 同可靠度必须已在构建时合并）；`meta.counts.linkMentions` 必须等于全部 `mentions` 之和。
- 条旨：`db/rubrics.json` 每条都要能对应到真实条文（`docId` + `slug`），且**条文正文里一个【】都不许有**（防止把 AIGC 条旨混进官方原文）。
- 已知告警 5 条（源语料自身的条号错位/超范围），在 `db/reports/build-report.json` 里逐条记录，不静默。
