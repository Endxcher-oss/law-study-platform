/**
 * 浏览器侧分词器包装：复用 scripts/lib/bert-tokenizer.js，保证查询与索引同一口径。
 * 词表随单文件内嵌，运行期不读文件。
 */

import { BertTokenizer, loadVocab } from '../../scripts/lib/bert-tokenizer.js';

export function createTokenizer(vocabText, options = {}) {
  return new BertTokenizer(loadVocab(vocabText), options);
}
