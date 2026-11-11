/* 条文标注存储：读写本地标注记录、按条文汇总、清理残缺记录并在变更时通知订阅者；存储键 law-study-platform.marks.v1 与记录字段保持不变，页面装配见 public/marks.js。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var KEY = 'law-study-platform.marks.v1';

  function emptyStore() {
    return { version: 1, marks: {} };
  }

  function parseStore(raw) {
    if (!raw) return emptyStore();
    try {
      var data = JSON.parse(raw);
      if (data && data.marks && typeof data.marks === 'object') return data;
    } catch (err) {
      return emptyStore();
    }
    return emptyStore();
  }

  function marksOf(state) {
    return state && state.marks && typeof state.marks === 'object' ? state.marks : {};
  }

  function articleKey(mark) {
    return mark.articleId || (mark.docId + ':' + mark.number);
  }

  function sortSummary(rows, mode) {
    var list = rows.slice();
    list.sort(function (a, b) {
      if (mode === 'recent') {
        if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
        return b.count - a.count || String(a.law).localeCompare(String(b.law), 'zh');
      }
      return b.count - a.count || String(a.law).localeCompare(String(b.law), 'zh') || String(a.number).localeCompare(String(b.number), 'zh');
    });
    return list;
  }

  function localAdapter(target) {
    var host = target || root;
    return {
      read: function () {
        try {
          return host.localStorage && host.localStorage.getItem(KEY);
        } catch (err) {
          return null;
        }
      },
      write: function (raw) {
        try {
          host.localStorage.setItem(KEY, raw);
        } catch (err) {
          return;
        }
      },
      onExternalChange: function (listener) {
        host.addEventListener('storage', function (event) {
          if (event && event.key && event.key !== KEY) return;
          listener();
        });
      },
    };
  }

  function create(adapter) {
    var state = parseStore(adapter.read());
    var listeners = [];

    function persist() {
      adapter.write(JSON.stringify(state));
    }

    function notify(marks) {
      var ids = [];
      var seen = {};
      marks.forEach(function (mark) {
        if (!mark || typeof mark !== 'object') return;
        var id = articleKey(mark);
        if (seen[id]) return;
        seen[id] = true;
        ids.push(id);
      });
      if (!ids.length) return;
      listeners.slice().forEach(function (listener) {
        try {
          listener(ids.slice());
        } catch (err) {
          return;
        }
      });
    }

    function externalChange() {
      var previous = marksOf(state);
      var before = {};
      Object.keys(previous).forEach(function (id) { before[id] = previous[id]; });
      state = parseStore(adapter.read());
      var after = marksOf(state);
      var changed = [];
      var seen = {};
      Object.keys(before).concat(Object.keys(after)).forEach(function (id) {
        if (seen[id]) return;
        seen[id] = true;
        if (JSON.stringify(before[id]) === JSON.stringify(after[id])) return;
        if (before[id]) changed.push(before[id]);
        if (after[id]) changed.push(after[id]);
      });
      notify(changed);
    }

    if (adapter && typeof adapter.onExternalChange === 'function') adapter.onExternalChange(externalChange);

    function all() {
      var marks = marksOf(state);
      return Object.keys(marks)
        .map(function (id) { return marks[id]; })
        .filter(function (mark) { return mark && typeof mark === 'object'; });
    }

    function byArticle(articleId) {
      return all().filter(function (mark) { return mark.articleId === articleId; });
    }

    function put(mark) {
      marksOf(state)[mark.id] = mark;
      persist();
      notify([mark]);
      return mark;
    }

    function remove(id) {
      var marks = marksOf(state);
      var mark = marks[id];
      if (!mark) return false;
      delete marks[id];
      persist();
      notify([mark]);
      return true;
    }

    function subscribe(listener) {
      listeners.push(listener);
      return function () {
        var index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    }

    function prune() {
      var marks = marksOf(state);
      var removed = [];
      Object.keys(marks).forEach(function (id) {
        var mark = marks[id];
        if (!mark || !mark.docId || !mark.slug) {
          removed.push(mark);
          delete marks[id];
        }
      });
      if (removed.length) {
        persist();
        notify(removed);
      }
      return removed.length;
    }

    function summary() {
      var by = {};
      all().forEach(function (mark) {
        var key = articleKey(mark);
        var row = by[key];
        if (!row) {
          row = by[key] = {
            articleId: key, docId: mark.docId, law: mark.law, number: mark.number,
            slug: mark.slug, category: mark.category, count: 0, updatedAt: 0,
          };
        } else {
          ['docId', 'law', 'number', 'slug', 'category'].forEach(function (field) {
            if (!row[field] && mark[field]) row[field] = mark[field];
          });
        }
        row.count += 1;
        row.updatedAt = Math.max(row.updatedAt, mark.updatedAt || 0);
      });
      return Object.keys(by).map(function (key) { return by[key]; });
    }

    return {
      all: all,
      byArticle: byArticle,
      put: put,
      remove: remove,
      prune: prune,
      subscribe: subscribe,
      summary: summary,
    };
  }

  root.LawMarkStore = {
    KEY: KEY,
    create: create,
    localAdapter: localAdapter,
    sortSummary: sortSummary,
  };
})();
