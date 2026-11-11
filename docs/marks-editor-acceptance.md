# 标注编辑器浏览器验收

本说明记录 ticket 08「编辑器内容接线与收口」四条端到端流程的真浏览器证据：选中文字到标注落盘、工具栏标题/列表/引用在多次重开后的稳定性、跨标签页的存储变更通知、窄屏全屏编辑的关闭保存与滚动锁恢复。流程用现有浏览器工具执行，不进入 `npm test`；模块级行为仍由 `test/` 下的单元测试覆盖。

## 环境与启动

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-11（Asia/Shanghai） |
| 分支 | `ticket/08-editor-wiring`，起点 HEAD `cede777` |
| 工作区 | `/home/Endxcher/project/law-study-platform/.worktrees/08-editor-wiring` |
| 运行期 | Node.js v26.13.0 / npm 12.2.2 |
| 服务 | `PORT=3311 LOG=0 node server/index.js`，日志关闭 |
| 页面 | `http://127.0.0.1:3311/d/civil-code/585`、`http://127.0.0.1:3311/marks` |
| 浏览器 | headless Chromium 120，1280×720 视口，会话级 profile |
| 命中页面 | 民法典第五百八十五条，`#article-text` 下 3 个 `p.para`，全文 173 字 |

启动与健康检查：

```bash
PORT=3311 LOG=0 node server/index.js
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3311/health
```

实测 health 返回 `200`；条文页、`/marks` 均返回 `200`。每条流程开始前在页面控制台清空两个本地键：

```js
localStorage.removeItem('law-study-platform.marks.v1');
localStorage.removeItem('law-study-platform.mark-window.v1');
```

约定：为保持同源存储与页面上下文连续，页面跳转使用页内 `location.href` / `location.hash`；工具自身的地址栏跳转在多次调用间可能切换浏览器上下文，只用于最后回到服务端站点。本文所有“等待”均指真实的 `setTimeout` 延时，自动保存防抖是 600 ms，断言前等待 950 ms。

## 流程一：选中 → 铅笔 → 窗口 → 输入 → 自动保存 → 高亮 → /marks

1) 在第一个 `p.para` 上建立 Range（0 到 12 字），派发 `selectionchange`，等待一帧：

```js
const el = document.getElementById('article-text');
const p = el.querySelectorAll('p.para')[0];
const r = document.createRange();
r.setStart(p.firstChild, 0);
r.setEnd(p.firstChild, 12);
const s = getSelection();
s.removeAllRanges();
s.addRange(r);
document.dispatchEvent(new Event('selectionchange'));
```

延时 100 ms 后观察到：

```json
{
  "selected": "当事人可以约定一方违约时",
  "ready": true,
  "pickHidden": false,
  "pickerText": "标注"
}
```

2) 点击 `#mark-pencil`，等待 150 ms。点铅笔时立即创建并存储一条空 body 的标注：

```json
{
  "open": true,
  "editor": true,
  "markCount": 1,
  "mark": {
    "id": "mmwbuy2opdd8nq",
    "quote": "当事人可以约定一方违约时",
    "start": 0,
    "end": 12,
    "body": ""
  },
  "highlight": "<mark class=\"user-mark\" data-mark-id=\"mmwbuy2opdd8nq\" data-mark-ids=\"mmwbuy2opdd8nq\">当事人可以约定一方违约时</mark>"
}
```

标注 id 由时间戳与随机串生成，每次运行不同；引文、偏移与高亮 DOM 是稳定断言点。

3) 聚焦 `.mark-editor`，用 `execCommand('insertHTML')` 写入段落，派发 `input`，等待 950 ms：

```js
const ed = document.querySelector('.mark-editor');
ed.focus();
document.execCommand('insertHTML', false, '<p>违约金测试笔记 <strong>粗体</strong></p>');
ed.dispatchEvent(new Event('input', { bubbles: true }));
```

观察到：

```json
{
  "status": "已自动保存",
  "body": "违约金测试笔记 **粗体**",
  "markCount": 1,
  "editorHtml": "<p>违约金测试笔记 <strong>粗体</strong></p>",
  "highlightCount": 1,
  "highlightText": "当事人可以约定一方违约时"
}
```

4) 页内跳到 `/marks`，等待渲染完成：

```json
{
  "count": "1 处标注 · 1 条条文",
  "rowCount": 1,
  "href": "/d/civil-code/585",
  "label": "民法典 第五百八十五条",
  "emptyHidden": true,
  "dataCategories": false
}
```

`/marks` 页不再输出 `data-categories`，与 spec 删除该死契约的决定一致；列表中每条标注按条文汇总，链接是绝对路径 `/d/civil-code/585`。

## 流程二：工具栏标题、列表与引用，保存后重开

### 构造内容

重新打开同一高亮。先把光标放进第一段并点工具栏 `data-cmd="h2"`：

```json
{
  "before": "<p>违约金测试笔记 <strong>粗体</strong></p>",
  "after": "<h2>违约金测试笔记 <strong>粗体</strong></h2>",
  "h2Active": true
}
```

在标题末尾按回车（真实 Enter），再用 `data-cmd="ul"` 开列表。修复后编辑器从浏览器产生的块包装中把列表提出来，得到合法块结构：

```json
{
  "afterClick": "<h2>违约金测试笔记 <strong>粗体</strong></h2><ul><li><strong><br></strong></li></ul>",
  "childTags": ["H2", "UL"]
}
```

用 `execCommand('insertText')` 与真实 Enter 建两个条目，再按两次 Enter 退出列表，光标落在列表后的新块：

```json
{
  "html": "<h2>违约金测试笔记 <strong>粗体</strong></h2><ul><li><strong>第一项</strong></li><li><strong>第二项</strong></li></ul><div><b><br></b></div>",
  "childTags": ["H2", "UL", "DIV"],
  "liCount": 2,
  "ulCount": 1
}
```

点 `data-cmd="cite"` 打开 `§` 弹层，向 `.mark-cite-input` 写入“违约金”，派发 `input`，等待 800 ms（150 ms 防抖 + `/api/suggest` 请求）：

```json
{
  "panelHidden": false,
  "citeBtnActive": true,
  "queryTyped": "违约金",
  "itemCount": 5,
  "firstThree": [
    "《民法典》第五百八十五条违约金的约定与调整",
    "《民法典》第五百八十八条违约金与定金的选择",
    "《民法典合同编通则解释》第六十六条……"
  ],
  "activeIndex": "0"
}
```

依次派发 `ArrowDown`、`ArrowUp`、`Enter`；实测当前项从 `0` 变为 `1` 再回到 `0`，回车后弹层关闭，引用以链接插入。等待 950 ms 后：

```json
{
  "panelHidden": true,
  "status": "已自动保存",
  "editorHtml": "<h2>违约金测试笔记 <strong>粗体</strong></h2><ul><li><strong>第一项</strong></li><li><strong>第二项</strong></li></ul><p><a class=\"cite\" href=\"/d/civil-code/585\" data-cite=\"/d/civil-code/585\" title=\"Ctrl / Cmd + 点击在新标签页打开\">《民法典》第五百八十五条</a></p>",
  "body": "# 违约金测试笔记 **粗体**\n\n- **第一项**\n- **第二项**\n\n[《民法典》第五百八十五条]\u0028/d/civil-code/585)"
}
```

body 中引用链接的左括号在 JSON 里以 `\u0028` 转义书写，解析后就是普通左括号；值本身与存储一致。

### 三次关闭/重开

每次关闭都经 `onClose` 调一次 `saveCurrent`，因此一次关闭/重开就是一次真实的“序列化 → 重新渲染”往返。连续三次的结果：

| 轮次 | 标题标签 | 列表数 | 列表项 | 引用 href / data-cite | 子块顺序 |
| --- | --- | --- | --- | --- | --- |
| 第 1 次重开 | `H2` | 1 | 2 | `/d/civil-code/585` / `/d/civil-code/585` | `H2, UL, P` |
| 第 2 次重开 | `H2` | 1 | 2 | `/d/civil-code/585` / `/d/civil-code/585` | `H2, UL, P` |
| 第 3 次重开 | `H2` | 1 | 2 | `/d/civil-code/585` / `/d/civil-code/585` | `H2, UL, P` |

三次重开后 Markdown body 长度均为 72，与保存时逐字节一致；标题没有降级成 h3/h4，列表仍是单个 `<ul>`、两个 `<li>`，引用仍是 `<a class="cite">`。`data-cite` 是规范路径，`href` 是当前发布形态的 `/d/...` 路径。

### Ctrl/Cmd 点击引用

把 `window.open` 替换为记录器后，在 `a.cite` 上派发带 `ctrlKey` 的点击：

```js
const opened = [];
window.open = (u) => { opened.push(u); return { opener: null }; };
document.querySelector('.mark-editor a.cite').dispatchEvent(
  new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
);
```

```json
{
  "opened": ["/d/civil-code/585"],
  "editorOpen": true,
  "status": "已自动保存",
  "url": "http://127.0.0.1:3311/d/civil-code/585"
}
```

引用在新窗口打开，当前页与编辑器不跳走，且点击前先补存了一次。

### 验收中发现并修复的两个缺陷

- **列表在保存后拍平成普通段落**。Chromium 120 的 `insertUnorderedList` 把 `<ul>` 套在 `<p>`/`<div>` 里（`<p><ul><li>…</li></ul></p>`），旧的 `serialize` 只取块内纯文本，列表语义丢失。修复在 `public/mark-editor.js`：列表命令执行后由 `hoistLists` 把 `p`/`div` 直接子级的 `ul`/`ol` 提到块外，再移除空包装。修复只改编辑器接线，不动存储与格式规则。
- **空行内标记写成星号**。退出列表后浏览器的块会继承 `<b><br></b>`；插入引用后留下空 `<b></b>`，序列化成 `****`，重开后显示为裸星号。修复在 `public/note-format.js`：空的行内 `strong/b`、`em/i`、`code`、`a` 不再产出 Markdown 标记；`test/note-format.test.js` 增加了回归断言。

两处修复后 `npm test` 仍为 182 项全过；流程二的复测不再出现列表降级与星号残留。

## 流程三：跨标签页语义

### 单页工具的限制

本会话的浏览器工具只驱动一个页面，无法稳定地开第二个可写标签页；而 `storage` 事件在写入方标签页不会触发。因此这里显式采用**合成 `StorageEvent`** 来走 `marks-store` 的生产 `localAdapter` 路径：先改写同一信封下的 `localStorage`，再派发与真实跨页事件同形的 `StorageEvent`。这一点与真实双标签页存在差别，不能据此宣称“两个真实标签页已验证”。

```js
const KEY = 'law-study-platform.marks.v1';
const store = JSON.parse(localStorage.getItem(KEY));
store.marks[id] = extraMark;
const newValue = JSON.stringify(store);
localStorage.setItem(KEY, newValue);
window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue }));
```

### 条文页：高亮无需刷新即更新

新增标注的引文取自拼接后的条文文本，`start`/`end` 为 56/70：

```json
{
  "beforeHighlights": 1,
  "afterHighlights": 2,
  "highlightTexts": [
    "当事人可以约定一方违约时",
    "约定的违约金低于造成的损失的"
  ],
  "storedCount": 2,
  "reloaded": false
}
```

事件派发后没有调用 `location.reload()`，`mark.user-mark` 从 1 个变为 2 个，说明 `store.subscribe` 的回调重新读取并重绘了条文高亮。

随后页内跳到 `/marks`：

```json
{
  "count": "2 处标注 · 1 条条文",
  "rowCount": 1,
  "row": {
    "label": "民法典 第五百八十五条",
    "href": "/d/civil-code/585",
    "date": "2 处标注"
  },
  "emptyHidden": true
}
```

### /marks 页：列表原地刷新

在 `/marks` 页上再注入一条属于另一条文（`/d/civil-code/278`）的合法记录，派发同一事件。页面地址不变、未刷新，列表从 1 行变为 2 行：

```json
{
  "before": { "count": "2 处标注 · 1 条条文", "rows": 1 },
  "after": {
    "count": "3 处标注 · 2 条条文",
    "rows": 2,
    "hrefs": ["/d/civil-code/585", "/d/civil-code/278"]
  },
  "url": "http://127.0.0.1:3311/marks",
  "storedCount": 3
}
```

### 存储 adapter 的单元测试覆盖

生产 adapter 的行为在 `test/marks-store.test.js` 的「生产 adapter：读写 localStorage，storage 事件只转发本存储键的变化」用例中覆盖：用假 `window.localStorage` 与假 `addEventListener` 验证 `read`/`write`，并验证 `storage` 事件只在 `key` 等于本存储键或为空（清空 `localStorage`）时转发。订阅通知、按条文归属与残缺清理由同文件的其它用例覆盖；本流程的合成事件正是这条 adapter 订阅链路的端到端补充。

## 流程四：窄屏/全屏关闭保存与滚动锁

### 全屏布局

把 `window.innerWidth` 覆盖为 500 并派发 `resize`，然后打开编辑器：

```js
Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => 500 });
window.dispatchEvent(new Event('resize'));
```

```json
{
  "className": "mark-window is-compact is-focused",
  "ariaModal": "true",
  "compact": true,
  "markVh": "720px",
  "markVt": "0px",
  "locked": true,
  "hint": "关闭即保存",
  "inlineStyle": { "left": "", "top": "", "width": "", "height": "" },
  "editorOpen": true
}
```

`.mark-window.is-compact`、`aria-modal="true"`、`--mark-vh`/`--mark-vt`、`html.is-mark-locked` 都出现；浮动窗口的内联几何被清空，因此全屏不读写窗口几何。

### 按钮关闭

在正文末尾输入“（窄屏补记）”，此时状态是 `正在保存…`；点 `.mark-close` 后等待 250 ms：

```json
{
  "windowHidden": true,
  "lockedAfter": false,
  "savedContains": true,
  "savedBodyTail": "ivil-code/585)（窄屏补记）",
  "markCount": 3
}
```

关闭即保存，窗口隐藏，滚动锁移除。当前记录共 3 条（条文页 2 条 + 流程三注入的另一条文 1 条）。

### Esc 关闭

再次打开（仍为 500 宽），输入“（Esc 关闭）”，按真实 Escape：

```json
{
  "windowHidden": true,
  "locked": false,
  "savedContainsEsc": true,
  "savedTail": "/civil-code/585)（窄屏补记）（Esc 关闭）",
  "bodyLength": 86,
  "highlightCount": 2,
  "geometryKey": null
}
```

Esc 与按钮走同一条 `close` → `onClose` → `saveCurrent` 路径。全屏下 `law-study-platform.mark-window.v1` 保持为 `null`，与“全屏不写窗口几何”的实现一致。验收后恢复真实宽度：

```js
delete window.innerWidth;
window.dispatchEvent(new Event('resize'));
```

或直接刷新页面；实测刷新后 `window.innerWidth` 回到 1280。

## 重构后的额外核对

- `window.LawMarks === undefined`：条文页与单文件版均为 `undefined`，生产代码已无该测试出口。
- 连续 5 次打开/关闭：每次 `document.querySelectorAll('.mark-window').length` 都是 1，最终只剩 1 个隐藏窗口，`is-mark-locked` 为 `false`，没有重复挂载。
- 控制台：整个验收过程收集到 `No console messages captured.`，没有 error/warning 输出。
- 刷新持久化：刷新后 `law-study-platform.marks.v1` 仍在，3 条记录、条文页 2 个高亮，正文包含流程二与流程四写入的全部内容。
- `/marks` 排序控件仍可用；`data-marks-empty` 在有记录时隐藏。

### 单文件版冒烟

用轻量样例导出一份只含 `civil-code` 的单文件：

```bash
PORTABLE_LITE=1 PORTABLE_DOCS=civil-code PORTABLE_SKIP_CASES=1 PORTABLE_OUT=./tmp-portable-smoke.html node scripts/export-portable.js
```

产物约 0.6 MB。用 `file:///…/tmp-portable-smoke.html` 打开后：

1) 首页正常渲染；`#/d/civil-code/585` 进入条文页，`#article-text` 下 3 个 `p.para`，`window.__DSH_PORTABLE` 为布尔值，`window.__DSH_CITE` 是函数。
2) 选 8 字（“当事人可以约定一”），点铅笔，写入 `<p>单文件版标注</p>`，等待 950 ms：`status` 为 `已自动保存`，`body` 为 `单文件版标注`，高亮 1 个，`.mark-window` 1 个。
3) 切到 `#/marks`：`count` 为 `1 处标注 · 1 条条文`，链接是 hash 路径 `#/d/civil-code/585`。
4) 切回 `#/d/civil-code/585`：高亮仍在；点高亮重开，编辑器内容为 `<p>单文件版标注</p>`，状态 `自动保存`。

说明：浏览器进程看不到命令级 `/tmp`，所以样例先导出到工作区再删除；`file://` 能正常加载并执行整份单文件，`dsh:rendered` 重渲染后标注与编辑器仍能重新挂载。该冒烟只覆盖“打开 → 标注 → 离开 → 回来”的最小闭环，未覆盖单文件下的引用选择器与窄屏布局。

## 最终校验结果

| 命令 | 结果 |
| --- | --- |
| `npm test` | 182 项通过，0 失败，0 跳过（约 2.9 s） |
| `npm run verify` | 无错误；5 条既有数据警告（条号与位置不符、案例引用超出条文数等，与本次改动无关） |
| `node --test test/docs.test.js` | 全部通过 |
| `git merge spec/marks-editor` | 已是最新（Already up to date） |
| `git status` | 干净（提交后） |

`npm run verify` 的规模数字：文件 521、条文 31311、关联 2719、案例 278、注解 20。

## 已知限制

- **旧笔记不迁移**：旧版序列化器写下的正文仍可读、可重开且保持稳定，但不会自动改写成新格式；本次没有 schema 迁移。
- **孤儿标注只存不画**：正文修订后找不到落点的标注仍留在 `localStorage`，只是不再涂色，也没有新增界面提示；本次不删除、不迁移。
- **跨标签页只用合成事件验证**：如上所述，单页工具无法开真实第二标签页；`storage` 事件的过滤与转发由 `test/marks-store.test.js` 的生产 adapter 用例覆盖，刷新行为由合成事件覆盖，真实双页端到端未验证。
- **空行内标记被省略**：序列化时空的 `strong/b`、`em/i`、`code`、`a` 不产出 Markdown 标记；这是修复星号残留后的有意行为。
- **单文件冒烟范围有限**：只验证打开、标注、离开与回来；引用选择器、窄屏布局与图片等未在单文件形态下重复验收。

## 清理

验收结束后：

```js
localStorage.removeItem('law-study-platform.marks.v1');
localStorage.removeItem('law-study-platform.mark-window.v1');
```

并用 `job_kill` 停掉 `3311` 上的服务进程。
