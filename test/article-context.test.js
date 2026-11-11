import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'article-context.js'), 'utf8');

const FULL = {
  'data-article-id': 'civil-code-0585',
  'data-doc-id': 'civil-code',
  'data-law': '民法典',
  'data-number': '第五百八十五条',
  'data-slug': '585',
  'data-date': '2020-05-28',
  'data-category': '法律',
};

const EXPECTED = {
  articleId: 'civil-code-0585',
  docId: 'civil-code',
  law: '民法典',
  number: '第五百八十五条',
  slug: '585',
  date: '2020-05-28',
  category: '法律',
};

const plain = (value) => JSON.parse(JSON.stringify(value));

function load() {
  const window = {};
  vm.runInNewContext(SOURCE, { window, console });
  return window.LawArticleContext;
}

function fakeEl(attrs) {
  return {
    getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
  };
}

function fakeDoc(bySelector) {
  return {
    querySelector: (selector) => (Object.prototype.hasOwnProperty.call(bySelector, selector) ? bySelector[selector] : null),
  };
}

test('文章上下文：7 个属性完整时读出条文身份', () => {
  const ctx = load().read(fakeEl(FULL));
  assert.deepEqual(plain(ctx), EXPECTED);
});

test('文章上下文：缺任一属性都降级为空串且不报错', () => {
  const api = load();
  const blank = {
    articleId: '', docId: '', law: '', number: '', slug: '', date: '', category: '',
  };
  assert.deepEqual(plain(api.read(fakeEl({}))), blank);

  const keyByAttr = {
    'data-article-id': 'articleId',
    'data-doc-id': 'docId',
    'data-law': 'law',
    'data-number': 'number',
    'data-slug': 'slug',
    'data-date': 'date',
    'data-category': 'category',
  };
  for (const attr of Object.keys(keyByAttr)) {
    const attrs = { ...FULL };
    delete attrs[attr];
    const expected = { ...EXPECTED, [keyByAttr[attr]]: '' };
    assert.deepEqual(plain(api.read(fakeEl(attrs))), expected, `缺 ${attr} 时${keyByAttr[attr]}应为空串`);
  }

  const emptyValue = { ...FULL, 'data-slug': '' };
  assert.equal(api.read(fakeEl(emptyValue)).slug, '');
});

test('文章上下文：元素为 null 或 undefined 时返回空上下文且不报错', () => {
  const api = load();
  const blank = {
    articleId: '', docId: '', law: '', number: '', slug: '', date: '', category: '',
  };
  assert.deepEqual(plain(api.read(null)), blank);
  assert.deepEqual(plain(api.read(undefined)), blank);
  assert.deepEqual(plain(api.read({})), blank);
});

test('装配入口：没有选择器或没有命中锚点时不调用 start，返回 false', () => {
  const api = load();
  let calls = 0;
  const start = () => { calls += 1; };
  assert.equal(api.mount({ start }), false);
  assert.equal(api.mount({ selectors: [], start, doc: fakeDoc({}) }), false);
  assert.equal(api.mount({ selectors: ['#article-text', '[data-marks-page]'], start, doc: fakeDoc({}) }), false);
  assert.equal(calls, 0);
});

test('装配入口：任一锚点命中就调用一次 start 并返回 true', () => {
  const api = load();
  let calls = 0;
  const start = () => { calls += 1; };
  const selectors = ['#article-text', '[data-marks-page]'];
  assert.equal(api.mount({ selectors, start, doc: fakeDoc({ '#article-text': fakeEl(FULL) }) }), true);
  assert.equal(calls, 1);
  assert.equal(api.mount({ selectors, start, doc: fakeDoc({ '[data-marks-page]': fakeEl(FULL) }) }), true);
  assert.equal(calls, 2, '两个选择器只有一个命中时也只启动一次');
  assert.equal(api.mount({ selectors, start, doc: fakeDoc({ '#article-text': fakeEl(FULL), '[data-marks-page]': fakeEl(FULL) }) }), true);
  assert.equal(calls, 3, '多个锚点同时存在也只启动一次');
});

test('装配入口：未传 doc 时读取全局 document', () => {
  const window = { document: fakeDoc({ '#article-text': fakeEl(FULL) }) };
  vm.runInNewContext(SOURCE, { window, console });
  let calls = 0;
  const mounted = window.LawArticleContext.mount({ selectors: ['#article-text'], start: () => { calls += 1; } });
  assert.equal(mounted, true);
  assert.equal(calls, 1);
});

test('加载模块不触碰 document', () => {
  const window = {};
  Object.defineProperty(window, 'document', {
    get() { throw new Error('模块顶层不应读取 document'); },
  });
  vm.runInNewContext(SOURCE, { window, console });
  assert.equal(typeof window.LawArticleContext.mount, 'function');
});

const MARKS_SOURCE = readFileSync(path.join(ROOT, 'public', 'marks.js'), 'utf8');
const TAGS_SOURCE = readFileSync(path.join(ROOT, 'public', 'tags.js'), 'utf8');

function fakeTagBlock() {
  return {
    hidden: true,
    getAttribute: (name) => (Object.prototype.hasOwnProperty.call(FULL, name) ? FULL[name] : null),
    querySelector: () => null,
    classList: { toggle() {} },
  };
}

function makeBrowser(anchors, extraWindow = {}) {
  const documentEvents = [];
  const windowEvents = [];
  const document = {
    readyState: 'complete',
    documentElement: { style: { setProperty() {} }, classList: { toggle() {} } },
    getElementById: () => null,
    querySelector: (selector) => (Object.prototype.hasOwnProperty.call(anchors, selector) ? anchors[selector] : null),
    querySelectorAll: (selector) => (Object.prototype.hasOwnProperty.call(anchors, selector) ? [anchors[selector]] : []),
    addEventListener: (type, fn) => documentEvents.push({ type, fn }),
    removeEventListener() {},
  };
  const data = new Map();
  const window = {
    document,
    innerWidth: 1024,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
    },
    addEventListener: (type, fn) => windowEvents.push({ type, fn }),
    removeEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
    ...extraWindow,
  };
  const sandbox = { window, document, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  return { sandbox, documentEvents, windowEvents };
}

test('标注装配：既无条文块也无 /marks 列表的页面不建存储、不清理、不挂监听', () => {
  let storeCreations = 0;
  let adapterCreations = 0;
  let prunes = 0;
  const storeModule = {
    create() {
      storeCreations += 1;
      return {};
    },
    localAdapter() {
      adapterCreations += 1;
      return {};
    },
  };
  const { sandbox, documentEvents, windowEvents } = makeBrowser({}, { LawMarkStore: storeModule });
  vm.runInContext(MARKS_SOURCE, sandbox);

  assert.equal(storeCreations, 0, '没有锚点不应创建标注存储');
  assert.equal(adapterCreations, 0, '没有锚点不应注册 storage 监听');
  assert.equal(prunes, 0);
  assert.deepEqual(documentEvents.map((e) => e.type), [], '没有锚点不应挂选择/点击监听');
  assert.deepEqual(windowEvents.map((e) => e.type), ['dsh:rendered']);

  windowEvents[0].fn();
  windowEvents[0].fn();
  assert.equal(storeCreations, 0, '没有锚点时 dsh:rendered 也不应启动');
  assert.equal(prunes, 0);
});

test('标注装配：锚点存在时只建一次存储、只清理一次，dsh:rendered 不重复启动', () => {
  let storeCreations = 0;
  let prunes = 0;
  const page = {
    querySelector: (selector) => {
      if (selector === '[data-marks-list]') return { innerHTML: '' };
      if (selector === '[data-marks-empty]') return { hidden: false };
      if (selector === '[data-marks-head]') return { hidden: false };
      return null;
    },
  };
  const storeModule = {
    create() {
      storeCreations += 1;
      return {
        prune: () => {
          prunes += 1;
          return 0;
        },
        subscribe() {},
        all: () => [],
        byArticle: () => [],
        summary: () => [],
        put() {},
        remove() {},
      };
    },
    localAdapter: () => ({}),
  };
  const { sandbox, windowEvents } = makeBrowser({ '[data-marks-page]': page }, { LawMarkStore: storeModule });
  vm.runInContext(MARKS_SOURCE, sandbox);

  assert.equal(storeCreations, 1);
  assert.equal(prunes, 1);
  const rendered = windowEvents.filter((e) => e.type === 'dsh:rendered');
  assert.equal(rendered.length, 1);
  rendered[0].fn();
  rendered[0].fn();
  assert.equal(storeCreations, 1, 'dsh:rendered 不应重复创建存储');
  assert.equal(prunes, 1, 'dsh:rendered 不应重复清理');
});

test('标注装配：/marks 页子节点缺失时渲染不抛错', () => {
  let storeCreations = 0;
  const page = { querySelector: () => null };
  const storeModule = {
    create() {
      storeCreations += 1;
      return {
        prune: () => 0,
        subscribe() {},
        all: () => [],
        byArticle: () => [],
        summary: () => [],
        put() {},
        remove() {},
      };
    },
    localAdapter: () => ({}),
  };
  const { sandbox } = makeBrowser({ '[data-marks-page]': page }, { LawMarkStore: storeModule });

  assert.doesNotThrow(() => vm.runInContext(MARKS_SOURCE, sandbox), '子节点全缺失时不应解引用 null');
  assert.equal(storeCreations, 1);
});

test('标签装配：既无标签区块也无 /tags 页的页面不挂标签监听', () => {
  const { sandbox, documentEvents, windowEvents } = makeBrowser({});
  vm.runInContext(TAGS_SOURCE, sandbox);

  assert.deepEqual(documentEvents.map((e) => e.type), [], '没有锚点不应挂标签监听');
  assert.deepEqual(windowEvents.map((e) => e.type), ['dsh:rendered']);
  windowEvents[0].fn();
  assert.deepEqual(documentEvents.map((e) => e.type), []);
});

test('标签装配：锚点存在时挂上标签监听，dsh:rendered 重新渲染且不重复挂监听', () => {
  const { sandbox, documentEvents, windowEvents } = makeBrowser({ '#user-tags': fakeTagBlock() });
  vm.runInContext(TAGS_SOURCE, sandbox);

  assert.deepEqual(documentEvents.map((e) => e.type), ['click', 'keydown', 'focusout', 'change']);
  assert.deepEqual(windowEvents.map((e) => e.type).sort(), ['dsh:rendered', 'storage']);
  const rendered = windowEvents.filter((e) => e.type === 'dsh:rendered')[0];
  rendered.fn();
  rendered.fn();
  assert.deepEqual(documentEvents.map((e) => e.type), ['click', 'keydown', 'focusout', 'change'], '重新渲染不应重复挂监听');
});
