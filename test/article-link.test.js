import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'article-link.js'), 'utf8');

function makeLinker(options = {}) {
  const window = { __DSH_PORTABLE: !!options.portable };
  const sandbox = { window, console };
  vm.runInNewContext(SOURCE, sandbox);
  return window.LawArticleLink.create({ portable: !!window.__DSH_PORTABLE });
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('条文链接：服务端站点与单文件导出分别产出绝对路径与 hash 路径', () => {
  const served = makeLinker();
  const portable = makeLinker({ portable: true });
  assert.equal(served.href('civil-code', '585'), '/d/civil-code/585');
  assert.equal(served.href('civil-code', '120-1'), '/d/civil-code/120-1');
  assert.equal(portable.href('civil-code', '585'), '#/d/civil-code/585');
  assert.equal(portable.href('criminal-law', '120-1'), '#/d/criminal-law/120-1');
});

test('条文链接：docId 与 slug 只编码一次', () => {
  const served = makeLinker();
  assert.equal(served.href('civil code', '120/1'), '/d/civil%20code/120%2F1');
  assert.equal(makeLinker({ portable: true }).href('civil code', '120/1'), '#/d/civil%20code/120%2F1');
  assert.equal(served.href('civil-code', '585'), '/d/civil-code/585', '安全字符不产生转义');
});

test('条文链接：规范路径与发布形态无关，且不重复编码', () => {
  const served = makeLinker();
  const portable = makeLinker({ portable: true });
  assert.equal(served.path('civil-code', '585'), '/d/civil-code/585');
  assert.equal(served.path('civil-code', '120-1'), '/d/civil-code/120-1');
  assert.equal(portable.path('civil-code', '120-1'), '/d/civil-code/120-1');
  assert.equal(served.path('civil%20code', '585'), '/d/civil%20code/585');
});

test('条文链接：已有站内根路径按发布形态加 hash 前缀', () => {
  const served = makeLinker();
  const portable = makeLinker({ portable: true });
  assert.equal(served.fromPath('/d/civil-code/585'), '/d/civil-code/585');
  assert.equal(served.fromPath('/case/12'), '/case/12');
  assert.equal(served.fromPath('/gazette/34'), '/gazette/34');
  assert.equal(served.fromPath('/classification/law'), '/classification/law');
  assert.equal(portable.fromPath('/d/civil-code/585'), '#/d/civil-code/585');
  assert.equal(portable.fromPath('/case/12'), '#/case/12');
  assert.equal(portable.fromPath('/gazette/34'), '#/gazette/34');
  assert.equal(portable.fromPath('/classification/law'), '#/classification/law');
  assert.equal(portable.fromPath('#/d/civil-code/585'), '#/d/civil-code/585', '已带 hash 时不重复加前缀');
});

test('条文链接：fromPath 不重复编码已有路径', () => {
  assert.equal(makeLinker().fromPath('/d/civil%20code/585'), '/d/civil%20code/585');
  assert.equal(makeLinker({ portable: true }).fromPath('/d/civil%20code/585'), '#/d/civil%20code/585');
});

test('条文引用识别：站内 /d/ 路径与 hash 路径都返回规范 docId、slug 与路径', () => {
  const linker = makeLinker();
  assert.deepEqual(plain(linker.citeOf('/d/civil-code/585')), {
    docId: 'civil-code',
    slug: '585',
    path: '/d/civil-code/585',
  });
  assert.deepEqual(plain(linker.citeOf('#/d/civil-code/585')), {
    docId: 'civil-code',
    slug: '585',
    path: '/d/civil-code/585',
  });
  assert.deepEqual(plain(linker.citeOf('/law-study-platform/d/civil-code/120-1')), {
    docId: 'civil-code',
    slug: '120-1',
    path: '/d/civil-code/120-1',
  });
  assert.deepEqual(plain(linker.citeOf('#/law-study-platform/d/civil-code/120-1')), {
    docId: 'civil-code',
    slug: '120-1',
    path: '/d/civil-code/120-1',
  });
  assert.deepEqual(plain(makeLinker({ portable: true }).citeOf('#/d/criminal-law/120-1')), {
    docId: 'criminal-law',
    slug: '120-1',
    path: '/d/criminal-law/120-1',
  });
});

test('条文引用识别：外站、javascript、案例、非数字 slug 与查询串都不算引用', () => {
  const linker = makeLinker();
  const rejected = [
    'https://example.com/d/civil-code/585',
    'http://example.com/d/civil-code/585',
    '//example.com/d/civil-code/585',
    'javascript:alert(1)',
    '/case/585',
    '/d/civil-code',
    '/d/civil-code/abc',
    '/d/civil-code/585?from=x',
    '/d/civil-code/585#frag',
    '/d/civil-code/585/',
    '',
    null,
  ];
  rejected.forEach((url) => assert.equal(linker.citeOf(url), null, `${url} 不应识别为条文引用`));
});
