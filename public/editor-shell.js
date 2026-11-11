/* 编辑器外壳：拥有标注窗口的标题栏、拖拽、缩放记忆、浮动/全屏布局、焦点陷阱、Esc 关闭、视口变量与滚动锁；关闭前回调内容存盘，不认识 Markdown 与引用面板。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var WIN_KEY = 'law-study-platform.mark-window.v1';

  function layoutOf(opts) {
    var coarse = !!(opts && opts.coarse);
    var width = opts && typeof opts.width === 'number' ? opts.width : Infinity;
    return coarse || width <= 760 ? 'fullscreen' : 'floating';
  }

  function currentLayout() {
    var coarse = !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
    var width = typeof root.innerWidth === 'number' ? root.innerWidth : Infinity;
    return layoutOf({ coarse: coarse, width: width });
  }

  function create(opts) {
    var options = opts || {};
    var onClose = typeof options.onClose === 'function' ? options.onClose : null;
    var doc = root.document || null;
    var win = null;
    var body = null;
    var isOpen = false;
    var fallback = { left: 16, right: 16, top: 90, bottom: 90 };

    if (!doc) return { open: function () {}, close: function () {}, mountPoint: null };

    function geometry() {
      if (currentLayout() === 'fullscreen') return null;
      try {
        var raw = root.localStorage && root.localStorage.getItem(WIN_KEY);
        var saved = raw ? JSON.parse(raw) : null;
        if (saved && typeof saved.width === 'number') return saved;
      } catch (err) {}
      return null;
    }

    function saveGeometry() {
      if (!win || !isOpen || currentLayout() === 'fullscreen') return;
      try {
        root.localStorage.setItem(WIN_KEY, JSON.stringify({
          left: win.offsetLeft, top: win.offsetTop, width: win.offsetWidth, height: win.offsetHeight,
        }));
      } catch (err) {}
    }

    function lockScroll(lock) {
      doc.documentElement.classList.toggle('is-mark-locked', !!lock);
    }

    function syncViewport() {
      var vv = root.visualViewport;
      var height = vv ? vv.height : root.innerHeight || 0;
      var top = vv ? vv.offsetTop : 0;
      doc.documentElement.style.setProperty('--mark-vh', Math.round(height) + 'px');
      doc.documentElement.style.setProperty('--mark-vt', Math.round(top) + 'px');
    }

    function applyLayout() {
      var compact = currentLayout() === 'fullscreen';
      win.classList.toggle('is-compact', compact);
      win.setAttribute('aria-modal', compact ? 'true' : 'false');
      var hint = win.querySelector('.mark-win-hint');
      if (hint) hint.textContent = compact ? '关闭即保存' : '拖动标题栏移动 · 右下角缩放';
      if (compact) {
        win.style.left = '';
        win.style.top = '';
        win.style.width = '';
        win.style.height = '';
        lockScroll(true);
        return;
      }
      var saved = geometry();
      win.style.left = Math.max(8, Math.min(root.innerWidth - 320, (saved ? saved.left : fallback.left))) + 'px';
      win.style.top = Math.max(8, Math.min(root.innerHeight - 240, (saved ? saved.top : fallback.bottom + 10))) + 'px';
      win.style.width = (saved ? saved.width : 380) + 'px';
      win.style.height = (saved ? saved.height : 280) + 'px';
      lockScroll(false);
    }

    function onViewportChange() {
      syncViewport();
      if (win && !win.hidden) applyLayout();
    }

    function open(o) {
      var opts = o || {};
      fallback = opts.rect || fallback;
      if (win && !win.isConnected && doc.body) doc.body.appendChild(win);
      isOpen = true;
      syncViewport();
      applyLayout();
      win.hidden = false;
      win.classList.add('is-focused');
    }

    function close() {
      if (!isOpen) return;
      if (onClose) onClose();
      isOpen = false;
      win.hidden = true;
      win.classList.remove('is-focused');
      lockScroll(false);
    }

    function onPageHide() {
      if (isOpen) close();
    }

    function onVisibilityChange() {
      if (doc.visibilityState === 'hidden' && isOpen) close();
    }

    function onKeydown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== 'Tab' || !win.classList.contains('is-compact')) return;
      var items = win.querySelectorAll('button, [contenteditable="true"]');
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    function onDragStart(e) {
      if (win.classList.contains('is-compact')) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      var startX = e.clientX;
      var startY = e.clientY;
      var left = win.offsetLeft;
      var top = win.offsetTop;
      function move(ev) {
        win.style.left = Math.max(0, Math.min(root.innerWidth - 80, left + ev.clientX - startX)) + 'px';
        win.style.top = Math.max(0, Math.min(root.innerHeight - 40, top + ev.clientY - startY)) + 'px';
      }
      function up() {
        doc.removeEventListener('pointermove', move);
        doc.removeEventListener('pointerup', up);
        saveGeometry();
      }
      doc.addEventListener('pointermove', move);
      doc.addEventListener('pointerup', up);
    }

    function build() {
      win = doc.createElement('div');
      win.className = 'mark-window';
      win.hidden = true;
      win.setAttribute('role', 'dialog');
      win.setAttribute('aria-label', '条文标注');
      win.setAttribute('aria-modal', 'false');
      win.innerHTML = [
        '<div class="mark-win-head" data-mark-drag>',
        '<span class="mark-win-title">标注</span>',
        '<span class="mark-win-hint">拖动标题栏移动 · 右下角缩放</span>',
        '<button type="button" class="mark-close" aria-label="关闭">×</button>',
        '</div>',
        '<div class="mark-win-body"></div>',
      ].join('');
      doc.body.appendChild(win);
      body = win.querySelector('.mark-win-body');
      win.querySelector('.mark-close').addEventListener('click', function () { close(); });
      win.addEventListener('focusin', function () { win.classList.add('is-focused'); });
      win.addEventListener('focusout', function () {
        root.setTimeout(function () {
          if (!win.contains(doc.activeElement)) win.classList.remove('is-focused');
        }, 0);
      });
      win.addEventListener('keydown', onKeydown);
      win.querySelector('[data-mark-drag]').addEventListener('pointerdown', onDragStart);
      if (root.ResizeObserver) {
        new root.ResizeObserver(function () {
          if (win && !win.hidden) saveGeometry();
        }).observe(win);
      }
      syncViewport();
      root.addEventListener('resize', onViewportChange);
      root.addEventListener('orientationchange', onViewportChange);
      if (root.visualViewport) {
        root.visualViewport.addEventListener('resize', onViewportChange);
        root.visualViewport.addEventListener('scroll', onViewportChange);
      }
      root.addEventListener('pagehide', onPageHide);
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }

    build();

    return { open: open, close: close, mountPoint: body };
  }

  root.LawEditorShell = {
    create: create,
  };
})();
