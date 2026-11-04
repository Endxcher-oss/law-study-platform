/* 前端交互（渐进增强，禁用 JS 也不影响阅读） */

(function () {
  'use strict';

  (function () {
    var btn = document.querySelector('.to-top');
    if (!btn) return;
    var ticking = false;
    var update = function () {
      ticking = false;
      btn.classList.toggle('is-hidden', window.scrollY < 400);
    };
    update();
    window.addEventListener(
      'scroll',
      function () {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(update);
        }
      },
      { passive: true },
    );
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
  })();

  function animateCounts() {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    document.querySelectorAll('.hero-stats .stat-value').forEach(function (el) {
      if (el.dataset.counted) return;
      var raw = el.textContent.trim();
      if (!/^\d{1,7}$/.test(raw)) return;
      var target = Number(raw);
      if (!target) return;
      el.dataset.counted = '1';
      el.textContent = '0';
      var start = 0;
      var duration = Math.min(1400, 500 + raw.length * 120);
      var step = function (now) {
        if (!start) start = now;
        var t = Math.min(1, (now - start) / duration);
        var eased = 1 - Math.pow(1 - t, 3);
        el.textContent = String(Math.round(target * eased));
        if (t < 1) requestAnimationFrame(step);
        else el.textContent = raw;
      };
      requestAnimationFrame(step);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', animateCounts);
  else animateCounts();
  window.addEventListener('dsh:rendered', animateCounts);

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.js-copy');
    if (!btn) return;
    var sel = btn.getAttribute('data-target');
    var node = sel ? document.querySelector(sel) : null;
    if (!node) return;
    var text = node.innerText.replace(/\n{2,}/g, '\n').trim();
    var done = function (ok) {
      var old = btn.textContent;
      btn.textContent = ok ? '已复制 ✓' : '复制失败';
      setTimeout(function () { btn.textContent = old; }, 1400);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(ta);
      done(ok);
    }
  });

  document.addEventListener('keydown', function (e) {
    var active = document.activeElement;
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable;
    if (e.key === '/' && !typing) {
      var box = document.querySelector('.header-search input[type=search], .search-row input[type=search]');
      if (box) { e.preventDefault(); box.focus(); box.select(); }
    }
    if (e.key === 'Escape' && active.tagName === 'INPUT') active.blur();
  });

  var multis = document.querySelectorAll('.multi-select');
  if (multis.length) {
    multis.forEach(function (det) {
      det.addEventListener('toggle', function () {
        if (!det.open) return;
        multis.forEach(function (other) {
          if (other !== det && other.open) other.open = false;
        });
      });
    });
    document.addEventListener('click', function (e) {
      multis.forEach(function (det) {
        if (det.open && !det.contains(e.target)) det.open = false;
      });
    });
  }

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el || el.type !== 'checkbox' || !el.matches('.multi-panel input[name=scope]')) return;
    var det = el.closest('details.multi-select');
    if (!det) return;
    var names = [];
    det.querySelectorAll('input[type=checkbox]:checked').forEach(function (i) {
      names.push(i.dataset.name || i.value);
    });
    var summary = det.querySelector('.multi-summary-text') || det.querySelector('summary');
    if (summary) summary.textContent = (det.dataset.label || '') + (names.length ? names.join('、') : '全部');
  });

  document.querySelectorAll('.header-search').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      var box = form.querySelector('input[name=q]');
      if (box && !box.value.trim()) {
        e.preventDefault();
        location.assign((document.body.dataset.base || '') + '/search');
      }
    });
  });

  var tocHandler = null;
  var tocHashHandler = null;

  function initToc() {
    var hash = location.hash;
    if (hash && hash.indexOf('#a') === 0) {
      var el = document.querySelector(hash);
      if (el) {
        el.style.background = 'var(--accent-bg)';
        el.style.borderRadius = '6px';
      }
    }

    var panel = document.querySelector('.toc-panel');
    var tree = document.querySelector('.section-tree');

    var narrow = window.matchMedia && window.matchMedia('(max-width: 960px)').matches;

    document.querySelectorAll('.toc-fold').forEach(function (fold) {
      if (narrow) fold.open = false;
    });

    (function () {
      var nav = document.querySelector('.site-nav');
      if (!nav) return;
      var active = nav.querySelector('.nav-link.is-active');
      if (!active) return;
      var box = nav.getBoundingClientRect();
      var item = active.getBoundingClientRect();
      if (item.right > box.right - 4) nav.scrollLeft += item.right - box.right + 4;
      else if (item.left < box.left + 4) nav.scrollLeft -= box.left - item.left + 4;
    })();

    function nodeByIndex(idx) {
      if (!tree) return null;
      var nodes = tree.querySelectorAll('li[data-idx][data-count]');
      var best = null;
      for (var i = 0; i < nodes.length; i++) {
        var from = Number(nodes[i].dataset.idx);
        var count = Number(nodes[i].dataset.count);
        if (idx < from || idx >= from + count) continue;
        if (!best || count <= Number(best.dataset.count)) best = nodes[i];
      }
      return best;
    }

    function keepInPanel(node) {
      if (!panel || !node) return;
      var nr = node.getBoundingClientRect();
      var pr = panel.getBoundingClientRect();
      if (nr.top < pr.top + 8 || nr.bottom > pr.bottom - 8) {
        panel.scrollTop += nr.top - pr.top - panel.clientHeight / 2 + nr.height / 2;
      }
    }

    function syncTree(node) {
      var chain = [];
      for (var d = node.parentElement; d && d !== tree.parentElement; d = d.parentElement) {
        if (d.tagName === 'DETAILS') chain.push(d);
      }
      tree.querySelectorAll('details').forEach(function (det) {
        var want = chain.indexOf(det) !== -1 || det.dataset.keep === '1';
        if (det.open !== want) det.open = want;
      });
    }

    function reveal(idx, follow) {
      var node = nodeByIndex(idx);
      if (!node) return;
      syncTree(node);
      if (follow) keepInPanel(node);
      if (tree.dataset.at === node.dataset.idx) return;
      tree.dataset.at = node.dataset.idx;
      tree.querySelectorAll('a.is-current').forEach(function (a) { a.classList.remove('is-current'); });
      tree.querySelectorAll('a.is-on-path').forEach(function (a) { a.classList.remove('is-on-path'); });
      var link = node.querySelector('a');
      if (link) link.classList.add('is-current');
      for (var p = node.parentElement; p && p !== tree.parentElement; p = p.parentElement) {
        if (p.tagName !== 'DETAILS') continue;
        var sum = p.querySelector('summary > a');
        if (sum) sum.classList.add('is-on-path');
      }
    }

    if (tocHandler) window.removeEventListener('scroll', tocHandler);
    if (tocHashHandler) window.removeEventListener('hashchange', tocHashHandler);

    if (tree) {
      tree.addEventListener('click', function (e) {
        var sum = e.target.closest ? e.target.closest('summary') : null;
        var det = sum ? sum.parentElement : null;
        if (!det || det.tagName !== 'DETAILS') return;
        if (det.open) delete det.dataset.keep;
        else det.dataset.keep = '1';
      });

      var anchored = hash && /^#a[\w-]+$/.test(hash) ? document.getElementById(hash.slice(1)) : null;
      if (anchored && anchored.dataset.idx !== undefined) {
        reveal(Number(anchored.dataset.idx), true);
      } else {
        keepInPanel(tree.querySelector('a.is-current'));
      }

      tocHashHandler = function () {
        var h = location.hash;
        if (!h || h.indexOf('#a') !== 0) return;
        var t = document.getElementById(h.slice(1));
        if (t && t.dataset.idx !== undefined) reveal(Number(t.dataset.idx), true);
      };
      window.addEventListener('hashchange', tocHashHandler);

      var probes = document.querySelectorAll('.toc-article[data-idx]');
      if (probes.length) {
        var ticking = false;
        var spy = function () {
          ticking = false;
          var best = probes[0];
          for (var i = 0; i < probes.length; i++) {
            if (probes[i].getBoundingClientRect().top <= 120) best = probes[i];
            else break;
          }
          reveal(Number(best.dataset.idx), true);
        };
        tocHandler = function () {
          if (!ticking) {
            ticking = true;
            requestAnimationFrame(spy);
          }
        };
        window.addEventListener('scroll', tocHandler, { passive: true });
      }
    }
  }

  initToc();
  window.addEventListener('dsh:rendered', initToc);
})();
