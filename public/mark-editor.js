/* 标注编辑器：拥有编辑窗口内的可编辑区、工具栏、自动保存与引用选择器接线；窗口外壳、存储与格式转换由各自模块提供，条文页装配见 public/marks.js。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function uid() {
    return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function toggleTarget(node, tag) {
    return node && node.closest && node.closest(tag) ? 'p' : tag;
  }

  function hoistLists(editor) {
    function listChild(block) {
      for (var i = 0; i < block.children.length; i += 1) {
        var tag = block.children[i].tagName;
        if (tag === 'UL' || tag === 'OL') return block.children[i];
      }
      return null;
    }
    Array.prototype.slice.call(editor.children).forEach(function (block) {
      if (block.tagName !== 'P' && block.tagName !== 'DIV') return;
      var list = listChild(block);
      if (!list) return;
      block.parentNode.insertBefore(list, block);
      if (!block.textContent.replace(/[\s\u00a0]/g, '') && !block.querySelector('br')) {
        block.parentNode.removeChild(block);
      }
    });
  }

  function toolFlags(node, commandState) {
    var inPre = !!(node && node.closest && node.closest('pre'));
    var closest = function (sel) { return !!(node && node.closest && node.closest(sel)); };
    return {
      bold: !!commandState('bold'),
      italic: !!commandState('italic'),
      ul: !!commandState('insertUnorderedList'),
      ol: !!commandState('insertOrderedList'),
      h2: closest('h2'),
      quote: closest('blockquote'),
      pre: inPre,
      code: !inPre && closest('code'),
      link: closest('a'),
    };
  }

  function create(opts) {
    var options = opts || {};
    var store = options.store || null;
    var format = options.format || null;
    var search = typeof options.search === 'function' ? options.search : null;
    var doc = root.document || null;
    var shell = null;
    var editor = null;
    var current = null;
    var saveTimer = null;
    var composing = false;
    var citeRange = null;
    var citeTimer = null;
    var picker = null;

    function citePanel() {
      var mount = shell && shell.mountPoint;
      return mount ? mount.querySelector('.mark-cite') : null;
    }

    function markCiteActive(active) {
      var mount = shell && shell.mountPoint;
      var btn = mount && mount.querySelector('.mark-tool[data-cmd="cite"]');
      if (btn) btn.classList.toggle('is-active', !!active);
    }

    function setStatus(text) {
      var mount = shell && shell.mountPoint;
      var node = mount && mount.querySelector('[data-mark-status]');
      if (node) node.textContent = text;
    }

    function updateTools() {
      var mount = shell && shell.mountPoint;
      if (!current || !mount || !editor) return;
      var sel = root.getSelection && root.getSelection();
      var node = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
      var host = node && node.nodeType === 3 ? node.parentNode : node;
      var inside = !!(host && editor.contains(host));
      var flags = inside ? toolFlags(host, function (cmd) {
        try { return doc.queryCommandState(cmd); } catch (err) { return false; }
      }) : {};
      mount.querySelectorAll('.mark-tool').forEach(function (btn) {
        var active = !!flags[btn.getAttribute('data-cmd')];
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    function renderPicker() {
      var panel = citePanel();
      if (!panel || !picker) return;
      var state = picker.state();
      panel.querySelector('.mark-cite-list').innerHTML = state.items.map(function (item, i) {
        var label = '《' + esc(item.docShortTitle) + '》' + esc(item.displayNumber);
        var snippet = item.snippet ? esc(String(item.snippet).slice(0, 60)) : '';
        var active = i === state.index;
        return '<li role="option" aria-selected="' + (active ? 'true' : 'false') + '" class="mark-cite-item' +
          (active ? ' is-active' : '') + '" data-index="' + i + '">' +
          '<span class="mark-cite-label">' + label + '</span>' +
          (snippet ? '<span class="mark-cite-snippet">' + snippet + '</span>' : '') +
          '</li>';
      }).join('');
      var empty = panel.querySelector('.mark-cite-empty');
      empty.textContent = '没有匹配的条文';
      empty.hidden = !state.query || !!state.items.length;
    }

    function blockNode(sel) {
      if (!sel || !sel.rangeCount || !editor) return null;
      var node = sel.getRangeAt(0).startContainer;
      node = node.nodeType === 3 ? node.parentNode : node;
      return node && editor.contains(node) ? node : null;
    }

    function toggleInlineCode(sel) {
      var node = blockNode(sel);
      var code = node && node.closest && node.closest('code');
      if (code && !code.closest('pre')) {
        var parent = code.parentNode;
        while (code.firstChild) parent.insertBefore(code.firstChild, code);
        parent.removeChild(code);
        return;
      }
      var range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      if (!range || range.collapsed) return;
      var el = doc.createElement('code');
      try { range.surroundContents(el); } catch (err) { return; }
    }

    function runCommand(name) {
      if (!editor) return;
      editor.focus();
      var sel = root.getSelection();
      if (name === 'bold' || name === 'italic' || name === 'undo' || name === 'redo') {
        doc.execCommand(name, false, null);
      } else if (name === 'h2' || name === 'quote' || name === 'pre') {
        var tag = name === 'quote' ? 'blockquote' : name;
        doc.execCommand('formatBlock', false, toggleTarget(blockNode(sel), tag));
      } else if (name === 'ul') {
        doc.execCommand('insertUnorderedList', false, null);
        hoistLists(editor);
      } else if (name === 'ol') {
        doc.execCommand('insertOrderedList', false, null);
        hoistLists(editor);
      } else if (name === 'code') {
        toggleInlineCode(sel);
      } else if (name === 'link') {
        var node = blockNode(sel);
        var anchor = node && node.closest ? node.closest('a') : null;
        if (anchor) {
          doc.execCommand('unlink', false, null);
        } else {
          var url = root.prompt('链接地址（http 或 https）', 'https://');
          if (url && /^https?:\/\//i.test(url)) doc.execCommand('createLink', false, url);
        }
      }
      scheduleSave();
      updateTools();
    }

    function scheduleSave() {
      setStatus('正在保存…');
      if (saveTimer) root.clearTimeout(saveTimer);
      saveTimer = root.setTimeout(saveCurrent, 600);
    }

    function saveCurrent() {
      if (!current || !editor || !format) return;
      if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
      var body = format.serialize(editor).trim();
      var m = current.mark;
      if (!m.id) {
        m.id = uid();
        m.createdAt = Date.now();
      }
      m.body = body;
      m.updatedAt = Date.now();
      store.put(m);
      current.mark = m;
      setStatus(body ? '已自动保存' : '空标注，仍会高亮');
    }

    function closeCite(focus) {
      var panel = citePanel();
      markCiteActive(false);
      if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
      if (picker) picker.close();
      if (!panel || panel.hidden) {
        if (focus && editor) editor.focus();
        return;
      }
      panel.hidden = true;
      if (focus && editor) editor.focus();
    }

    function followCite(href) {
      if (!href) return;
      saveCurrent();
      var opened = null;
      if (typeof root.open === 'function') {
        try {
          opened = root.open(href, '_blank');
        } catch (err) {
          opened = null;
        }
      }
      if (opened) {
        try { opened.opener = null; } catch (err) { return; }
        return;
      }
      if (shell) shell.close();
      if (href.charAt(0) === '#') root.location.hash = href;
      else root.location.assign(href);
    }

    function insertCite(item) {
      if (!item || !editor || !format) return;
      var html = format.citeLink({
        docId: item.docId,
        slug: item.slug,
        label: '《' + item.docShortTitle + '》' + item.displayNumber,
      });
      var range = citeRange || caretRange();
      closeCite(false);
      editor.focus();
      var sel = root.getSelection && root.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      doc.execCommand('insertHTML', false, html);
      citeRange = null;
      scheduleSave();
      updateTools();
    }

    function caretRange() {
      if (!editor) return null;
      var sel = root.getSelection && root.getSelection();
      if (sel && sel.rangeCount) {
        var live = sel.getRangeAt(0);
        if (editor.contains(live.startContainer) && editor.contains(live.endContainer)) return live.cloneRange();
      }
      var tail = doc.createRange();
      tail.selectNodeContents(editor);
      tail.collapse(false);
      return tail;
    }

    function openCite() {
      var panel = citePanel();
      if (!panel || !search || !picker) return;
      if (!panel.hidden) {
        closeCite(true);
        return;
      }
      citeRange = caretRange();
      panel.hidden = false;
      panel.querySelector('.mark-cite-input').value = '';
      picker.open();
      markCiteActive(true);
      panel.querySelector('.mark-cite-input').focus();
    }

    function outsideCiteClick(e) {
      var panel = citePanel();
      if (!panel || panel.hidden) return;
      var target = e.target;
      if (target && target.closest && (target.closest('.mark-cite') || target.closest('.mark-tool[data-cmd="cite"]'))) return;
      closeCite(false);
    }

    function buildEditor() {
      var mount = shell && shell.mountPoint;
      if (!mount) return;
      mount.innerHTML = [
        '<div class="mark-toolbar" role="toolbar" aria-label="排版工具">',
        '<button type="button" class="mark-tool" data-cmd="bold" title="粗体">B</button>',
        '<button type="button" class="mark-tool" data-cmd="italic" title="斜体"><i>I</i></button>',
        '<button type="button" class="mark-tool" data-cmd="h2" title="标题">H</button>',
        '<button type="button" class="mark-tool" data-cmd="ul" title="无序列表">•</button>',
        '<button type="button" class="mark-tool" data-cmd="ol" title="有序列表">1.</button>',
        '<button type="button" class="mark-tool" data-cmd="quote" title="引用">❝</button>',
        '<button type="button" class="mark-tool" data-cmd="code" title="行内代码">&lt;/&gt;</button>',
        '<button type="button" class="mark-tool" data-cmd="pre" title="代码块">{ }</button>',
        '<button type="button" class="mark-tool" data-cmd="link" title="链接 / 取消链接">↗</button>',
        '<button type="button" class="mark-tool" data-cmd="cite" title="引用条文">§</button>',
        '<span class="mark-tool-sep"></span>',
        '<button type="button" class="mark-tool" data-cmd="undo" title="撤销">↶</button>',
        '<button type="button" class="mark-tool" data-cmd="redo" title="重做">↷</button>',
        '</div>',
        '<div class="mark-cite" hidden>',
        '<div class="mark-cite-head">',
        '<input type="search" class="mark-cite-input" placeholder="搜条文，如“违约金”“585”" aria-label="检索要引用的条文">',
        '<button type="button" class="mark-cite-close" title="关闭引用" aria-label="关闭引用">×</button>',
        '</div>',
        '<ul class="mark-cite-list" role="listbox" aria-label="检索结果"></ul>',
        '<p class="mark-cite-empty" hidden></p>',
        '</div>',
        '<div class="mark-editor" contenteditable="true" data-placeholder="写点什么……" aria-label="标注内容"></div>',
        '<div class="mark-win-foot"><span class="mark-status" data-mark-status></span>',
        '<button type="button" class="mark-delete" data-mark-delete>删除标注</button></div>',
      ].join('');
      editor = mount.querySelector('.mark-editor');
      if (root.LawCitationPicker) {
        picker = root.LawCitationPicker.create({ search: search, onChange: renderPicker });
      }
      mount.querySelector('[data-mark-delete]').addEventListener('click', deleteCurrent);
      editor.addEventListener('input', function () {
        if (composing) return;
        scheduleSave();
        updateTools();
      });
      editor.addEventListener('compositionstart', function () { composing = true; });
      editor.addEventListener('compositionend', function () {
        composing = false;
        scheduleSave();
      });
      editor.addEventListener('keyup', updateTools);
      editor.addEventListener('mouseup', updateTools);
      mount.querySelectorAll('.mark-tool').forEach(function (btn) {
        btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          var cmd = btn.getAttribute('data-cmd');
          if (cmd === 'cite') return;
          runCommand(cmd);
        });
      });
      var citeBtn = mount.querySelector('.mark-tool[data-cmd="cite"]');
      if (search) {
        citeBtn.addEventListener('click', function (e) {
          e.preventDefault();
          openCite();
        });
      } else {
        citeBtn.hidden = true;
      }
      mount.querySelector('.mark-cite-close').addEventListener('click', function (e) {
        e.preventDefault();
        closeCite(true);
      });
      var citeInput = mount.querySelector('.mark-cite-input');
      citeInput.addEventListener('input', function () {
        var q = citeInput.value.trim();
        if (citeTimer) { root.clearTimeout(citeTimer); citeTimer = null; }
        if (!picker) return;
        if (!q) { picker.query(''); return; }
        citeTimer = root.setTimeout(function () { picker.query(q); }, 150);
      });
      citeInput.addEventListener('keydown', function (e) {
        if (!picker) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); picker.setIndex(picker.index() + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); picker.setIndex(picker.index() - 1); }
        else if (e.key === 'Enter') { e.preventDefault(); var item = picker.current(); if (item) insertCite(item); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeCite(true); }
      });
      mount.querySelector('.mark-cite-list').addEventListener('click', function (e) {
        if (!picker) return;
        var li = e.target.closest('.mark-cite-item');
        if (!li) return;
        var item = picker.items()[Number(li.getAttribute('data-index'))];
        if (item) insertCite(item);
      });
      editor.addEventListener('click', function (e) {
        var link = e.target.closest('a.cite');
        if (!link) return;
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        followCite(link.getAttribute('href'));
      });
      doc.addEventListener('click', outsideCiteClick);
    }

    function ensureShell() {
      if (shell) return;
      if (!root.LawEditorShell) return;
      shell = root.LawEditorShell.create({ onClose: onEditorClose });
      buildEditor();
    }

    function onEditorClose() {
      saveCurrent();
      closeCite(false);
      citeRange = null;
      current = null;
    }

    function deleteCurrent() {
      if (saveTimer) { root.clearTimeout(saveTimer); saveTimer = null; }
      if (!current) { if (shell) shell.close(); return; }
      if (current.mark.id) store.remove(current.mark.id);
      current = null;
      closeCite(false);
      if (shell) shell.close();
    }

    function open(mark, rect) {
      if (!mark) return;
      if (current) saveCurrent();
      ensureShell();
      if (!shell || !editor) return;
      current = { mark: mark };
      editor.innerHTML = mark.body && format ? format.mdToHtml(mark.body) : '';
      setStatus('自动保存');
      closeCite(false);
      shell.open({ rect: rect });
      editor.focus();
      updateTools();
    }

    function close() {
      if (shell) shell.close();
      else current = null;
    }

    function isOpen() {
      return !!current;
    }

    function saveOnHide() {
      if (current) saveCurrent();
    }

    function onVisibilityChange() {
      if (doc.visibilityState === 'hidden' && current) saveCurrent();
    }

    if (!doc) return { open: function () {}, close: function () {}, isOpen: function () { return false; } };

    root.addEventListener('pagehide', saveOnHide);
    doc.addEventListener('visibilitychange', onVisibilityChange);

    return { open: open, close: close, isOpen: isOpen };
  }

  root.LawMarkEditor = {
    create: create,
  };
})();
