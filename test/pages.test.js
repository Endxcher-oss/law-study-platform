/**
 * 页面渲染测试：直接调用路由与页面函数，覆盖 14 个页面、常见筛选、目录结构与 404。
 * 站点在浏览器内渲染，这些断言保证页面函数产出的 HTML 完整且链接统一走 hash。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getDb } from '../core/db.js';
import { resolveRoute, renderRoute } from '../core/routes.js';

const db = getDb();

function render(pagePath) {
  const at = pagePath.indexOf('?');
  const pathname = at < 0 ? pagePath : pagePath.slice(0, at);
  const search = at < 0 ? '' : pagePath.slice(at + 1);
  const sp = new URLSearchParams(search);
  const query = {};
  for (const [key, value] of sp) query[key] = value;
  for (const key of ['scope', 'type']) {
    const values = sp.getAll(key);
    if (values.length) query[key] = values;
  }
  const out = renderRoute(db, resolveRoute(pathname, query), query);
  return typeof out === 'string' ? { status: 200, html: out } : out;
}

const linkFragments = (html) => [...html.matchAll(/(?:href|action)="(\/[^/][^"]*)"/g)].map((m) => m[1]);

test('14 个页面都能渲染，且站内链接不残留根路径', () => {
  const routes = [
    '/',
    '/classifications',
    '/classification/civil-commercial',
    '/d/civil-code',
    '/d/civil-code/585',
    '/search?q=' + encodeURIComponent('违约金'),
    '/notes',
    '/cases',
    '/case/guiding-1',
    '/gazettes',
    '/gazette/gazette-2026-05-7c4fa0f5',
    '/tags',
    '/marks',
    '/about',
  ];
  for (const route of routes) {
    const { status, html } = render(route);
    assert.equal(status, 200, route);
    assert.match(html, /法律学习平台/, `${route} 缺少站名`);
    assert.deepEqual(linkFragments(html), [], `${route} 仍有根路径链接`);
  }
});

test('页头：品牌与导航都是 hash 路由，导航里不出现检索入口', () => {
  const { html } = render('/');
  assert.match(html, /<a class="brand" href="#\/">/);
  const nav = html.match(/<nav class="site-nav">[\s\S]*?<\/nav>/)[0];
  assert.ok(!nav.includes('全文检索'));
  assert.ok(!nav.includes('href="/search"'));
  assert.ok(nav.includes('href="#/classifications"') && nav.includes('href="#/notes"'));
});

test('条文页：民法典第 585 条含注解、依据与关联案例', () => {
  const { status, html } = render('/d/civil-code/585');
  assert.equal(status, 200);
  assert.match(html, /违约金/);
  assert.match(html, /第五百八十五条/);
  assert.match(html, /疑难|注解/);
  assert.match(html, /依据|司法解释/);
  assert.match(html, /id="sec-cases"/);
});

test('法律总览页：分页、文档内筛选与无命中提示', () => {
  const first = render('/d/civil-code');
  assert.equal(first.status, 200);
  assert.match(first.html, /民法典/);
  assert.match(render('/d/civil-code?from=101').html, /条文（101/);
  const filtered = render('/d/civil-code?q=' + encodeURIComponent('违约金'));
  assert.match(filtered.html, /筛选/);
  assert.match(filtered.html, /第五百八十五条/);
  const none = render('/d/civil-code?q=' + encodeURIComponent('这个词不存在zzz'));
  assert.match(none.html, /没有包含/);
  assert.match(none.html, /改为全库检索/);
});

test('检索页：多选分类、排序、案例范围与直接定位', () => {
  const multi = render('/search?q=' + encodeURIComponent('违约金') + '&scope=civil-commercial&scope=social');
  assert.equal(multi.status, 200);
  assert.match(multi.html, /name="scope" value="civil-commercial"[^>]* checked/);
  assert.match(multi.html, /name="scope" value="social"[^>]* checked/);
  assert.match(multi.html, /class="multi-summary-text">分类：民法商法、社会法</);
  assert.match(multi.html, /<details class="multi-select" name="search-filter"/);

  const caseScope = render('/search?scope=case');
  assert.match(caseScope.html, /name="scope" value="case"[^>]* checked/);
  assert.match(caseScope.html, /href="#\/case\//);

  const direct = render('/search?q=' + encodeURIComponent('民法典 585条'));
  assert.match(direct.html, /直接定位/);

  const sorted = render('/search?q=' + encodeURIComponent('违约金') + '&sort=date_desc');
  assert.match(sorted.html, /value="date_desc" selected/);
});

test('排序下拉：检索页改选即重新检索，首页仍随按钮提交', () => {
  const search = render('/search?q=' + encodeURIComponent('违约金') + '&sort=date_desc');
  assert.match(search.html, /<select name="sort" data-autosubmit="sort">/, '检索页排序下拉应带自动检索标记');

  const home = render('/');
  assert.match(home.html, /<select name="sort">/, '首页排序下拉保持普通表单控件');
  assert.doesNotMatch(home.html, /data-autosubmit/, '首页不应自动检索');
});

test('目录树：章节层级、当前位置高亮与平铺回退', () => {
  const { html } = render('/d/civil-code?from=585');
  const tree = html.slice(html.indexOf('section-tree'), html.indexOf('</aside>'));
  assert.ok(tree.includes('toc-branch lvl-1'));
  assert.ok(tree.includes('toc-branch lvl-2'));
  assert.ok(tree.includes('<details open>'));
  assert.match(tree, /class="is-current"[^>]*><span class="toc-label">第八章 违约责任/);
  assert.match(tree, /class="is-on-path"[^>]*><span class="toc-label">第三编 合同/);

  const flat = render('/d/sfjs-laodong-1').html;
  const flatTree = flat.slice(flat.indexOf('section-tree'), flat.indexOf('</aside>'));
  assert.ok(flatTree.includes('class="toc-leaf"'));
  assert.ok(flatTree.includes('section-tree is-flat'));

  const mixed = render('/d/sfjs-078c53d6b9').html;
  const mixedTree = mixed.slice(mixed.indexOf('section-tree'), mixed.indexOf('</aside>'));
  assert.ok(mixedTree.includes('其他条文'));
});

test('目录跨页跳转：跨页条目带 from，落地页把目标条文放在窗口首位', () => {
  const first = render('/d/criminal-law');
  const cross = [...first.html.matchAll(/href="#\/d\/criminal-law\?from=(\d+)#(a[\w-]+)"/g)];
  assert.ok(cross.length > 5);
  const from = Number(cross[0][1]);
  const anchor = cross[0][2];
  assert.ok(from > 100);
  assert.match(first.html, /class="toc-page">第 2 页/);

  const landing = render(`/d/criminal-law?from=${from}`);
  assert.match(landing.html, new RegExp(`id="${anchor}"`));
  assert.match(landing.html, new RegExp(`data-idx="${from - 1}"`));
  assert.match(landing.html, /class="is-current"/);
});

test('条文分隔行：换章换节标标题，落在章节中间标“续”', () => {
  const cut = (html) => {
    const start = html.indexOf('<ul class="toc-article-list">') + '<ul class="toc-article-list">'.length;
    return html.slice(start, html.indexOf('</ul>', start));
  };
  const mid = cut(render('/d/civil-code?from=585').html);
  assert.match(mid, /is-part"><span class="toc-sep-text"><span class="toc-sep-kind">第三编<\/span>合同<\/span><span class="toc-sep-cont">续<\/span>/);
  assert.match(mid, /is-chapter"><span class="toc-sep-text"><span class="toc-sep-kind">第八章<\/span>违约责任<\/span><span class="toc-sep-cont">续<\/span><\/li><li class="toc-article" id="a585"/);
  assert.ok(!/<li class="toc-sep[^>]*data-idx/.test(mid));
});

test('裁判文书与指导性案例：列表、详情与检索范围', () => {
  const cases = render('/cases');
  assert.match(cases.html, /指导性案例/);
  assert.match(cases.html, /href="#\/case\//);

  const casePage = render('/case/guiding-1');
  assert.equal(casePage.status, 200);
  assert.match(casePage.html, /居间合同/);

  const gazettes = render('/gazettes');
  assert.match(gazettes.html, /裁判文书/);
  const gazette = render('/gazette/gazette-2026-05-7c4fa0f5');
  assert.equal(gazette.status, 200);
  assert.match(gazette.html, /回到列表/);

  const onlyGazette = render('/search?q=' + encodeURIComponent('合同') + '&gazette=1');
  assert.match(onlyGazette.html, /只搜索裁判文书/);
});

test('关系图谱与页脚：图数据内联，源码与语料链接可点', () => {
  const { html } = render('/d/civil-code/585');
  assert.match(html, /class="graph-data"/);
  assert.match(html, /"href":"#\/d\//);
  assert.match(html, /github\.com\/Endxcher-oss\/law-study-platform/);
  assert.match(html, /国家法律法规数据库/);
});

test('未知路径与不存在的条文返回 404', () => {
  assert.equal(render('/d/doc-that-does-not-exist').status, 404);
  assert.equal(render('/d/criminal-law/9999').status, 404);
  assert.equal(render('/missing/page').status, 404);
});

test('关于页：本地构建命令指向单文件导出', () => {
  const { html } = render('/about');
  assert.match(html, /npm run export:portable/);
  assert.doesNotMatch(html, /npm start/);
});
