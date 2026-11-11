import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = readFileSync(path.join(ROOT, 'public', 'highlight-plan.js'), 'utf8');

const CIVIL_CODE_585 = [
  '当事人可以约定一方违约时应当根据违约情况向对方支付一定数额的违约金，也可以约定因违约产生的损失赔偿额的计算方法。',
  '约定的违约金低于造成的损失的，人民法院或者仲裁机构可以根据当事人的请求予以增加；约定的违约金过分高于造成的损失的，人民法院或者仲裁机构可以根据当事人的请求予以适当减少。',
  '当事人就迟延履行约定违约金的，违约方支付违约金后，还应当履行债务。',
];

const BOUNDARY_QUOTE = CIVIL_CODE_585[0].slice(48) + CIVIL_CODE_585[1].slice(0, 9);

function makePlan() {
  const window = {};
  vm.runInNewContext(SOURCE, { window, console });
  return window.LawHighlightPlan;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('落点计划：单段标注按文章级偏移换算成段落内区间', () => {
  const plan = makePlan();
  const result = plain(
    plan.plan(CIVIL_CODE_585, [
      { id: 'm1', quote: '违约金', start: 30 },
      { id: 'm2', quote: '债务', start: 170, segments: [] },
    ]),
  );
  assert.deepEqual(result, {
    byParagraph: [
      [{ start: 30, end: 33, ids: ['m1'] }],
      [],
      [{ start: 30, end: 32, ids: ['m2'] }],
    ],
    unresolved: [],
  });
});

test('落点计划：跨段选区拆成上一段尾部和下一段头部', () => {
  const plan = makePlan();
  const result = plain(plan.plan(CIVIL_CODE_585, [{ id: 'm1', quote: BOUNDARY_QUOTE, start: 48 }]));
  assert.deepEqual(result, {
    byParagraph: [
      [{ start: 48, end: 56, ids: ['m1'] }],
      [{ start: 0, end: 9, ids: ['m1'] }],
      [],
    ],
    unresolved: [],
  });
});

test('落点计划：多段标注的每个片段都落位，找不到的片段不影响整条标注', () => {
  const plan = makePlan();
  const mark = {
    id: 'm1',
    quote: '迟延履行',
    start: 144,
    segments: [
      { start: 144, quote: '迟延履行', prefix: '当事人就' },
      { start: 93, quote: '增加', prefix: '请求予以' },
      { quote: '没有这一句' },
    ],
  };
  const result = plain(plan.plan(CIVIL_CODE_585, [mark]));
  assert.deepEqual(result, {
    byParagraph: [
      [],
      [{ start: 37, end: 39, ids: ['m1'] }],
      [{ start: 4, end: 8, ids: ['m1'] }],
    ],
    unresolved: [],
  });
});

test('落点计划：重叠标注合并成一段并保留全部标注 id，且不改动输入', () => {
  const plan = makePlan();
  const marks = [
    { id: 'a', quote: CIVIL_CODE_585[0].slice(10, 30), start: 10 },
    { id: 'b', quote: CIVIL_CODE_585[0].slice(20, 40), start: 20 },
  ];
  const before = plain(marks);
  const result = plain(plan.plan(CIVIL_CODE_585, marks));
  assert.deepEqual(result, {
    byParagraph: [[{ start: 10, end: 40, ids: ['a', 'b'] }], [], []],
    unresolved: [],
  });
  assert.deepEqual(plain(marks), before, '计划不应修改输入的标注');
});

test('落点计划：重叠标注按倒序输入时，合并后的 id 仍按起点排序', () => {
  const plan = makePlan();
  const marks = [
    { id: 'b', quote: CIVIL_CODE_585[0].slice(20, 40), start: 20 },
    { id: 'a', quote: CIVIL_CODE_585[0].slice(10, 30), start: 10 },
  ];
  const result = plain(plan.plan(CIVIL_CODE_585, marks));
  assert.deepEqual(result.byParagraph[0], [{ start: 10, end: 40, ids: ['a', 'b'] }]);
  assert.deepEqual(result.unresolved, []);
});

test('落点计划：相邻区间不合并，分别落位', () => {
  const plan = makePlan();
  const result = plain(
    plan.plan(CIVIL_CODE_585, [
      { id: 'a', quote: CIVIL_CODE_585[0].slice(0, 5), start: 0 },
      { id: 'b', quote: CIVIL_CODE_585[0].slice(5, 10), start: 5 },
    ]),
  );
  assert.deepEqual(result.byParagraph[0], [
    { start: 0, end: 5, ids: ['a'] },
    { start: 5, end: 10, ids: ['b'] },
  ]);
});

test('落点计划：正文插入文字后偏移失效，按前缀重新找回', () => {
  const plan = makePlan();
  const inserted = ['序言' + CIVIL_CODE_585[0], CIVIL_CODE_585[1], CIVIL_CODE_585[2]];
  const result = plain(
    plan.plan(inserted, [{ id: 'm1', quote: '违约金', prefix: '支付一定数额的', start: 30 }]),
  );
  assert.deepEqual(result, {
    byParagraph: [[{ start: 32, end: 35, ids: ['m1'] }], [], []],
    unresolved: [],
  });
});

test('落点计划：孤儿标注进入 unresolved 且不落位，其他标注照常落位', () => {
  const plan = makePlan();
  const result = plain(
    plan.plan(CIVIL_CODE_585, [
      { id: 'gone', quote: '没有这句话', start: 0 },
      { id: 'ok', quote: '违约金', start: 30 },
    ]),
  );
  assert.deepEqual(result.unresolved, ['gone']);
  assert.deepEqual(result.byParagraph, [
    [{ start: 30, end: 33, ids: ['ok'] }],
    [],
    [],
  ]);
  const html = plan.renderParagraph(CIVIL_CODE_585[0], result.byParagraph[0]);
  assert.equal((html.match(/<mark/g) || []).length, 1);
});

test('落点计划：空引用与纯空白引用都算无落点', () => {
  const plan = makePlan();
  const result = plain(
    plan.plan(CIVIL_CODE_585, [
      { id: 'empty', quote: '', start: 0 },
      { id: 'blank', quote: '   ', start: 0 },
    ]),
  );
  assert.deepEqual(result.unresolved, ['empty', 'blank']);
  assert.deepEqual(result.byParagraph, [[], [], []]);
  assert.equal(plan.renderParagraph(CIVIL_CODE_585[2], result.byParagraph[2]), CIVIL_CODE_585[2]);
});

test('段落渲染：转义 HTML、重复调用不嵌套不重复 id，多个 id 全部挂在区间上', () => {
  const plan = makePlan();
  const text = '一段 <b> & "文字"';
  const spans = [
    { start: 0, end: 2, ids: ['a'] },
    { start: 6, end: 8, ids: ['b', 'c'] },
  ];
  const first = plan.renderParagraph(text, spans);
  const second = plan.renderParagraph(text, spans);
  assert.equal(first, second);
  assert.equal(
    first,
    '<mark class="user-mark" data-mark-id="a" data-mark-ids="a">一段</mark>' +
      ' &lt;b&gt;<mark class="user-mark" data-mark-id="b" data-mark-ids="b,c"> &amp;</mark> &quot;文字&quot;',
  );
  assert.ok(first.includes('&lt;b&gt;'));
  assert.ok(first.includes('&quot;'));
  assert.equal((first.match(/<mark/g) || []).length, 2);
  assert.equal((first.match(/data-mark-id=/g) || []).length, 2);
  assert.equal(first.match(/data-mark-ids="b,c"/g).length, 1);
  assert.equal(first.match(/<mark[^>]*>[^<]*<mark/g), null, '不应产生嵌套 mark');
});
