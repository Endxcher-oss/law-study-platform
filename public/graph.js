/**
 * 条文关系图谱：读取服务端内联的图数据，画成静态 SVG，可拖动、滚轮缩放、复位。
 * 节点链接在新标签页打开；不产生任何动画。
 */
(function () {
  var NS = 'http://www.w3.org/2000/svg';

  function setup() {
    var dialog = document.querySelector('.graph-dialog');
    if (!dialog || dialog.__graphReady) return;
    var dataEl = dialog.querySelector('.graph-data');
    var openBtn = document.querySelector('[data-graph-open]');
    if (!dataEl || !openBtn || typeof dialog.showModal !== 'function') return;

    var graph;
    try {
      graph = JSON.parse(dataEl.textContent || '{}');
    } catch (err) {
      return;
    }
    if (!graph || !Array.isArray(graph.nodes) || !graph.nodes.length) return;

    dialog.__graphReady = true;
    var stage = dialog.querySelector('.graph-stage');
    var svg = dialog.querySelector('.graph-svg');
    var resetBtn = dialog.querySelector('[data-graph-reset]');
    var closeBtn = dialog.querySelector('[data-graph-close]');

    var center = graph.nodes.filter(function (n) { return n.center; })[0] || graph.nodes[0];
    var others = graph.nodes.filter(function (n) { return n !== center; });
    var R = Math.min(420, Math.max(160, 55 * Math.sqrt(others.length)));
    var place = new Map();
    place.set(center.id, { x: 0, y: 0 });
    others.forEach(function (node, i) {
      var angle = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, others.length);
      place.set(node.id, { x: Math.cos(angle) * R, y: Math.sin(angle) * R });
    });

    var padX = 170;
    var padY = 110;
    var initial = { x: -R - padX, y: -R - padY, w: 2 * (R + padX), h: 2 * (R + padY) };
    var box = { x: initial.x, y: initial.y, w: initial.w, h: initial.h };

    function nodeHref(node) {
      if (window.__DSH_PORTABLE) return '#' + node.href;
      var base = (document.body && document.body.dataset && document.body.dataset.base) || '';
      return base + node.href;
    }

    function el(name, attrs) {
      var node = document.createElementNS(NS, name);
      Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, String(attrs[k])); });
      return node;
    }

    function shortLaw(text) {
      var s = String(text || '');
      return s.length > 12 ? s.slice(0, 12) + '…' : s;
    }

    function draw() {
      while (svg.firstChild) svg.removeChild(svg.firstChild);

      var edgeLayer = el('g', { class: 'graph-edges' });
      graph.edges.forEach(function (pair) {
        var a = place.get(pair[0]);
        var b = place.get(pair[1]);
        if (!a || !b) return;
        edgeLayer.appendChild(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
      });
      svg.appendChild(edgeLayer);

      others.forEach(function (node) {
        var p = place.get(node.id);
        var group = el('g', { class: 'graph-node is-' + (node.kind === 'case' ? 'case' : 'article') });
        var link = el('a', { href: nodeHref(node), target: '_blank', rel: 'noopener', 'aria-label': node.law + ' ' + node.number });
        if (node.kind === 'case') {
          link.appendChild(el('rect', { x: p.x - 22, y: p.y - 18, width: 44, height: 36, rx: 8 }));
        } else {
          link.appendChild(el('circle', { cx: p.x, cy: p.y, r: 22 }));
        }
        var title = el('title', {});
        title.textContent = node.title ? node.title + ' · ' + node.law + ' ' + node.number : node.law + ' ' + node.number;
        link.appendChild(title);
        var side = Math.abs(p.x) < R * 0.35 ? 'below' : p.x > 0 ? 'right' : 'left';
        var lx = side === 'below' ? p.x : p.x + (side === 'right' ? 30 : -30);
        var ly = side === 'below' ? p.y + 44 : p.y - 4;
        var anchor = side === 'right' ? 'start' : side === 'left' ? 'end' : 'middle';
        var law = el('text', { x: lx, y: ly, 'text-anchor': anchor, class: 'graph-law' });
        law.textContent = shortLaw(node.law);
        var num = el('text', { x: lx, y: ly + 16, 'text-anchor': anchor, class: 'graph-num' });
        num.textContent = String(node.number || '');
        group.appendChild(link);
        group.appendChild(law);
        group.appendChild(num);
        svg.appendChild(group);
      });

      var g = el('g', { class: 'graph-node is-center' });
      var inner = el('a', { href: nodeHref(center), target: '_blank', rel: 'noopener', 'aria-label': center.law + ' ' + center.number });
      inner.appendChild(el('circle', { cx: 0, cy: 0, r: 27 }));
      var centerTitle = el('title', {});
      centerTitle.textContent = center.law + ' ' + center.number;
      inner.appendChild(centerTitle);
      g.appendChild(inner);
      var law = el('text', { x: 0, y: 46, 'text-anchor': 'middle', class: 'graph-law' });
      law.textContent = shortLaw(center.law);
      var num = el('text', { x: 0, y: 62, 'text-anchor': 'middle', class: 'graph-num' });
      num.textContent = String(center.number || '');
      g.appendChild(law);
      g.appendChild(num);
      svg.appendChild(g);

      if (!others.length) {
        var empty = el('text', { x: 0, y: 96, 'text-anchor': 'middle', class: 'graph-empty' });
        empty.textContent = '暂无关联关系';
        svg.appendChild(empty);
      }
    }

    function apply() {
      svg.setAttribute('viewBox', box.x + ' ' + box.y + ' ' + box.w + ' ' + box.h);
    }

    function point(evt) {
      var pt = svg.createSVGPoint();
      pt.x = evt.clientX;
      pt.y = evt.clientY;
      return pt.matrixTransform(svg.getScreenCTM().inverse());
    }

    var drag = null;
    var lastMoved = 0;

    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x;
      var dy = e.clientY - drag.y;
      lastMoved = Math.max(lastMoved, Math.abs(dx) + Math.abs(dy));
      if (lastMoved < 3) return;
      var rect = stage.getBoundingClientRect();
      box.x = drag.box.x - (dx * drag.box.w) / rect.width;
      box.y = drag.box.y - (dy * drag.box.h) / rect.height;
      apply();
    }

    function endDrag() {
      drag = null;
      stage.classList.remove('is-dragging');
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', endDrag);
      document.removeEventListener('pointercancel', endDrag);
    }

    stage.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, box: { x: box.x, y: box.y, w: box.w, h: box.h } };
      lastMoved = 0;
      stage.classList.add('is-dragging');
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', endDrag);
      document.addEventListener('pointercancel', endDrag);
    });

    stage.addEventListener('click', function (e) {
      if (lastMoved > 4) {
        e.preventDefault();
        e.stopPropagation();
      }
      lastMoved = 0;
    }, true);

    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = point(e);
      var factor = Math.pow(1.0015, -e.deltaY);
      factor = Math.min(3, Math.max(1 / 3, factor));
      var w = Math.min(initial.w * 4, Math.max(initial.w / 4, box.w / factor));
      var k = w / box.w;
      box.x = p.x - (p.x - box.x) * k;
      box.y = p.y - (p.y - box.y) * k;
      box.w = w;
      box.h = box.h * k;
      apply();
    }, { passive: false });

    resetBtn.addEventListener('click', function () {
      box = { x: initial.x, y: initial.y, w: initial.w, h: initial.h };
      apply();
    });

    closeBtn.addEventListener('click', function () {
      dialog.close();
    });

    openBtn.hidden = false;
    openBtn.addEventListener('click', function () {
      draw();
      apply();
      dialog.showModal();
    });
  }

  function boot() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
    else setup();
  }

  window.addEventListener('dsh:rendered', setup);
  boot();
})();
