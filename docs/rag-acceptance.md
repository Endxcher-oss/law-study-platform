# 离线语义检索验收标准

> 对应 [rag-plan.md](rag-plan.md)。状态：待执行。由 verifier 子代理独立执行；builder 自测不能替代本验收。

## 1. 角色与规则

- **builder**：实现功能，交付代码、构建产物与自测数据；
- **verifier**：只读仓库与产物，不改产品代码、不改评测集、不调阈值；用本文件的方法独立复算；
- 任一项不通过 → 整体不通过，verifier 输出「失败项 + 证据 + 复现命令」，退回 builder；
- 全部通过 → verifier 输出通过结论与证据表。

## 2. 前置条件

1. 工作区是 builder 交付的提交，`git status` 无未说明的改动；
2. `node --version` ≥ 20，`npm ci` 成功；
3. 已执行 `npm run setup:models`、`npm run build`、`npm run build:semantic`、`npm run build:runtime`、`npm run export:portable`；
4. 验收环境为桌面（Linux/macOS），浏览器用桌面 Chrome；iPhone / 移动端不在验收范围。

## 3. 指标定义

评测集 `test/fixtures/semantic-eval.json`：50 条查询，每条含 `query` 与 `expected`（1–3 个条文 id）。查询是条文内容的改写提问，**不得包含法名与条号**（否则变成关键词检索，测不出语义）；builder 在调参前定稿。

- **Recall@10**：top 10 命中任一 `expected` 的查询占比；
- **MRR**：对每条查询取第一个命中 `expected` 的名次 r，累加 `1/r` 后除以查询数（未命中记 0）；
- **BM25 基线**：现有 `server/search.js` 对同一查询的条文结果；
- **语义**：索引 top 10，不加 BM25；
- **混合**：BM25 top 50 与语义 top 50 按 RRF（k=60）融合后的 top 10。
- **相似度下限**：语义候选保留的最低余弦分数，当前 0.55；低于下限的候选不进入融合。

## 4. 验收项

### A. 构建与索引

| 编号 | 检查 | 方法 | 通过标准 |
| --- | --- | --- | --- |
| A1 | 模型下载与校验 | `npm run setup:models`，比对 SHA256 | 退出码 0；`model_int8.onnx` 的 SHA256 等于 `b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5`；许可文件存在 |
| A2 | 全量索引 | `npm run build:semantic` | `meta.count = 31311`、`dim = 512`、`order = article-id-asc`；`db/semantic/meta.json` 字段齐全 |
| A3 | 索引与数据一致 | 用 `db/` 重算 `corpusHash` 与 meta 比对 | 完全一致；全部 scale > 0 且有限 |
| A4 | 截断比例 | 读 `meta.truncated` | `truncated / count ≤ 0.02` |
| A5 | 指标脚本 | `npm run verify:semantic` | 退出码 0；报告写入 `db/reports/semantic.json`，含 BM25 / 语义 / 混合 / 下限四组指标 |

### B. 检索质量（50 条评测集）

| 编号 | 指标 | 通过标准 |
| --- | --- | --- |
| B1 | 语义 Recall@10 | ≥ 0.70 |
| B2 | 语义 MRR | ≥ 0.45 |
| B3 | 混合 Recall@10 相对 BM25 | ≥ BM25 Recall@10 + 0.10 |
| B4 | 混合 Recall@10 绝对值 | ≥ 0.70 |
| B5 | 混合 MRR | ≥ BM25 MRR |
| B6 | 稳定性 | 同一查询连续 3 次，top 10 顺序完全一致 |
| B7 | 相似度下限 | `npm test` 的 `test/semantic-floor.test.js`：评测集语义 R@10 保持 1.000；抢劫 / 抢夺 / 违约金 hard-negative 场景通过 |

复算要求：verifier 在 `/tmp` 写一次性脚本，直接读 `db/semantic/index.bin`、评测集与 `server/db.js`，用项目里的 embedder 重新编码查询并复算 B1–B5，与 `verify:semantic` 报告相差不得超过 0.01；不得直接采信 builder 的报告。

### C. 性能

| 编号 | 指标 | 方法 | 通过标准 |
| --- | --- | --- | --- |
| C1 | Node 查询编码 | 50 条评测查询，`performance.now()` | p50 ≤ 150 ms |
| C2 | Node 端到端（编码 + 索引扫描） | 同上 | p50 ≤ 250 ms |
| C3 | 浏览器首访 | 桌面 Chrome，`file://` 打开检索页并首次查询 | 从触发到出结果 ≤ 15 s |
| C4 | 浏览器后续查询 | 同一会话 10 条查询 | p50 ≤ 500 ms，p95 ≤ 800 ms |
| C5 | 无崩溃 | 上述过程观察控制台与页面 | 无未捕获异常；降级只允许一条警告 |

### D. 单文件与离线

| 编号 | 检查 | 方法 | 通过标准 |
| --- | --- | --- | --- |
| D1 | 单文件 | 检查 `dist-portable/index.html` | 文件大小 ≤ 65 MB；页面所需的 JS、wasm、模型、索引全部来自该文件，目录内没有导出产生的旁挂资源 |
| D2 | 完全离线 | DevTools 设为 Offline，或在查询前把 `fetch` / `XMLHttpRequest` / `WebSocket` 覆盖为拒绝 | 语义检索仍返回结果，页面不报错 |
| D3 | 无资源请求 | `performance.getEntriesByType('resource')` | 除文档本身外为空 |
| D4 | 其他页面 | 离线打开首页、条文页、案例页、单条文书页 | 均正常显示，无脚本错误 |
| D5 | 无外部加载 | 检查 HTML 中 `src=` / `href=` 的外部资源 | 不存在指向外部的脚本、样式、字体、图片加载（正文里的超链接不算） |

### E. 回归

| 编号 | 检查 | 方法 | 通过标准 |
| --- | --- | --- | --- |
| E1 | 单元与端到端测试 | `npm test` | 全部通过；新增测试数记入文档 |
| E2 | 数据校验 | `npm run verify` | 0 错误 |
| E3 | 服务端未受影响 | 启动 `npm start`，访问 `/search` 与 `/api/search` | 与改动前一致，无语义副作用 |
| E4 | 下限回退 | `npm test` 的 `test/hybrid.test.js`，或浏览器复验 | 语义全低于下限时保留 BM25 并显示提示；BM25 为 0 时只显示“没有命中结果”与“语义无足够相近结果”，不显示混合标记 |
| E5 | 轻量导出仍可用 | `PORTABLE_LITE=1 npm run export:portable` | 成功，产物不含语义资源，现有单文件测试通过 |
| E6 | 文档一致 | `npm test` 中的 docs 测试 | README 文档索引与各文档链接可达 |

### F. 交付物与许可

| 编号 | 检查 | 通过标准 |
| --- | --- | --- |
| F1 | 计划中的新增/修改文件 | 全部存在且职责与计划一致 |
| F2 | 模型许可 | BGE 的 MIT 许可文本出现在 HTML 注释或关于页/文档中，可被用户看到 |
| F3 | 降级路径 | 破坏一处产物（如临时移除索引）后导出或加载，页面回退 BM25 且给出明确提示 |

## 5. 判定

- A1–A5、B1–B7、C1–C5、D1–D5、E1–E6、F1–F3 全部通过 → **通过**；
- 任一不通过 → **不通过**；性能类未达标但功能正确时，verifier 仍判不通过，附实测数字供 builder 优化；
- 阈值不得由 builder 或 verifier 自行修改；确需调整时回到方案文档，由提出方书面说明理由。

## 6. 证据格式

verifier 输出一张表：

| 编号 | 方法 | 实测值 | 结论 | 证据 |
| --- | --- | --- | --- | --- |
| A1 | … | … | 通过/失败 | 命令输出片段或文件路径 |

另附：失败项清单（含复现命令）、指标复算脚本路径、浏览器截图或日志位置。报告放在 `/tmp` 或直接作为消息返回，不写入仓库。
