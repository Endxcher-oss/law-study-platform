/**
 * BERT 分词器（BertNormalizer + BasicTokenizer + WordPiece），构建期与浏览器运行时共用。
 * 实现口径与 golden fixture 的生成方式见 docs/architecture.md 与 docs/quality.md。
 */

export const DEFAULT_MAX_LENGTH = 512;
export const CLS_ID = 101;
export const SEP_ID = 102;
export const UNK_ID = 100;
export const PAD_ID = 0;

const WHITESPACE = /[\t\n\r\f\v \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const PUNCTUATION = /\p{P}/u;
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

function isChineseChar(ch) {
  const cp = ch.codePointAt(0);
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

function isWhitespace(ch) {
  return WHITESPACE.test(ch);
}

function isPunctuation(ch) {
  return ASCII_PUNCTUATION.test(ch) || PUNCTUATION.test(ch);
}

export function normalizeText(text) {
  let cleaned = '';
  for (const ch of String(text ?? '')) {
    if (ch === '\t' || ch === '\n' || ch === '\r') {
      cleaned += ' ';
    } else if (ch === '\ufffd' || CONTROL.test(ch)) {
      continue;
    } else if (isWhitespace(ch)) {
      cleaned += ' ';
    } else {
      cleaned += ch;
    }
  }
  let out = '';
  for (const ch of cleaned) {
    if (isChineseChar(ch)) out += ` ${ch} `;
    else out += ch;
  }
  return out;
}

function basicTokenize(text) {
  const tokens = [];
  let current = '';
  const flush = () => {
    if (current) tokens.push(current);
    current = '';
  };
  for (const ch of text) {
    if (isWhitespace(ch) || CONTROL.test(ch)) {
      flush();
    } else if (isPunctuation(ch)) {
      flush();
      tokens.push(ch);
    } else if (isChineseChar(ch)) {
      flush();
      tokens.push(ch);
    } else {
      current += ch;
    }
  }
  flush();
  return tokens;
}

export function loadVocab(text) {
  const vocab = new Map();
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const piece = lines[i].replace(/\r$/, '');
    if (piece === '' && i === lines.length - 1) continue;
    vocab.set(piece, i);
  }
  return vocab;
}

function wordPiece(token, vocab, unkId, prefix, maxChars) {
  const chars = [...token];
  if (chars.length > maxChars) return [unkId];
  const ids = [];
  let start = 0;
  while (start < chars.length) {
    let end = chars.length;
    let matched = null;
    while (start < end) {
      const piece = (start > 0 ? prefix : '') + chars.slice(start, end).join('');
      if (vocab.has(piece)) {
        matched = piece;
        break;
      }
      end -= 1;
    }
    if (matched === null) return [unkId];
    ids.push(vocab.get(matched));
    start = end;
  }
  return ids;
}

export class BertTokenizer {
  constructor(vocab, options = {}) {
    this.vocab = vocab instanceof Map ? vocab : loadVocab(vocab);
    this.maxLength = options.maxLength || DEFAULT_MAX_LENGTH;
    this.clsId = options.clsId ?? CLS_ID;
    this.sepId = options.sepId ?? SEP_ID;
    this.unkId = options.unkId ?? UNK_ID;
    this.padId = options.padId ?? PAD_ID;
    this.prefix = options.continuingPrefix ?? '##';
    this.maxChars = options.maxInputCharsPerWord ?? 100;
  }

  tokenize(text) {
    const normalized = normalizeText(text);
    const ids = [];
    for (const token of basicTokenize(normalized)) {
      for (const id of wordPiece(token, this.vocab, this.unkId, this.prefix, this.maxChars)) ids.push(id);
    }
    return ids;
  }

  encode(text, options = {}) {
    const maxLength = options.maxLength || this.maxLength;
    const limit = Math.max(2, maxLength - 2);
    const body = this.tokenize(text);
    const truncated = body.length > limit;
    const kept = truncated ? body.slice(0, limit) : body;
    const inputIds = [this.clsId, ...kept, this.sepId];
    return {
      inputIds,
      attentionMask: inputIds.map(() => 1),
      tokenTypeIds: inputIds.map(() => 0),
      truncated,
      length: inputIds.length,
    };
  }
}

export function createTokenizer(vocabText, options = {}) {
  return new BertTokenizer(vocabText, options);
}
