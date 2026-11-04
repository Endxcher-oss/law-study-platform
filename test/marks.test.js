import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'marks.js'), 'utf8');

function makeApi(options = {}) {
  const data = new Map();
  const window = {
    __DSH_PORTABLE: !!options.portable,
    localStorage: {
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
    },
  };
  const sandbox = { window, localStorage: window.localStorage, console, Date, JSON, Math };
  vm.runInNewContext(SOURCE, sandbox);
  return { api: window.LawMarks, data };
}

const mark = (n, body, extra = {}) => ({
  id: `m${n}`, articleId: `civil-code-${n}`, docId: 'civil-code', law: '民法典',
  number: `第五百${n}条`, slug: String(n), category: '法律',
  quote: '违约金', prefix: '', suffix: '', start: 0, end: 3, body,
  updatedAt: n, ...extra,
});

test('Markdown 渲染：只放行白名单标签，链接限 http(s)', () => {
  const { api } = makeApi();
  assert.equal(api.mdToHtml('**加粗**'), '<p><strong>加粗</strong></p>');
  assert.equal(api.mdToHtml('# 标题'), '<h2>标题</h2>');
  assert.equal(api.mdToHtml('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(api.mdToHtml('`code` 与 [法条](https://example.com)'), '<p><code>code</code> 与 <a href="https://example.com" target="_blank" rel="noopener">法条</a></p>');
  assert.ok(api.mdToHtml('<script>alert(1)</script>').includes('&lt;script&gt;'), '应转义 HTML');
  assert.ok(!api.mdToHtml('[x](javascript:alert(1))').includes('<a '), '不生成 javascript 链接');
  assert.equal(api.mdToHtml('```\n<b>x</b>\n```'), '<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
});

test('标注定位：优先用偏移，位置变了按前后文找回，找不到返回 null', () => {
  const { api } = makeApi();
  const m = { quote: '违约金', prefix: '约定', start: 2, end: 5 };
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(api.resolveAnchor('AA违约金BB', m)), { start: 2, end: 5 });
  assert.deepEqual(plain(api.resolveAnchor('约定违约金过高', { quote: '违约金', prefix: '约定', start: 9, end: 12 })), { start: 2, end: 5 });
  assert.deepEqual(plain(api.resolveAnchor('违约金', { quote: '违约金', start: 0, end: 3 })), { start: 0, end: 3 });
  assert.equal(api.resolveAnchor('没有这两个字', { quote: '违约金' }), null);
});

test('多段选区：一段标注覆盖多个不连续片段，偏移失效时按前缀找回', () => {
  const { api } = makeApi();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const text = '甲乙违约金丙丁定金戊己';
  const a = text.indexOf('违约金');
  const b = text.indexOf('定金');
  const mark = {
    id: 'm1', quote: '违约金', start: a,
    segments: [
      { start: a, quote: '违约金', prefix: '甲乙' },
      { start: b, quote: '定金', prefix: '丙丁' },
    ],
  };
  const hits = plain(api.anchorRanges(text, mark));
  assert.deepEqual(hits.map((h) => [h.start, h.end]), [[a, a + 3], [b, b + 2]]);

  const moved = plain(api.anchorRanges('序言 甲乙违约金丙丁定金', {
    id: 'm2', quote: '违约金', start: 0,
    segments: [
      { start: 0, quote: '违约金', prefix: '甲乙' },
      { start: 0, quote: '定金', prefix: '丙丁' },
    ],
  }));
  assert.deepEqual(moved.map((h) => [h.start, h.end]), [[5, 8], [10, 12]]);
});

test('高亮区间：重叠合并为一整段并保留多个标注 id', () => {
  const { api } = makeApi();
  const merged = api.mergeSpans([
    { start: 5, end: 9, ids: ['a'] },
    { start: 2, end: 6, ids: ['b'] },
    { start: 11, end: 13, ids: ['c'] },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(merged)), [
    { start: 2, end: 9, ids: ['b', 'a'] },
    { start: 11, end: 13, ids: ['c'] },
  ]);
});

test('小屏判定：粗指针或窄于等于 760px 走全屏编辑', () => {
  const { api } = makeApi();
  assert.equal(api.layoutOf({ coarse: true, width: 1280 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 390 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 760 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 1024 }), 'floating');
  assert.equal(api.layoutOf(), 'floating');
});

test('条文引用：站内链接只认 /d/<docId>/<slug>，序列化取规范路径', () => {
  const { api } = makeApi();
  assert.deepEqual(JSON.parse(JSON.stringify(api.citeOf('/d/civil-code/585'))), { docId: 'civil-code', slug: '585', path: '/d/civil-code/585' });
  assert.equal(api.citeOf('#/d/civil-code/585').docId, 'civil-code');
  assert.equal(api.citeOf('/law-study-platform/d/civil-code/120-1').slug, '120-1');
  assert.equal(api.citeOf('https://example.com/d/civil-code/585'), null, '外站链接不算条文引用');
  assert.equal(api.citeOf('javascript:alert(1)'), null);

  const html = api.mdToHtml('[《民法典》第五百八十五条](/d/civil-code/585)');
  assert.match(html, /class="cite"/);
  assert.match(html, /data-cite="\/d\/civil-code\/585"/);
  assert.doesNotMatch(html, /target="_blank"/, '站内引用不新开标签页');
  assert.match(html, /title="Ctrl \/ Cmd \+ 点击在新标签页打开"/);
  assert.equal(api.mdToHtml('[民法典](https://example.com)'), '<p><a href="https://example.com" target="_blank" rel="noopener">民法典</a></p>');

  const link = {
    nodeType: 1, tagName: 'A', childNodes: [{ nodeType: 3, nodeValue: '《民法典》第五百八十五条' }],
    getAttribute: (name) => (name === 'data-cite' ? '/d/civil-code/585' : '#/d/civil-code/585'),
  };
  const para = { nodeType: 1, tagName: 'P', childNodes: [link], querySelectorAll: () => [] };
  assert.equal(api.serialize({ childNodes: [para] }), '[《民法典》第五百八十五条](/d/civil-code/585)');
  assert.equal(
    api.serialize({ childNodes: [link] }),
    '[《民法典》第五百八十五条](/d/civil-code/585)',
    '引用直接落在编辑器根节点时也不能拍扁成纯文本',
  );

  const portable = makeApi({ portable: true }).api;
  const portableHtml = portable.mdToHtml('[《民法典》第五百八十五条](/d/civil-code/585)');
  assert.match(portableHtml, /href="#\/d\/civil-code\/585"/, '单文件版渲染成 hash 路由');
  assert.match(portableHtml, /data-cite="\/d\/civil-code\/585"/, '规范路径与部署形态无关');
});

test('标注存储：增删、按条文汇总、按标注数与最近修改排序', () => {
  const { api } = makeApi();
  const store = api.load();
  api.put(store, mark(1, '甲'));
  api.put(store, mark(1, '乙', { id: 'm1b' }));
  api.put(store, mark(2, '丙'));
  const rows = api.groupMarks(store);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.articleId === 'civil-code-1').count, 2);
  const byCount = api.sortMarks(rows, 'count');
  assert.equal(byCount[0].articleId, 'civil-code-1');
  const byRecent = api.sortMarks(rows, 'recent');
  assert.equal(byRecent[0].articleId, 'civil-code-2');
  assert.equal(api.remove(store, 'm1'), true);
  assert.equal(api.remove(store, 'm1'), false);
  assert.equal(Object.keys(api.load().marks).length, 2);
});

test('标注汇总：残缺记录被清理，同一条文的标题从其他标注补齐', () => {
  const { api, data } = makeApi();
  const store = api.load();
  api.put(store, mark(1, '甲', { law: '', number: '', category: '' }));
  api.put(store, mark(1, '乙', { id: 'm1b' }));
  api.put(store, { id: 'bad', docId: '', law: '', number: '', slug: '', quote: 'x', body: '' });
  assert.equal(api.pruneMarks(api.load()), 1);
  assert.equal(Object.keys(api.load().marks).length, 2);
  assert.equal(data.has(api.KEY), true);
  const rows = api.groupMarks(api.load());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].law, '民法典');
  assert.equal(rows[0].count, 2);
});

test('工具栏状态：光标所在格式决定按钮高亮，代码块里的 code 不算行内代码', () => {
  const { api } = makeApi();
  const none = (cmd) => false;
  const fakeNode = (tags) => ({ closest: (sel) => (tags.includes(sel) ? {} : null) });
  assert.deepEqual(JSON.parse(JSON.stringify(api.toolFlags(fakeNode(['strong']), (cmd) => cmd === 'bold'))), {
    bold: true, italic: false, ul: false, ol: false, h2: false, quote: false, pre: false, code: false, link: false,
  });
  const pre = api.toolFlags(fakeNode(['pre', 'code']), none);
  assert.equal(pre.pre, true);
  assert.equal(pre.code, false);
  const quote = api.toolFlags(fakeNode(['blockquote']), none);
  assert.equal(quote.quote, true);
  const heading = api.toolFlags(fakeNode(['h2']), none);
  assert.equal(heading.h2, true);
  const code = api.toolFlags(fakeNode(['code']), none);
  assert.equal(code.code, true);
});

test('标题、引用、代码块可以再次点击回到普通段落', () => {
  const { api } = makeApi();
  const node = (tags) => ({ closest: (sel) => (tags.includes(sel) ? {} : null) });
  assert.equal(api.toggleTarget(node(['h2']), 'h2'), 'p');
  assert.equal(api.toggleTarget(node([]), 'h2'), 'h2');
  assert.equal(api.toggleTarget(node(['blockquote']), 'blockquote'), 'p');
  assert.equal(api.toggleTarget(node(['pre']), 'pre'), 'p');
});
