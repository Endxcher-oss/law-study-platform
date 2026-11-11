import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'citation-picker.js'), 'utf8');

const plain = (value) => JSON.parse(JSON.stringify(value));

function load() {
  const window = {};
  vm.runInNewContext(SOURCE, { window, console });
  return window.LawCitationPicker;
}

function article(slug, extra = {}) {
  return {
    kind: 'article',
    slug,
    docId: 'civil-code',
    docShortTitle: '民法典',
    displayNumber: '第五百八十五条',
    ...extra,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flush() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function makePicker(search, onChange) {
  return load().create({ search, onChange });
}

test('打开时清空查询、候选与当前项，并通知一次', () => {
  const notifications = [];
  const picker = makePicker(() => null, (state) => notifications.push(plain(state)));

  assert.deepEqual(plain(picker.state()), { open: false, query: '', items: [], index: -1 });
  picker.open();

  assert.equal(picker.isOpen(), true);
  assert.deepEqual(plain(picker.state()), { open: true, query: '', items: [], index: -1 });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].open, true);
});

test('关闭时清空查询、候选与当前项，并通知一次', () => {
  const notifications = [];
  const picker = makePicker(() => null, (state) => notifications.push(plain(state)));

  picker.open();
  picker.close();

  assert.equal(picker.isOpen(), false);
  assert.deepEqual(plain(picker.state()), { open: false, query: '', items: [], index: -1 });
  assert.equal(notifications.length, 2);
  assert.equal(notifications[1].open, false);
});

test('查询同步返回时只保留有条文的候选，并选中第一项', () => {
  const data = {
    articles: [
      article('585', { docShortTitle: '民法典' }),
      { kind: 'case', slug: 'case-1' },
      { kind: 'article', slug: '' },
      { kind: 'article' },
      article('584', { docId: 'civil-code', displayNumber: '第五百八十四条' }),
    ],
  };
  const picker = makePicker(() => data);
  picker.open();
  picker.query('违约金');

  const state = picker.state();
  assert.equal(state.query, '违约金');
  assert.deepEqual(plain(state.items.map((item) => item.slug)), ['585', '584']);
  assert.equal(state.index, 0);
  assert.equal(picker.current().slug, '585');
});

test('空查询立即清空候选与当前项，不调用 search，仍通知', () => {
  let calls = 0;
  const picker = makePicker(() => {
    calls += 1;
    return { articles: [article('585')] };
  });
  picker.open();
  picker.query('违约金');
  assert.equal(picker.items().length, 1);

  picker.query('');
  assert.equal(calls, 1, '空查询不应调用 search');
  assert.deepEqual(plain(picker.state()), { open: true, query: '', items: [], index: -1 });

  picker.query('   ');
  assert.equal(calls, 1, '纯空白查询不应调用 search');
  assert.deepEqual(plain(picker.state()), { open: true, query: '', items: [], index: -1 });
});

test('搜索结果为空或不是文章列表时得到空候选并回到 -1', () => {
  const picker = makePicker(() => null);
  picker.open();
  picker.query('查无此条');
  assert.deepEqual(plain(picker.items()), []);
  assert.equal(picker.index(), -1);
  assert.equal(picker.current(), null);
});

test('先发的慢查询后到，不覆盖后发查询的结果', async () => {
  const slow = deferred();
  const fast = deferred();
  const picker = makePicker((q) => (q === '违约金' ? slow.promise : fast.promise));
  picker.open();
  picker.query('违约金');
  picker.query('违');

  fast.resolve({ articles: [article('585')] });
  await flush();
  assert.deepEqual(plain(picker.items().map((item) => item.slug)), ['585']);
  assert.equal(picker.state().query, '违');

  slow.resolve({ articles: [article('584')] });
  await flush();
  assert.deepEqual(plain(picker.items().map((item) => item.slug)), ['585'], '后发查询的结果必须保留');
  assert.equal(picker.index(), 0);
});

test('连续查询只采用最后一次查询的响应，过期响应不再通知', async () => {
  const first = deferred();
  const second = deferred();
  const notifications = [];
  const picker = makePicker(
    (q) => (q === 'a' ? first.promise : second.promise),
    (state) => notifications.push(plain(state)),
  );
  picker.open();
  picker.query('a');
  picker.query('ab');
  const before = notifications.length;

  first.resolve({ articles: [article('1')] });
  await flush();
  assert.equal(notifications.length, before, '过期响应不应触发通知');
  assert.deepEqual(plain(picker.items()), []);

  second.resolve({ articles: [article('2')] });
  await flush();
  assert.deepEqual(plain(picker.items().map((item) => item.slug)), ['2']);
});

test('关闭后到达的响应被丢弃，选择器保持关闭且候选为空', async () => {
  const pending = deferred();
  const notifications = [];
  const picker = makePicker(() => pending.promise, (state) => notifications.push(plain(state)));
  picker.open();
  picker.query('违约金');
  picker.close();
  const afterClose = notifications.length;

  pending.resolve({ articles: [article('585')] });
  await flush();

  assert.equal(picker.isOpen(), false);
  assert.deepEqual(plain(picker.state()), { open: false, query: '', items: [], index: -1 });
  assert.equal(notifications.length, afterClose, '关闭后的迟到响应不应再通知');
});

test('空查询让在途响应失效，迟到结果不会复活候选', async () => {
  const pending = deferred();
  const picker = makePicker(() => pending.promise);
  picker.open();
  picker.query('违约金');
  picker.query('');

  pending.resolve({ articles: [article('585')] });
  await flush();

  assert.deepEqual(plain(picker.items()), []);
  assert.equal(picker.index(), -1);
  assert.equal(picker.state().query, '');
});

test('查询失败或抛错时清空候选并回到 -1', async () => {
  const ok = deferred();
  const bad = deferred();
  const picker = makePicker((q) => {
    if (q === 'throw') throw new Error('boom');
    return q === 'ok' ? ok.promise : bad.promise;
  });
  picker.open();
  picker.query('ok');
  ok.resolve({ articles: [article('585')] });
  await flush();
  assert.equal(picker.items().length, 1);

  picker.query('bad');
  bad.reject(new Error('network'));
  await flush();
  assert.deepEqual(plain(picker.items()), []);
  assert.equal(picker.index(), -1);

  picker.query('throw');
  assert.deepEqual(plain(picker.items()), []);
  assert.equal(picker.index(), -1);
  assert.equal(picker.isOpen(), true);
});

test('设置当前项按候选数循环，current 跟随', () => {
  const picker = makePicker(() => ({ articles: [article('1'), article('2'), article('3')] }));
  picker.open();
  picker.query('条');
  assert.equal(picker.index(), 0);
  assert.equal(picker.current().slug, '1');

  picker.setIndex(1);
  assert.equal(picker.index(), 1);
  assert.equal(picker.current().slug, '2');

  picker.setIndex(-1);
  assert.equal(picker.index(), 2);
  assert.equal(picker.current().slug, '3');

  picker.setIndex(3);
  assert.equal(picker.index(), 0);
  assert.equal(picker.current().slug, '1');

  picker.setIndex(-4);
  assert.equal(picker.index(), 2);
  assert.equal(picker.current().slug, '3');
});

test('候选为空时设置当前项是空操作，current 为 null', () => {
  const notifications = [];
  const picker = makePicker(() => null, (state) => notifications.push(plain(state)));
  picker.open();
  picker.query('查无此条');
  const before = notifications.length;

  picker.setIndex(2);
  assert.equal(picker.index(), -1);
  assert.equal(picker.current(), null);
  assert.equal(notifications.length, before, '空候选时不应通知');
});

test('再次打开会清空上一次的查询、候选与当前项', () => {
  const picker = makePicker(() => ({ articles: [article('1'), article('2')] }));
  picker.open();
  picker.query('条');
  picker.setIndex(1);
  assert.equal(picker.current().slug, '2');

  picker.close();
  picker.open();
  assert.deepEqual(plain(picker.state()), { open: true, query: '', items: [], index: -1 });
  assert.equal(picker.current(), null);
});

test('每次状态变化都通知当前快照', () => {
  const notifications = [];
  const picker = makePicker(
    () => ({ articles: [article('1'), article('2')] }),
    (state) => notifications.push(plain(state)),
  );
  picker.open();
  picker.query('条');
  picker.setIndex(1);
  picker.close();

  assert.deepEqual(
    notifications.map((state) => ({ open: state.open, query: state.query, count: state.items.length, index: state.index })),
    [
      { open: true, query: '', count: 0, index: -1 },
      { open: true, query: '条', count: 2, index: 0 },
      { open: true, query: '条', count: 2, index: 1 },
      { open: false, query: '', count: 0, index: -1 },
    ],
  );
});
