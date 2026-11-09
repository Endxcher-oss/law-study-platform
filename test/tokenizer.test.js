/**
 * 分词器一致性测试：用 HuggingFace tokenizers 生成的 200 条 golden fixture 逐条比对。
 * fixture 来源与生成方式见 test/fixtures/tokenizer-golden.json 的元字段。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createTokenizer, DEFAULT_MAX_LENGTH, CLS_ID, SEP_ID } from '../scripts/lib/bert-tokenizer.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const VOCAB = path.join(ROOT, 'data', 'models', 'bge-small-zh-v1.5', 'vocab.txt');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'tokenizer-golden.json');

function sampleTokens(fixture) {
  assert.ok(fixture.samples.length >= 200, 'golden fixture 至少 200 条');
}

test('golden fixture 的元信息完整', () => {
  assert.ok(fs.existsSync(FIXTURE), '缺少 test/fixtures/tokenizer-golden.json');
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  assert.match(fixture.source, /bge-small-zh-v1\.5/);
  assert.match(fixture.generator, /tokenizers/);
  assert.equal(fixture.maxLength, DEFAULT_MAX_LENGTH);
  sampleTokens(fixture);
  for (const sample of fixture.samples) {
    assert.equal(typeof sample.text, 'string');
    assert.ok(Array.isArray(sample.ids) && sample.ids.length >= 2);
  }
});

test('200 条 golden 样本的分词结果与 HuggingFace 完全一致', () => {
  assert.ok(fs.existsSync(VOCAB), '缺少词表：先运行 npm run setup:models');
  const tokenizer = createTokenizer(fs.readFileSync(VOCAB, 'utf8'));
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  for (const [index, sample] of fixture.samples.entries()) {
    assert.deepEqual(
      tokenizer.encode(sample.text).inputIds,
      sample.ids,
      `第 ${index} 条样本不一致：${JSON.stringify(sample.text.slice(0, 40))}`,
    );
  }
});

test('编码带上 [CLS]/[SEP]、等长 attention mask 与 token type', () => {
  const tokenizer = createTokenizer(fs.readFileSync(VOCAB, 'utf8'));
  const out = tokenizer.encode('违约金过高时，人民法院可以适当减少。');
  assert.equal(out.inputIds[0], CLS_ID);
  assert.equal(out.inputIds[out.inputIds.length - 1], SEP_ID);
  assert.equal(out.attentionMask.length, out.inputIds.length);
  assert.equal(out.tokenTypeIds.length, out.inputIds.length);
  assert.ok(out.attentionMask.every((value) => value === 1));
  assert.ok(out.tokenTypeIds.every((value) => value === 0));
  assert.equal(out.truncated, false);
});

test('超长文本截断到 maxLength 并标记 truncated', () => {
  const tokenizer = createTokenizer(fs.readFileSync(VOCAB, 'utf8'));
  const out = tokenizer.encode('法'.repeat(4000));
  assert.equal(out.inputIds.length, DEFAULT_MAX_LENGTH);
  assert.equal(out.truncated, true);
  assert.equal(out.inputIds[0], CLS_ID);
  assert.equal(out.inputIds[out.inputIds.length - 1], SEP_ID);
});

test('空文本与纯空白只留下特殊标记', () => {
  const tokenizer = createTokenizer(fs.readFileSync(VOCAB, 'utf8'));
  assert.deepEqual(tokenizer.encode('').inputIds, [CLS_ID, SEP_ID]);
  assert.deepEqual(tokenizer.encode(' \t\n　').inputIds, [CLS_ID, SEP_ID]);
});
