# 标注编辑器浏览器验收

本说明记录标注编辑器四条端到端流程的真浏览器证据，以及代码审查后补做的复查证据：两个真实标签页的跨页同步、页面隐藏补存与 IME 组合期、视口节流、`/marks` 子节点守卫与两种排序、单文件（`file://`）条文引用。流程用现有浏览器工具执行，不进入 `npm test`；模块级行为仍由 `test/` 下的单元测试覆盖。

## 环境与启动

| 项 | 值 |
| --- | --- |
| 日期 | 2026-11-11（Asia/Shanghai） |
| 分支 | `ticket/review-fixes`（复查分支，基于 `spec/marks-editor` @ `9ef227e`） |
| 工作区 | `/home/Endxcher/project/law-study-platform/.worktrees/review-fixes` |
| 运行期 | Node.js v26.13.0 / npm 12.2.2 |
| 服务 | `PORT=3319 LOG=0 node server/index.js`，日志关闭 |
| 页面 | `http://127.0.0.1:3319/d/civil-code/585`、`http://127.0.0.1:3319/marks` |
| 浏览器 | headless Chromium 120，1280×720 视口，会话级 profile |
| 命中页面 | 民法典第五百八十五条，`#article-text` 下 3 个 `p.para`，全文 173 字 |

流程一、二、四的端到端证据首次记录在 `ticket/08-editor-wiring` 会话（`PORT=3311`，HEAD `cede777`）；本轮审查改动的是视口节流、页面隐藏补存、`/marks` 子节点守卫、空行内序列化与排序归属，这四条流程涉及的接口与 DOM 没有变化，因此沿用当时记录。流程三、页面隐藏与 IME、视口节流、`/marks` 守卫与排序、单文件引用的证据都在上表环境下重新录制。

启动与健康检查：

```bash
PORT=3319 LOG=0 node server/index.js
curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3319/health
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
- **空行内标记写成星号**。退出列表后浏览器的块会继承 `<b><br></b>`；插入引用后留下空 `<b></b>`，序列化成 `****`，重开后显示为裸星号。修复在 `public/note-format.js`：空的行内 `strong/b`、`em/i`、`code`、`a` 不再产出 Markdown 标记；本轮复查进一步覆盖了只含 `<br>` 的 `<b><br></b>`、`<em><br></em>`、`<code><br></code>`、`<a><br></a>`，序列化时同样省略，而 `<b>a<br>b</b>` 仍写回 `**a\nb**`。`test/note-format.test.js` 有对应的空标记断言。

两处修复后全量测试通过；本轮复查时点为 183 项。

## 流程三：两个真实标签页的跨页同步

### 打开两个同源标签页

在条文页 A 用 `window.open` 打开 B（`/marks`）与 C（第二个条文标签页），轮询到 `readyState` 为 `complete`。此时的初始状态：

```json
{
  "readyB": "complete",
  "pageB": true,
  "countB": "",
  "emptyHiddenB": false,
  "articleC": true,
  "cHighlights": 0,
  "bUrl": "http://127.0.0.1:3319/marks",
  "cUrl": "http://127.0.0.1:3319/d/civil-code/585"
}
```

两个标签页与 A 同源，因此可以直接通过 `window.open` 返回的 `WindowProxy` 读取 `b.document` / `c.document`，无需刷新、无需合成事件。写入发生在 A，`storage` 事件按浏览器规则只发给 B 与 C，不发给 A。

### 在 A 创建标注，B 与 C 同时更新

在 A 中按流程一的方式选中“当事人可以约定一方违约时”并点铅笔：

```json
{"selected": "当事人可以约定一方违约时", "pencilHidden": false}
{"open": true, "editor": true, "marks": 1, "highlights": 1}
```

在编辑器里输入并保存后（同一段标记也用于下面的隐藏补存与 IME 验证），从 A 读取 B 与 C：

```json
{
  "tabB": {
    "url": "http://127.0.0.1:3319/marks",
    "count": "1 处标注 · 1 条条文",
    "rows": 1,
    "firstHref": "/d/civil-code/585",
    "emptyHidden": true
  },
  "tabC": {
    "url": "http://127.0.0.1:3319/d/civil-code/585",
    "highlights": 1,
    "texts": ["当事人可以约定一方违约时"]
  },
  "tabA": {
    "url": "http://127.0.0.1:3319/d/civil-code/585",
    "highlights": 1
  }
}
```

B 的 `[data-marks-count]` 与列表行、C 的正文高亮都在没有调用 `location.reload()` 的情况下更新；两个标签页是真实页面，`storage` 事件由浏览器派发。

### 在 A 删除标注，C 的高亮与 B 的列表一起清除

点 A 的高亮重新打开编辑器，再点“删除标注”，等待 950 ms：

```json
{
  "editorOpenedOnClick": true,
  "tabAHighlights": 0,
  "tabAWindowHidden": true,
  "tabCHighlights": 0,
  "tabB": {
    "count": "1 处标注 · 1 条条文",
    "rows": 0,
    "emptyHidden": false
  },
  "storedMarks": {}
}
```

C 的高亮消失、B 的列表行清空并显示空状态。B 的 `[data-marks-count]` 文本保留最后一次渲染的值：`/marks` 的空列表分支先返回、不重写计数文本，这是既有行为，守卫修复只保证子节点缺失时不抛错。存储已清空。

### 存储 adapter 的单元测试覆盖

生产 adapter 的行为在 `test/marks-store.test.js` 的「生产 adapter：读写 localStorage，storage 事件只转发本存储键的变化」用例中覆盖：用假 `window.localStorage` 与假 `addEventListener` 验证 `read`/`write`，并验证 `storage` 事件只在 `key` 等于本存储键或为空（清空 `localStorage`）时转发。订阅通知、按条文归属与残缺清理由同文件的其它用例覆盖；上面的两个真实标签页是该 adapter 订阅链路的端到端证据。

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

关闭即保存，窗口隐藏，滚动锁移除。当时记录共 3 条（条文页 2 条 + 当时跨页流程注入的另一条文 1 条）。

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

## 页面隐藏补存与 IME 组合期

### pagehide：只补存，不关窗口

编辑器打开时输入“页面隐藏补存”并立即派发 `pagehide`，在自动保存防抖（600 ms）之内、300 ms 处读取：

```json
{
  "statusBeforeHide": "正在保存…",
  "bodyAt300ms": "页面隐藏补存",
  "statusAt300ms": "已自动保存",
  "windowHidden": false,
  "editorVisible": true,
  "editorText": "页面隐藏补存"
}
```

300 ms 小于防抖时间，body 已经落盘且状态变为“已自动保存”，说明是 `mark-editor` 的 `pagehide` 处理调用了 `saveCurrent`；窗口没有隐藏、编辑器仍可见，`editor-shell` 不再在页面隐藏时关闭编辑器。

### visibilitychange（hidden）：同样只补存

把 `document.visibilityState` 覆盖为 `hidden` 并派发 `visibilitychange`，300 ms 后：

```json
{
  "visibilityState": "hidden",
  "bodyAt300ms": "页面隐藏补存可见性隐藏补存",
  "statusAt300ms": "已自动保存",
  "windowHidden": false,
  "editorVisible": true,
  "editorText": "页面隐藏补存可见性隐藏补存"
}
```

测试后删除覆盖，`visibilityState` 恢复为真实值。

### IME：组合期间不落盘，compositionend 后落盘

保持编辑器打开，派发 `compositionstart`，写入“拼音组合中的内容”并派发 `input`，等待 950 ms（大于 600 ms 防抖）：

```json
{
  "bodyBeforeComposition": "页面隐藏补存可见性隐藏补存",
  "bodyAfterInputWait950": "页面隐藏补存可见性隐藏补存",
  "savedDuringComposition": false,
  "statusDuringComposition": "已自动保存",
  "bodyAfterCompositionEnd950": "页面隐藏补存可见性隐藏补存拼音组合中的内容",
  "statusAfterCompositionEnd": "已自动保存"
}
```

组合期间等待超过防抖时间也没有落盘；派发 `compositionend` 后，同一段内容才写入并显示“已自动保存”。

## 视口节流与布局

编辑器外壳的视口监听改为 `requestAnimationFrame` 队列：同一帧内的多次 `visualViewport` 滚动或 `resize` 只触发一次同步。打开编辑器后把 `requestAnimationFrame` 包一层计数器，同步派发 10 次 `visualViewport` 的 `scroll`：

```json
{"rafCallsAfter10Scrolls": 1}
```

10 次事件只排入 1 次 rAF。随后把 `visualViewport.height` 覆盖为 540、`offsetTop` 覆盖为 70 并派发 `resize`，等待 200 ms：

```json
{
  "before": {
    "vh": "720px",
    "vt": "0px",
    "className": "mark-window is-focused",
    "width": "380px"
  },
  "after": {
    "vh": "540px",
    "vt": "70px",
    "className": "mark-window is-focused",
    "width": "380px",
    "editorVisible": true
  },
  "rafCallsForResize": 2
}
```

`--mark-vh`/`--mark-vt` 随节流后的 rAF 更新，浮动布局保持原样；`rafCallsForResize` 是累计值（滚动批次 1 次 + 本次 resize 1 次）。再把 `innerWidth` 覆盖为 500 并派发 `resize`：

```json
{
  "narrow": {
    "className": "mark-window is-focused is-compact",
    "ariaModal": "true",
    "inlineWidth": "",
    "locked": true,
    "hint": "关闭即保存"
  },
  "restored": {
    "className": "mark-window is-focused",
    "ariaModal": "false",
    "width": "380px",
    "locked": false,
    "vh": "720px"
  }
}
```

窄屏切换为全屏布局、滚动锁生效；恢复宽度后回到浮动布局并解锁。`visualViewport` 的 `scroll` 监听以 `{ passive: true }` 注册，符合 `docs/conventions.md` 对滚动监听的要求。

## /marks 子节点守卫与排序

### 子节点缺失时不抛错

在 B 标签页移除 `[data-marks-page]` 下的列表、空状态、计数与表头节点（表头里的排序控件也随之移除），安装 `error` 监听后派发 `dsh:rendered` 触发重新渲染，等待 120 ms：

```json
{
  "removed": [
    "[data-marks-list]=true",
    "[data-marks-empty]=true",
    "[data-marks-count]=true",
    "[data-marks-head]=true",
    "[data-marks-sort]=false"
  ],
  "observed": {
    "childCount": 0,
    "pageExists": true,
    "errors": [],
    "headingVisible": true
  }
}
```

五类节点全部缺失时渲染没有抛出未捕获错误，页面标题与容器仍在；`test/article-context.test.js` 也有同形的无 DOM 单测。

### 两种排序

重新加载 B 后，在 A 与 C 上创建标注：A 的条文 585 两条、C 的条文 586 一条。B 的默认排序是“标注数”，切换为“最近修改”再切回：

```json
{
  "countText": "3 处标注 · 2 条条文",
  "countMode": {
    "value": "count",
    "rows": [
      {"href": "/d/civil-code/585", "label": "民法典 第五百八十五条", "date": "2 处标注"},
      {"href": "/d/civil-code/586", "label": "民法典 第五百八十六条", "date": "1 处标注"}
    ]
  },
  "recentMode": {
    "value": "recent",
    "rows": [
      {"href": "/d/civil-code/586", "label": "民法典 第五百八十六条", "date": "1 处标注"},
      {"href": "/d/civil-code/585", "label": "民法典 第五百八十五条", "date": "2 处标注"}
    ]
  },
  "backToCount": [
    {"href": "/d/civil-code/585", "label": "民法典 第五百八十五条", "date": "2 处标注"},
    {"href": "/d/civil-code/586", "label": "民法典 第五百八十六条", "date": "1 处标注"}
  ]
}
```

“标注数”按条数降序；586 的标注最后写入，所以“最近修改”把 586 排在第一。两种比较器现在都在 `public/marks.js` 的页面装配里，存储模块只负责按条文汇总。

## 单文件（file://）条文引用

用轻量样例导出只含 `civil-code` 的单文件：

```bash
PORTABLE_LITE=1 PORTABLE_DOCS=civil-code PORTABLE_SKIP_CASES=1 PORTABLE_OUT=.tmp/accept.html node scripts/export-portable.js
```

产物 `0.6 MB`，用 `file:///…/.tmp/accept.html` 打开。首页进入 `#/d/civil-code/585` 后：

```json
{
  "portable": "boolean",
  "citeIsFunction": true,
  "url": "file:///…/.tmp/accept.html#/d/civil-code/585",
  "paras": 3
}
```

选中文字、点铅笔打开编辑器，写入“单文件引用测试”；点工具栏 `§` 打开引用弹层，输入“违约金”并等待 800 ms：

```json
{
  "panelHidden": false,
  "itemCount": 8,
  "firstItem": "《民法典》第五百八十五条违约金的约定与调整",
  "activeIndex": "0"
}
```

在输入框派发 `Enter` 插入当前项，等待 950 ms：

```json
{
  "panelHidden": true,
  "body": "单文件引用测试[《民法典》第五百八十五条]\u0028/d/civil-code/585)",
  "editorHtml": "<p>单文件引用测试<a class=\"cite\" href=\"#/d/civil-code/585\" data-cite=\"/d/civil-code/585\" title=\"Ctrl / Cmd + 点击在新标签页打开\">《民法典》第五百八十五条</a></p>",
  "href": "#/d/civil-code/585",
  "dataCite": "/d/civil-code/585",
  "status": "已自动保存"
}
```

关闭编辑器后点正文高亮重开，引用仍在：

```json
{
  "closedAfterSave": true,
  "reopened": true,
  "editorHtml": "<p>单文件引用测试<a class=\"cite\" href=\"#/d/civil-code/585\" data-cite=\"/d/civil-code/585\" title=\"Ctrl / Cmd + 点击在新标签页打开\">《民法典》第五百八十五条</a></p>",
  "href": "#/d/civil-code/585",
  "dataCite": "/d/civil-code/585",
  "body": "单文件引用测试[《民法典》第五百八十五条]\u0028/d/civil-code/585)"
}
```

body 中引用链接的左括号以 `\u0028` 转义书写，解析后就是普通左括号；存储值与上面的 `data-cite` 一致。

单文件形态的 `href` 是 hash 路径 `#/d/civil-code/585`，`data-cite` 与 Markdown body 始终是规范路径 `/d/civil-code/585`；保存、重开后两者都不互换。验收后删除 `.tmp/accept.html`，并清空 `file://` 与 `http://127.0.0.1:3319` 两个来源的本地键。

## 重构后的额外核对

- `window.LawMarks === undefined`：条文页与单文件版均为 `undefined`，生产代码已无该测试出口。
- 连续 5 次打开/关闭：每次 `document.querySelectorAll('.mark-window').length` 都是 1，最终只剩 1 个隐藏窗口，`is-mark-locked` 为 `false`，没有重复挂载。
- 控制台：整个验收过程没有 error/warning 输出。
- 刷新持久化：刷新后 `law-study-platform.marks.v1` 仍在，条文页高亮与正文内容都恢复。
- `/marks` 排序控件可用；`data-marks-empty` 在有记录时隐藏。

## 最终校验结果

| 命令 | 结果 |
| --- | --- |
| `npm test` | 183 项通过，0 失败，0 跳过 |
| `npm run verify` | 无错误；5 条既有数据警告（条号与位置不符、案例引用超出条文数等，与本次改动无关） |
| `node --test test/docs.test.js` | 全部通过 |
| `git status` | 干净（提交后） |

`npm run verify` 的规模数字：文件 521、条文 31311、关联 2719、案例 278、注解 20。

## 已知限制

- **旧笔记不迁移**：旧版序列化器写下的正文仍可读、可重开且保持稳定，但不会自动改写成新格式；本次没有 schema 迁移。
- **孤儿标注只存不画**：正文修订后找不到落点的标注仍留在 `localStorage`，只是不再涂色，也没有新增界面提示；本次不删除、不迁移。
- **跨标签页已用两个真实标签页验证**：B 与 C 由 A 的 `window.open` 创建，通过同源 `WindowProxy` 读取。写入方标签页 A 按浏览器规则不接收自己的 `storage` 事件，A 的刷新由本页 `store.put` 的直接通知完成。
- **空行内标记被省略**：序列化时空的 `strong/b`、`em/i`、`code`、`a` 不产出 Markdown 标记，只含 `<br>` 的同类包裹也不产出；这是修复星号残留后的有意行为。
- **`/marks` 空列表不重写计数文本**：列表清空时只切换空状态并清空行，计数保留最后一次渲染的值；这是既有行为，本次只补子节点守卫。
- **单文件引用验收范围有限**：只验证轻量单文件、单部文档下的搜索、插入、保存与重开；语义检索与全量导出未在单文件形态下重复验收。

## 清理

验收结束后：

```js
localStorage.removeItem('law-study-platform.marks.v1');
localStorage.removeItem('law-study-platform.mark-window.v1');
```

删除 `.tmp/accept.html`，并用 `job_kill` 停掉 `3319` 上的服务进程。
