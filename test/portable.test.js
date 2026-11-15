/**
 * 单文件离线站点测试：hash 路由到页面函数的映射、导出产物的自包含性，以及打包后站点的实际跳转行为。
 * 产物用法与边界见 docs/portable-file.md。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

import { getDb } from '../core/db.js';
import { parseHash, queryOf, formHash, renderPage, routeHash, stripScripts } from '../public/portable-app.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function exportSample() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'law-portable-'));
  try {
    const out = path.join(dir, 'index.html');
    execFileSync(process.execPath, ['scripts/export-portable.js'], {
      cwd: ROOT,
      env: { ...process.env, PORTABLE_OUT: out, PORTABLE_DOCS: 'civil-code', PORTABLE_SKIP_CASES: '1' },
      stdio: 'pipe',
    });
    return fs.readFileSync(out, 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('hash 路由覆盖首页、条文、检索与 404', () => {
  const db = getDb();

  assert.equal(parseHash('#/d/civil-code/585').pathname, '/d/civil-code/585');
  assert.equal(parseHash('#/d/civil-code/585#toc').fragment, 'toc');
  assert.equal(parseHash('#/search?q=x').search, '?q=x');
  assert.deepEqual(queryOf('?scope=civil&scope=social&q=x'), { scope: ['civil', 'social'], q: 'x' });

  assert.equal(routeHash(''), '#/', '没有 hash 的初始地址就是首页');
  assert.equal(routeHash('#'), '#/');
  assert.equal(routeHash('#/d/civil-code/585'), '#/d/civil-code/585');
  assert.equal(routeHash('#sec-1'), '', '页内锚点不是路由');

  assert.match(renderPage(db, '#/').html, /法律学习平台/);
  assert.match(renderPage(db, '#/d/civil-code/585').html, /第五百八十五条/);
  assert.doesNotMatch(renderPage(db, '#/d/civil-code/585').html, /href="\/(?!\/)/, '站内链接不应残留根路径');
  assert.match(renderPage(db, '#/d/civil-code').html, /民法典/);
  assert.match(renderPage(db, '#/d/civil-code?a=585').html, /第五百八十五条/);
  assert.match(renderPage(db, '#/search?q=' + encodeURIComponent('违约金')).html, /违约金/);
  assert.equal(renderPage(db, '#/missing').status, 404);
});

test('检索表单值拼成 hash：跳过空值、保留重复 scope 与 doc', () => {
  assert.equal(formHash('#/search', []), '#/search');
  assert.equal(formHash(null, [['q', '']]), '#/search');
  assert.equal(
    formHash('#/search', [
      ['q', '违约金 调整'],
      ['scope', 'civil-commercial'],
      ['scope', 'social'],
      ['sort', 'date_desc'],
      ['annotated', ''],
      ['gazette', '1'],
      ['doc', 'civil-code'],
    ]),
    '#/search?q=%E8%BF%9D%E7%BA%A6%E9%87%91+%E8%B0%83%E6%95%B4&scope=civil-commercial&scope=social&sort=date_desc&gazette=1&doc=civil-code',
  );
  assert.equal(formHash('search', [['q', 'a b']]), '#search?q=a+b', '非 hash 开头的 action 补上 #');
});

test('剥离可执行脚本时保留内联的图数据 JSON', () => {
  const db = getDb();
  const html = renderPage(db, '#/d/civil-code/585').html;
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)[1];
  const stripped = stripScripts(body);
  assert.match(stripped, /class="graph-data"/, '关系图谱的数据脚本不能一起被删掉');
  assert.doesNotMatch(stripped, /<script src=/, '外链脚本仍应剥离');
});

test('单文件导出内联全部资源并带上可解压的数据', () => {
  const html = exportSample();
  const head = html.slice(0, html.indexOf('<body'));
  assert.match(html, /<style>/);
  assert.match(html, /id="db-data" type="application\/gzip-base64"/);
  assert.doesNotMatch(html, /id="semantic-model"/, '样本导出不应包含语义资源');
  assert.doesNotMatch(head, /<link[^>]+stylesheet/);
  assert.doesNotMatch(head, /<script src=/);
  assert.match(html, /__req\("public\/portable-app"\)\.boot\(\)/);
  assert.match(html, /class="portable-boot" role="status" aria-live="polite">正在准备离线站点……</, '装载页应给出纯文字提示');
  assert.doesNotMatch(html, /@keyframes boot-type|class="boot-type"|class="boot-caret"/, '装载页不应再带动画');
  assert.match(html, /dsh:rendered/, '渲染完成后应通知前端重新挂接目录等行为');
  assert.match(html, /hero-stats \.stat-value/, '内联脚本应包含首页计数动画');

  const encoded = html.match(/id="db-data"[^>]*>([\s\S]*?)<\/script>/)[1].trim();
  const sources = JSON.parse(zlib.gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8'));
  assert.deepEqual(sources.docs.map((doc) => doc.id), ['civil-code']);
  assert.equal(sources['cases/guiding.json'], null);
  assert.ok(sources['catalog.json'].length > 0);
});

test('打包后的站点在 hash 改变时重新渲染', async () => {
  const html = exportSample();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  const bundle = scripts[scripts.length - 1];
  const encoded = html.match(/id="db-data"[^>]*>([\s\S]*?)<\/script>/)[1].trim();

  let body = '';
  const docListeners = {};
  const winListeners = {};
  const location = { hash: '' };
  const document = {
    title: '',
    location,
    getElementById(id) {
      return id === 'db-data' ? { textContent: encoded } : null;
    },
    addEventListener(type, fn) {
      (docListeners[type] ||= []).push(fn);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    body: {
      get innerHTML() {
        return body;
      },
      set innerHTML(value) {
        body = value;
      },
    },
  };
  const window = {
    scrollTo() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener(type, fn) {
      (winListeners[type] ||= []).push(fn);
    },
    dispatchEvent() {},
  };
  class DOMParserFake {
    parseFromString(source) {
      const title = /<title>([\s\S]*?)<\/title>/.exec(source);
      const match = /<body[^>]*>([\s\S]*)<\/body>/.exec(source);
      return { title: title ? title[1] : '', body: { innerHTML: match ? match[1] : '' } };
    }
  }

  const run = new Function(
    'document', 'DOMParser', 'atob', 'Blob', 'DecompressionStream', 'Response', 'window', 'location',
    bundle,
  );
  run(document, DOMParserFake, atob, Blob, DecompressionStream, Response, window, location);
  await new Promise((resolve) => setTimeout(resolve, 800));

  assert.match(body, /法律学习平台/, '首屏没有渲染');
  assert.match(body, /class="hero"/, '双击打开时地址栏没有 hash，首屏应是首页');
  assert.equal((docListeners.hashchange || []).length, 0, 'hashchange 应监听在 window 上');
  assert.ok((winListeners.hashchange || []).length > 0, '没有监听 window 的 hashchange');
  assert.ok((docListeners.change || []).length > 0, '排序下拉的即时检索应挂在文档级 change 委托上');

  const hashchange = () => {
    for (const listener of winListeners.hashchange) listener();
  };

  location.hash = '#/d/civil-code/585';
  hashchange();
  assert.match(body, /第五百八十五条/);

  location.hash = '';
  hashchange();
  assert.match(body, /class="hero"/, '回退到没有 hash 的初始条目应重绘首页');

  location.hash = '#/search?q=' + encodeURIComponent('违约金');
  hashchange();
  assert.match(body, /违约金/);

  location.hash = '#sec-3';
  hashchange();
  assert.match(body, /违约金/, '页内锚点不应重新渲染页面');
  assert.doesNotMatch(body, /class="hero"/);

  assert.equal(typeof window.__DSH_CITE, 'function', '单文件版要把条文检索接给标注的引用按钮');
  const cites = window.__DSH_CITE('违约金').articles.filter((a) => a.kind === 'article');
  assert.ok(cites.length > 0, '引用检索没有返回条文');
  assert.ok(cites[0].slug, '引用需要用 slug 拼 /d/<docId>/<slug>');
});
