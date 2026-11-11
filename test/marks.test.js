import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'marks.js'), 'utf8');
const LINK_SOURCE = readFileSync(path.join(ROOT, 'public', 'article-link.js'), 'utf8');
const FORMAT_SOURCE = readFileSync(path.join(ROOT, 'public', 'note-format.js'), 'utf8');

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
  const context = vm.createContext(sandbox);
  vm.runInContext(LINK_SOURCE, context);
  vm.runInContext(FORMAT_SOURCE, context);
  vm.runInContext(SOURCE, context);
  return { api: window.LawMarks, data };
}

test('小屏判定：粗指针或窄于等于 760px 走全屏编辑', () => {
  const { api } = makeApi();
  assert.equal(api.layoutOf({ coarse: true, width: 1280 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 390 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 760 }), 'fullscreen');
  assert.equal(api.layoutOf({ coarse: false, width: 1024 }), 'floating');
  assert.equal(api.layoutOf(), 'floating');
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
