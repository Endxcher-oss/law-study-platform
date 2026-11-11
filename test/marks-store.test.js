import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'marks-store.js'), 'utf8');

const plain = (value) => JSON.parse(JSON.stringify(value));
const envelope = (marks) => ({ version: 1, marks });
const rawEnvelope = (marks) => JSON.stringify(envelope(marks));

function loadApi() {
  const window = {};
  const sandbox = { window, console, JSON, Date, Math };
  vm.runInNewContext(SOURCE, sandbox);
  return window.LawMarkStore;
}

function memoryAdapter(initial = null) {
  let raw = initial;
  let external = null;
  return {
    read: () => raw,
    write: (value) => {
      raw = String(value);
    },
    onExternalChange: (fn) => {
      external = fn;
    },
    peek: () => raw,
    triggerExternal: (next) => {
      raw = next;
      external();
    },
  };
}

const mark = (n, body, extra = {}) => ({
  id: `m${n}`,
  articleId: `civil-code-${n}`,
  docId: 'civil-code',
  law: '民法典',
  number: `第五百${n}条`,
  slug: String(n),
  category: '法律',
  quote: '违约金',
  prefix: '',
  suffix: '',
  start: 0,
  end: 3,
  body,
  updatedAt: n,
  ...extra,
});

test('标注存储：新增、编辑、删除都写入同一份信封，读取得到最新记录', () => {
  const api = loadApi();
  const adapter = memoryAdapter();
  const store = api.create(adapter);

  assert.equal(api.KEY, 'law-study-platform.marks.v1');
  assert.deepEqual(plain(store.all()), []);

  const first = mark(1, '甲');
  store.put(first);
  store.put(mark(1, '乙', { id: 'm1b' }));
  assert.deepEqual(plain(store.byArticle('civil-code-1')), [first, mark(1, '乙', { id: 'm1b' })]);
  assert.deepEqual(JSON.parse(adapter.peek()), envelope({ m1: first, m1b: mark(1, '乙', { id: 'm1b' }) }));

  store.put(mark(1, '丙'));
  const edited = store.byArticle('civil-code-1').find((item) => item.id === 'm1');
  assert.equal(store.byArticle('civil-code-1').length, 2);
  assert.equal(edited.body, '丙');
  assert.equal(store.remove('m1b'), true);
  assert.equal(store.remove('m1b'), false);
  assert.equal(store.all().length, 1);
  assert.deepEqual(JSON.parse(adapter.peek()), envelope({ m1: mark(1, '丙') }));
});

test('标注汇总：按条文分组计数，同一条文缺失的标题从其他标注补齐，支持两种排序', () => {
  const api = loadApi();
  const store = api.create(memoryAdapter());

  store.put(mark(1, '甲', { law: '', number: '', category: '' }));
  store.put(mark(1, '乙', { id: 'm1b' }));
  store.put(mark(2, '丙'));

  const rows = plain(store.summary());
  assert.equal(rows.length, 2);
  const first = rows.find((row) => row.articleId === 'civil-code-1');
  assert.equal(first.count, 2);
  assert.equal(first.law, '民法典');
  assert.equal(first.number, '第五百1条');
  assert.equal(first.category, '法律');
  assert.equal(first.updatedAt, 1);

  const byCount = plain(api.sortSummary(rows, 'count'));
  assert.equal(byCount[0].articleId, 'civil-code-1');
  const byRecent = plain(api.sortSummary(rows, 'recent'));
  assert.equal(byRecent[0].articleId, 'civil-code-2');
  assert.deepEqual(plain(api.sortSummary(rows, 'count')), byCount);
  assert.equal(rows[0].articleId, 'civil-code-1', '排序不就地修改汇总结果');
});

test('变更通知：写入、编辑、删除都报告受影响的条文 id，取消订阅后不再通知', () => {
  const api = loadApi();
  const store = api.create(memoryAdapter());
  const seen = [];
  const unsubscribe = store.subscribe((articleIds) => seen.push(articleIds.slice()));

  store.put(mark(1, '甲'));
  store.put(mark(1, '乙'));
  store.remove('m1');
  store.remove('missing');

  assert.deepEqual(plain(seen), [['civil-code-1'], ['civil-code-1'], ['civil-code-1']]);

  unsubscribe();
  store.put(mark(2, '丙'));
  assert.equal(seen.length, 3);
});

test('残缺记录清理：缺 docId 或 slug 的记录被删除，有效记录原样保留', () => {
  const api = loadApi();
  const good = mark(1, '甲');
  const adapter = memoryAdapter(rawEnvelope({
    m1: good,
    'no-doc': { ...mark(2, '乙'), id: 'no-doc', docId: '' },
    'no-slug': { ...mark(3, '丙'), id: 'no-slug', slug: '' },
  }));
  const store = api.create(adapter);

  assert.equal(store.prune(), 2);
  assert.deepEqual(plain(store.all()), [good]);
  assert.deepEqual(JSON.parse(adapter.peek()), envelope({ m1: good }));
  assert.equal(store.prune(), 0);
});

test('跨标签页：外部存储变更后重新读取，并只通知受影响的条文', () => {
  const api = loadApi();
  const adapter = memoryAdapter(rawEnvelope({}));
  const store = api.create(adapter);
  const seen = [];
  store.subscribe((articleIds) => seen.push(articleIds.slice()));

  const added = mark(2, '外部');
  adapter.triggerExternal(rawEnvelope({ m2: added }));
  assert.deepEqual(plain(store.all()), [added]);
  assert.equal(store.byArticle('civil-code-2').length, 1);
  assert.deepEqual(plain(seen), [['civil-code-2']]);

  adapter.triggerExternal(rawEnvelope({ m2: added }));
  assert.equal(seen.length, 1, '外部内容没变时不通知');

  const edited = { ...added, body: '改过', updatedAt: 9 };
  adapter.triggerExternal(rawEnvelope({ m2: edited }));
  assert.equal(store.byArticle('civil-code-2')[0].body, '改过');
  assert.deepEqual(plain(seen[1]), ['civil-code-2']);

  adapter.triggerExternal(rawEnvelope({}));
  assert.deepEqual(plain(store.all()), []);
  assert.deepEqual(plain(seen[2]), ['civil-code-2']);
});

test('旧数据兼容：改动前写入的记录原样读出，改写后仍是同一信封与字段', () => {
  const api = loadApi();
  const stored = {
    id: 'm1',
    articleId: 'civil-code-585',
    docId: 'civil-code',
    law: '民法典',
    number: '第五百八十五条',
    slug: '585',
    date: '2020-05-28',
    category: '法律',
    quote: '违约金',
    prefix: '约定',
    suffix: '过高',
    start: 10,
    end: 13,
    segments: [{ start: 10, end: 13, quote: '违约金', prefix: '约定' }],
    body: '约定违约金过高时，可以请求适当减少。',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
  };
  const adapter = memoryAdapter(JSON.stringify(envelope({ m1: stored })));
  const store = api.create(adapter);

  assert.deepEqual(plain(store.all()), [stored]);
  assert.deepEqual(plain(store.summary()), [{
    articleId: 'civil-code-585', docId: 'civil-code', law: '民法典',
    number: '第五百八十五条', slug: '585', category: '法律', count: 1, updatedAt: 1700000001000,
  }]);

  const edited = { ...stored, body: '新内容', updatedAt: 1700000002000 };
  store.put(edited);
  assert.deepEqual(JSON.parse(adapter.peek()), envelope({ m1: edited }));

  const reopened = api.create(adapter);
  assert.deepEqual(plain(reopened.all()), [edited]);
});

test('生产 adapter：读写 localStorage，storage 事件只转发本存储键的变化', () => {
  const api = loadApi();
  const data = new Map();
  const storageListeners = [];
  const window = {
    localStorage: {
      getItem: (key) => (data.has(key) ? data.get(key) : null),
      setItem: (key, value) => data.set(key, String(value)),
    },
    addEventListener: (type, fn) => {
      if (type === 'storage') storageListeners.push(fn);
    },
  };

  const adapter = api.localAdapter(window);
  assert.equal(adapter.read(), null);
  adapter.write(rawEnvelope({ m1: mark(1, '甲') }));
  assert.equal(adapter.read(), data.get(api.KEY));

  let changes = 0;
  adapter.onExternalChange(() => {
    changes += 1;
  });
  storageListeners[0]({ key: 'law-study-platform.tags.v1' });
  assert.equal(changes, 0);
  storageListeners[0]({ key: api.KEY });
  assert.equal(changes, 1);
  storageListeners[0]({});
  assert.equal(changes, 2, '清空 localStorage 也是本存储的变化');
});
