/**
 * 条文链接测试：每个条文 id 都能还原成真实存在的条文页地址，定位不到时降级为检索链接。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getDb } from '../server/db.js';
import { articleIdUrl } from '../server/html.js';

test('条文 id 能还原成真实存在的条文页地址', () => {
  const db = getDb();
  const bad = [];
  let resolved = 0;
  let fallback = 0;
  for (const [id, article] of db.articles) {
    const url = articleIdUrl(id);
    if (url.startsWith('/d/')) {
      const expected = `/d/${encodeURIComponent(article.docId)}/${article.slug}`;
      if (url !== expected) bad.push(`${id} → ${url}（应为 ${expected}）`);
      resolved += 1;
      continue;
    }
    if (!/^\/search\?q=/.test(url)) bad.push(`${id} → ${url}`);
    fallback += 1;
  }
  assert.deepEqual(bad, [], `条文地址还原失败：\n${bad.slice(0, 10).join('\n')}`);
  assert.ok(resolved > 30000, `能还原的条文太少：${resolved}`);
  assert.ok(fallback < 100, `退化成检索链接的条文过多：${fallback}`);
});
