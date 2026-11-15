import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'article-link.js'), 'utf8');

function makeLinker() {
  const window = {};
  const sandbox = { window, console };
  vm.runInNewContext(SOURCE, sandbox);
  return window.LawArticleLink.create();
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('条文链接：站内链接始终产出 hash 路径', () => {
  const linker = makeLinker();
  assert.equal(linker.href('civil-code', '585'), '#/d/civil-code/585');
  assert.equal(linker.href('criminal-law', '120-1'), '#/d/criminal-law/120-1');
});

test('条文链接：docId 与 slug 只编码一次', () => {
  const linker = makeLinker();
  assert.equal(linker.href('civil code', '120/1'), '#/d/civil%20code/120%2F1');
  assert.equal(linker.href('civil-code', '585'), '#/d/civil-code/585', '安全字符不产生转义');
});

test('条文链接：规范路径不带 hash，且不重复编码', () => {
  const linker = makeLinker();
  assert.equal(linker.path('civil-code', '585'), '/d/civil-code/585');
  assert.equal(linker.path('civil-code', '120-1'), '/d/civil-code/120-1');
  assert.equal(linker.path('civil%20code', '585'), '/d/civil%20code/585');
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
