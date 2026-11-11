/* 标注格式：Markdown 与编辑器 DOM 的双向转换，以及条文引用链接的标记产出；链接拼装由文章链接模块负责。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function create(linker) {
    function citationHtml(docId, slug, label, labelIsEscaped) {
      var href = linker && linker.href ? linker.href(docId, slug) : '';
      var citePath = linker && linker.path ? linker.path(docId, slug) : '';
      var text = labelIsEscaped ? String(label == null ? '' : label) : esc(label);
      return '<a class="cite" href="' + esc(href) + '" data-cite="' + esc(citePath) +
        '" title="Ctrl / Cmd + 点击在新标签页打开">' + text + '</a>';
    }

    function citeLink(opts) {
      var item = opts || {};
      return citationHtml(item.docId, item.slug, item.label, false);
    }

    function inline(s) {
      var t = esc(s);
      t = t.replace(/`([^`]+)`/g, function (_, c) { return '<code>' + c + '</code>'; });
      t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (all, txt, url) {
        var cite = linker && linker.citeOf ? linker.citeOf(url) : null;
        if (cite) return citationHtml(cite.docId, cite.slug, txt, true);
        if (/^https?:\/\//i.test(url)) {
          return '<a href="' + url + '" target="_blank" rel="noopener">' + txt + '</a>';
        }
        return all;
      });
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
      return t;
    }

    function mdToHtml(md) {
      var lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
      var out = [];
      var list = null;
      var inCode = false;
      var code = [];

      function closeList() {
        if (list) {
          out.push('</' + list + '>');
          list = null;
        }
      }

      for (var i = 0; i < lines.length; i += 1) {
        var line = lines[i];
        if (/^```/.test(line)) {
          if (inCode) {
            out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
            code = [];
            inCode = false;
          } else {
            closeList();
            inCode = true;
          }
          continue;
        }
        if (inCode) {
          code.push(line);
          continue;
        }
        if (!line.trim()) {
          closeList();
          continue;
        }
        var m = line.match(/^(#{1,3})\s+(.*)$/);
        if (m) {
          closeList();
          var level = m[1].length + 1;
          out.push('<h' + level + '>' + inline(m[2]) + '</h' + level + '>');
          continue;
        }
        m = line.match(/^>\s?(.*)$/);
        if (m) {
          closeList();
          out.push('<blockquote>' + inline(m[1]) + '</blockquote>');
          continue;
        }
        m = line.match(/^\s*[-*]\s+(.*)$/);
        if (m) {
          if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
          out.push('<li>' + inline(m[1]) + '</li>');
          continue;
        }
        m = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (m) {
          if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
          out.push('<li>' + inline(m[1]) + '</li>');
          continue;
        }
        closeList();
        out.push('<p>' + inline(line) + '</p>');
      }
      if (inCode) out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
      closeList();
      return out.join('');
    }

    function inlineMd(node) {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      var inner = Array.prototype.map.call(node.childNodes, inlineMd).join('');
      var filled = /\S/.test(inner);
      if (tag === 'strong' || tag === 'b') return filled ? '**' + inner + '**' : '';
      if (tag === 'em' || tag === 'i') return filled ? '*' + inner + '*' : '';
      if (tag === 'code') return filled ? '`' + inner + '`' : '';
      if (tag === 'a') return filled ? '[' + inner + '](' + (node.getAttribute('data-cite') || node.getAttribute('href') || '') + ')' : '';
      if (tag === 'br') return '\n';
      return inner;
    }

    var INLINE_TAGS = { a: 1, strong: 1, b: 1, em: 1, i: 1, code: 1, span: 1, br: 1 };

    function serialize(container) {
      var out = [];
      Array.prototype.forEach.call(container.childNodes, function (node) {
        if (node.nodeType === 3) {
          var t = node.nodeValue.trim();
          if (t) out.push(inlineMd(node));
          return;
        }
        if (node.nodeType !== 1) return;
        var tag = node.tagName.toLowerCase();
        if (INLINE_TAGS[tag]) {
          if (tag !== 'br' && !node.textContent && !(node.querySelector && node.querySelector('br'))) return;
          var md = inlineMd(node);
          if (md) out.push(md);
          return;
        }
        var inner = Array.prototype.map.call(node.childNodes, inlineMd).join('').trim();
        if (!inner && tag !== 'br') return;
        if (tag === 'h1') out.push('# ' + inner);
        else if (tag === 'h2') out.push('# ' + inner);
        else if (tag === 'h3') out.push('## ' + inner);
        else if (tag === 'h4') out.push('### ' + inner);
        else if (tag === 'blockquote') out.push('> ' + inner);
        else if (tag === 'pre') out.push('```\n' + node.textContent.replace(/\n+$/, '') + '\n```');
        else if (tag === 'ul' || tag === 'ol') {
          var items = [];
          Array.prototype.forEach.call(node.querySelectorAll('li'), function (li) {
            var item = Array.prototype.map.call(li.childNodes, inlineMd).join('').trim();
            if (!item) return;
            items.push((tag === 'ol' ? items.length + 1 + '. ' : '- ') + item);
          });
          if (items.length) out.push(items.join('\n'));
        } else out.push(inner);
      });
      return out.join('\n\n');
    }

    return {
      mdToHtml: mdToHtml,
      serialize: serialize,
      citeLink: citeLink,
    };
  }

  root.LawNoteFormat = {
    create: create,
  };
})();
