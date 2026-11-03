# 质量保障

| 命令 | 覆盖内容 |
| --- | --- |
| `npm run build` | 全量重建（终态输出计数，构建耗时约 2.3s） |
| `npm run verify` | 目录/条文自洽、id 唯一、关联不变式、注解引文**逐字比对**、条旨指向的条文存在、正文不含【】、案例引用范围与去重、**裁判文书完整性且不带条文关联**、覆盖度对账 |
| `npm run stats` | 各分类分布、关联强度、被引最多条文、注解/案例/年份分布 → `db/reports/stats.json` |
| `npm run export:static` | 静态导出（GitHub Pages）：每个页面落盘 + 链接改写 + 约 73 万条站内链接自检 |
| `npm test` | 114 项：引用抽取 11 + 数据库 22 + 检索 25 + HTTP 端到端 33（含关系图谱）+ 静态导出 4 + 单文件 3 + 标签 6 + 标注 7 + 文档 3 |

`verify-db.js` 的**关键规则**：

- 注解的 `basis[].quote` 必须在被引条文正文里**逐字出现**（AIGC 注解 20 条 × 全部引文 = 0 告警）。
- `basis[].articleNumber` 与条文的 `displayNumber` 必须一致（防止“第 64 条”指到第 63 条）。
- AIGC 注解可以只有 `references`（外部依据，如法答网/会议纪要）而没有 `basis`，但必须有其一。
- 关联不变式：`t === null ⟺ c === 'document'`；案例的 `related` 不允许出现完全重复的条目（同法、同条、同写法同来源只留一条，构建时合并）；有 `t` 必有 `td`；每条关联必须有 `mentions ≥ 1`，且**不允许两条完全重复的关联**（同源 + 同目标 + 同写法 + 同可靠度必须已在构建时合并）；`meta.counts.linkMentions` 必须等于全部 `mentions` 之和。
- 条旨：`db/rubrics.json` 每条都要能对应到真实条文（`docId` + `slug`），且**条文正文里一个【】都不许有**（防止把 AIGC 条旨混进官方原文）。
- 已知告警 5 条（源语料自身的条号错位/超范围），在 `db/reports/build-report.json` 里逐条记录，不静默。
