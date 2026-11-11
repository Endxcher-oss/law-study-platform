import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINK_SOURCE = readFileSync(path.join(ROOT, 'public', 'article-link.js'), 'utf8');
const FORMAT_SOURCE = readFileSync(path.join(ROOT, 'public', 'note-format.js'), 'utf8');

function makeFormat(options = {}) {
  const window = {};
  const sandbox = { window, console };
  vm.runInNewContext(LINK_SOURCE, sandbox);
  vm.runInNewContext(FORMAT_SOURCE, sandbox);
  const linker = window.LawArticleLink.create({ portable: !!options.portable });
  return { format: window.LawNoteFormat.create(linker), linker };
}

test('Markdown 渲染：只放行白名单标签，链接限 http(s)', () => {
  const { format } = makeFormat();
  assert.equal(format.mdToHtml('**加粗**'), '<p><strong>加粗</strong></p>');
  assert.equal(format.mdToHtml('*斜体*'), '<p><em>斜体</em></p>');
  assert.equal(format.mdToHtml('`code`'), '<p><code>code</code></p>');
  assert.equal(format.mdToHtml('# 标题'), '<h2>标题</h2>');
  assert.equal(format.mdToHtml('## 标题'), '<h3>标题</h3>');
  assert.equal(format.mdToHtml('### 标题'), '<h4>标题</h4>');
  assert.equal(format.mdToHtml('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(format.mdToHtml('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(format.mdToHtml('> 引用'), '<blockquote>引用</blockquote>');
  assert.equal(format.mdToHtml('`code` 与 [法条](https://example.com)'), '<p><code>code</code> 与 <a href="https://example.com" target="_blank" rel="noopener">法条</a></p>');
  assert.ok(format.mdToHtml('<script>alert(1)</script>').includes('&lt;script&gt;'), '应转义 HTML');
  assert.ok(!format.mdToHtml('[x](javascript:alert(1))').includes('<a '), '不生成 javascript 链接');
  assert.equal(format.mdToHtml('```\n<b>x</b>\n```'), '<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
});

test('条文引用：两种发布形态下 href 不同，data-cite 始终取规范路径', () => {
  const { format } = makeFormat();
  const html = format.mdToHtml('[《民法典》第五百八十五条](/d/civil-code/585)');
  assert.equal(
    html,
    '<p><a class="cite" href="/d/civil-code/585" data-cite="/d/civil-code/585" title="Ctrl / Cmd + 点击在新标签页打开">《民法典》第五百八十五条</a></p>',
  );
  assert.doesNotMatch(html, /target="_blank"/, '站内引用不新开标签页');
  assert.equal(
    format.mdToHtml('[民法典](https://example.com)'),
    '<p><a href="https://example.com" target="_blank" rel="noopener">民法典</a></p>',
  );

  const portable = makeFormat({ portable: true }).format;
  assert.equal(
    portable.mdToHtml('[《民法典》第五百八十五条](/d/civil-code/585)'),
    '<p><a class="cite" href="#/d/civil-code/585" data-cite="/d/civil-code/585" title="Ctrl / Cmd + 点击在新标签页打开">《民法典》第五百八十五条</a></p>',
    '单文件版渲染成 hash 路由，规范路径与发布形态无关',
  );
});

test('citeLink：统一产出引用标记并转义标签，mdToHtml 复用同一输出', () => {
  const { format } = makeFormat();
  const label = '<民法典> & "第五百八十五条"';
  const link = format.citeLink({ docId: 'civil-code', slug: '585', label });
  assert.equal(
    link,
    '<a class="cite" href="/d/civil-code/585" data-cite="/d/civil-code/585" title="Ctrl / Cmd + 点击在新标签页打开">&lt;民法典&gt; &amp; &quot;第五百八十五条&quot;</a>',
  );
  assert.equal(format.mdToHtml('[' + label + '](/d/civil-code/585)'), '<p>' + link + '</p>', '标签不重复转义');

  const portable = makeFormat({ portable: true }).format;
  assert.equal(
    portable.citeLink({ docId: 'civil-code', slug: '120-1', label: 'x' }),
    '<a class="cite" href="#/d/civil-code/120-1" data-cite="/d/civil-code/120-1" title="Ctrl / Cmd + 点击在新标签页打开">x</a>',
  );
});

function text(value) {
  return { nodeType: 3, nodeValue: value };
}

function el(tagName, childNodes, attrs) {
  const node = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes,
    getAttribute(name) {
      return attrs && Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    querySelectorAll(selector) {
      const found = [];
      const walk = (children) => {
        children.forEach((child) => {
          if (child.nodeType !== 1) return;
          if (child.tagName.toLowerCase() === selector) found.push(child);
          walk(child.childNodes);
        });
      };
      walk(childNodes);
      return found;
    },
    get textContent() {
      const gather = (n) => (n.nodeType === 3 ? n.nodeValue : n.childNodes.map(gather).join(''));
      return childNodes.map(gather).join('');
    },
  };
  return node;
}

function container(childNodes) {
  return { childNodes };
}

test('序列化：段落、行内格式与根级行内节点写回 Markdown', () => {
  const { format } = makeFormat();
  assert.equal(format.serialize(container([el('p', [text('正文')])])), '正文');
  assert.equal(format.serialize(container([el('p', [text('  正文  ')])])), '正文');
  assert.equal(
    format.serialize(container([el('p', [text('a '), el('strong', [text('粗')]), text(' b')])])),
    'a **粗** b',
  );
  assert.equal(format.serialize(container([el('p', [el('em', [text('斜')])])])), '*斜*');
  assert.equal(format.serialize(container([el('p', [el('b', [text('粗')])])])), '**粗**');
  assert.equal(format.serialize(container([el('p', [el('i', [text('斜')])])])), '*斜*');
  assert.equal(format.serialize(container([el('p', [text('上'), el('br', []), text('下')])])), '上\n下');
  assert.equal(format.serialize(container([el('p', [el('code', [text('x')])])])), '`x`');
  assert.equal(format.serialize(container([el('p', [el('span', [text('原样')])])])), '原样', 'span 只保留内容');
  assert.equal(
    format.serialize(container([el('p', [text('前'), el('b', []), text('后')])])),
    '前后',
    '空行内标记不留下星号',
  );
  ['strong', 'b', 'em', 'i', 'code'].forEach((tagName) => {
    assert.equal(
      format.serialize(container([el('p', [el(tagName, [el('br', [])])])])),
      '',
      `${tagName} 只含换行时整块不留下标记`,
    );
  });
  assert.equal(
    format.serialize(container([el('p', [el('a', [el('br', [])], { href: '/d/civil-code/585' })])])),
    '',
    '链接只含换行时整块不留下标记',
  );
  assert.equal(
    format.serialize(container([el('p', [el('b', [text('a'), el('br', []), text('b')])])])),
    '**a\nb**',
    '有内容的行内标记保留换行',
  );
});

test('序列化：链接优先写回 data-cite，根级引用不拍扁', () => {
  const { format } = makeFormat();
  const label = '《民法典》第五百八十五条';
  const cited = el('a', [text(label)], { 'data-cite': '/d/civil-code/585', href: '#/d/civil-code/585' });
  assert.equal(format.serialize(container([el('p', [cited])])), '[《民法典》第五百八十五条](/d/civil-code/585)');
  assert.equal(
    format.serialize(container([cited])),
    '[《民法典》第五百八十五条](/d/civil-code/585)',
    '引用直接落在编辑器根节点时也不能拍扁成纯文本',
  );

  const external = el('a', [text('法条')], { href: 'https://example.com' });
  assert.equal(format.serialize(container([el('p', [external])])), '[法条](https://example.com)');
});

test('序列化：标题反向映射固定，引用块、代码块与块间空行不变', () => {
  const { format } = makeFormat();
  assert.equal(format.serialize(container([el('h2', [text('标题')])])), '# 标题');
  assert.equal(format.serialize(container([el('h3', [text('标题')])])), '## 标题');
  assert.equal(format.serialize(container([el('h4', [text('标题')])])), '### 标题');
  assert.equal(format.serialize(container([el('h1', [text('标题')])])), '# 标题', '兜底 h1 不丢内容');
  assert.equal(format.serialize(container([el('blockquote', [text('引用')])])), '> 引用');
  assert.equal(
    format.serialize(container([el('h2', [text('标题')]), el('p', [text('正文')])])),
    '# 标题\n\n正文',
  );
  assert.equal(
    format.serialize(container([el('pre', [el('code', [text('a'), text('\nb')])])])),
    '```\na\nb\n```',
  );
});

test('序列化：同一列表作为一个块写回，有序列表顺序编号', () => {
  const { format } = makeFormat();
  const ul = el('ul', [el('li', [text('a')]), el('li', [text('b')])]);
  assert.equal(format.serialize(container([ul])), '- a\n- b');
  assert.equal(
    format.serialize(container([ul, el('p', [text('之后')])])),
    '- a\n- b\n\n之后',
    '列表块与后续块之间只隔一个空行',
  );

  const ol = el('ol', [el('li', [text('a')]), el('li', [text('b')])]);
  assert.equal(format.serialize(container([ol])), '1. a\n2. b');

  const formatted = el('ul', [el('li', [el('strong', [text('粗')])]), el('li', [text('普通')])]);
  assert.equal(format.serialize(container([formatted])), '- **粗**\n- 普通');
});

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

function decodeEntities(value) {
  return value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => HTML_ENTITIES[name]);
}

function parseHtml(html) {
  const rootChildren = [];
  const stack = [{ childNodes: rootChildren }];
  const tagPattern = /<(\/?)([a-z0-9]+)([^>]*)>/gi;
  let cursor = 0;
  let match;
  const pushText = (value) => {
    if (value) stack[stack.length - 1].childNodes.push(text(decodeEntities(value)));
  };
  while ((match = tagPattern.exec(html))) {
    pushText(html.slice(cursor, match.index));
    cursor = tagPattern.lastIndex;
    const tagName = match[2].toLowerCase();
    if (match[1] === '/') {
      stack.pop();
      continue;
    }
    const attrs = {};
    const attrPattern = /([a-z-]+)="([^"]*)"/gi;
    let attr;
    while ((attr = attrPattern.exec(match[3]))) attrs[attr[1]] = decodeEntities(attr[2]);
    const node = el(tagName, [], attrs);
    stack[stack.length - 1].childNodes.push(node);
    stack.push(node);
  }
  pushText(html.slice(cursor));
  return container(rootChildren);
}

test('往返：支持的子集经渲染、解析、序列化后逐字不变', () => {
  const { format } = makeFormat();
  const cases = [
    '# 标题',
    '## 标题',
    '### 标题',
    '**粗体** 与 *斜体* 与 `code`',
    '[《民法典》第五百八十五条](/d/civil-code/585)',
    '[法条](https://example.com)',
    '> 引用',
    '- a\n- b',
    '1. a\n2. b',
    '```\n<b>x</b> & y\n```',
    '# 标题\n\n正文 **粗**\n\n- a\n- b\n\n```\ncode\n```',
  ];
  cases.forEach((md) => {
    assert.equal(format.serialize(parseHtml(format.mdToHtml(md))), md, `往返不一致：${JSON.stringify(md)}`);
  });
});

test('往返：标题层级连续三次保存/重开后不变，列表重开后仍是同一个列表', () => {
  const { format } = makeFormat();

  ['h2', 'h3', 'h4'].forEach((tagName) => {
    let dom = container([el(tagName, [text('标题')])]);
    for (let cycle = 1; cycle <= 3; cycle += 1) {
      dom = parseHtml(format.mdToHtml(format.serialize(dom)));
      assert.equal(dom.childNodes.length, 1, `${tagName} 第 ${cycle} 次重开后应只有一个块`);
      assert.equal(dom.childNodes[0].tagName.toLowerCase(), tagName, `${tagName} 第 ${cycle} 次重开后层级不变`);
    }
  });

  const ul = el('ul', [el('li', [text('a')]), el('li', [text('b')])]);
  const reopened = parseHtml(format.mdToHtml(format.serialize(container([ul]))));
  assert.equal(reopened.childNodes.length, 1, '重开后只有一个列表块');
  assert.equal(reopened.childNodes[0].tagName.toLowerCase(), 'ul');
  assert.deepEqual(reopened.childNodes[0].childNodes.map((li) => li.textContent), ['a', 'b']);

  const ol = el('ol', [el('li', [text('a')]), el('li', [text('b')])]);
  const reopenedOl = parseHtml(format.mdToHtml(format.serialize(container([ol]))));
  assert.equal(reopenedOl.childNodes[0].tagName.toLowerCase(), 'ol');
  assert.equal(format.serialize(reopenedOl), '1. a\n2. b', '有序列表重开后仍按顺序编号');
});

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const WORDS = ['违约金', '标的', 'compose', 'alpha7', '赔偿', 'beta', '定金', 'gamma'];

function pick(list, random) {
  return list[Math.floor(random() * list.length)];
}

function inlineCase(random) {
  const word = pick(WORDS, random);
  const kind = Math.floor(random() * 6);
  if (kind === 0) return `**${word}**`;
  if (kind === 1) return `*${word}*`;
  if (kind === 2) return '`' + word + '`';
  if (kind === 3) return `[${word}](/d/civil-code/585)`;
  if (kind === 4) return `[${word}](https://example.com/${word})`;
  return word;
}

function paragraphCase(random) {
  const chunks = [];
  const count = 1 + Math.floor(random() * 3);
  for (let i = 0; i < count; i += 1) chunks.push(inlineCase(random));
  return chunks.join(' ');
}

function listCase(random, ordered) {
  const items = [];
  const count = 1 + Math.floor(random() * 3);
  for (let i = 0; i < count; i += 1) {
    items.push((ordered ? i + 1 + '. ' : '- ') + inlineCase(random));
  }
  return items.join('\n');
}

function codeCase(random) {
  const lines = [];
  const count = 1 + Math.floor(random() * 2);
  for (let i = 0; i < count; i += 1) lines.push(pick(WORDS, random) + ' = ' + (1 + Math.floor(random() * 9)) + ' < 10');
  return '```\n' + lines.join('\n') + '\n```';
}

function blockCase(random) {
  const kind = Math.floor(random() * 6);
  if (kind === 0) return '# ' + paragraphCase(random);
  if (kind === 1) return '## ' + paragraphCase(random);
  if (kind === 2) return '### ' + paragraphCase(random);
  if (kind === 3) return '> ' + paragraphCase(random);
  if (kind === 4) return listCase(random, random() < 0.5);
  return codeCase(random);
}

test('往返：生成用例的标题、行内格式、列表、引用与代码块都稳定', () => {
  const { format } = makeFormat();
  const random = seededRandom(20261111);
  for (let i = 0; i < 40; i += 1) {
    const blocks = [];
    const count = 1 + Math.floor(random() * 3);
    for (let j = 0; j < count; j += 1) blocks.push(blockCase(random));
    const md = blocks.join('\n\n');
    assert.equal(format.serialize(parseHtml(format.mdToHtml(md))), md, `生成用例往返不一致：${JSON.stringify(md)}`);
  }
});
