/* 标注落点：把文章级偏移的标注算成每一段的局部涂色区间与找不到位置的标注 id；只做纯计算，不读 DOM、不碰存储。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function resolveOne(text, segment) {
    var seg = segment || {};
    var quote = String(seg.quote == null ? '' : seg.quote);
    if (!quote || !quote.trim()) return null;
    if (typeof seg.start === 'number' && text.slice(seg.start, seg.start + quote.length) === quote) {
      return { start: seg.start, end: seg.start + quote.length };
    }
    var prefix = String(seg.prefix == null ? '' : seg.prefix);
    if (prefix) {
      var at = text.indexOf(prefix + quote);
      if (at >= 0) {
        var start = at + prefix.length;
        return { start: start, end: start + quote.length };
      }
    }
    var first = text.indexOf(quote);
    if (first >= 0) return { start: first, end: first + quote.length };
    return null;
  }

  function mergeOverlaps(spans) {
    var sorted = spans.slice().sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var merged = [];
    sorted.forEach(function (span) {
      var last = merged[merged.length - 1];
      if (last && span.start < last.end) {
        if (span.end > last.end) last.end = span.end;
        span.ids.forEach(function (id) {
          if (last.ids.indexOf(id) < 0) last.ids.push(id);
        });
        return;
      }
      merged.push({ start: span.start, end: span.end, ids: span.ids.slice() });
    });
    return merged;
  }

  function plan(paragraphs, marks) {
    var paras = (Array.isArray(paragraphs) ? paragraphs : []).map(function (p) {
      return String(p == null ? '' : p);
    });
    var text = paras.join('');
    var spans = [];
    var unresolved = [];
    (Array.isArray(marks) ? marks : []).forEach(function (mark) {
      if (!mark) return;
      var segments = mark.segments && mark.segments.length ? mark.segments : [mark];
      var hit = false;
      segments.forEach(function (segment) {
        var found = resolveOne(text, segment);
        if (!found) return;
        hit = true;
        spans.push({ start: found.start, end: found.end, ids: [mark.id] });
      });
      if (!hit) unresolved.push(mark.id);
    });
    var merged = mergeOverlaps(spans);
    var byParagraph = [];
    var lineStart = 0;
    paras.forEach(function (paragraph) {
      var lineEnd = lineStart + paragraph.length;
      var local = [];
      merged.forEach(function (span) {
        if (span.end <= lineStart || span.start >= lineEnd) return;
        local.push({
          start: Math.max(0, span.start - lineStart),
          end: Math.min(paragraph.length, span.end - lineStart),
          ids: span.ids.slice(),
        });
      });
      byParagraph.push(local);
      lineStart = lineEnd;
    });
    return { byParagraph: byParagraph, unresolved: unresolved };
  }

  function renderParagraph(text, spans) {
    var raw = String(text == null ? '' : text);
    var list = Array.isArray(spans) ? spans : [];
    var out = '';
    var pos = 0;
    list.forEach(function (span) {
      if (!span || !span.ids || !span.ids.length) return;
      var start = Math.max(0, Math.min(raw.length, Number(span.start)));
      var end = Math.max(0, Math.min(raw.length, Number(span.end)));
      if (!(end > start) || start < pos) return;
      out += esc(raw.slice(pos, start));
      out += '<mark class="user-mark" data-mark-id="' + esc(span.ids[0]) +
        '" data-mark-ids="' + esc(span.ids.join(',')) + '">' + esc(raw.slice(start, end)) + '</mark>';
      pos = end;
    });
    return out + esc(raw.slice(pos));
  }

  root.LawHighlightPlan = {
    plan: plan,
    renderParagraph: renderParagraph,
  };
})();
