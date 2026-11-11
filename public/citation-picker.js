/* 引用选择器：管理引用搜索的打开、查询、候选与当前项，并按序号丢弃过期响应；面板 DOM、光标与插入由编辑器负责。 */

(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  function create(opts) {
    var options = opts || {};
    var search = typeof options.search === 'function' ? options.search : null;
    var onChange = typeof options.onChange === 'function' ? options.onChange : null;
    var open = false;
    var query = '';
    var items = [];
    var index = -1;
    var seq = 0;

    function state() {
      return { open: open, query: query, items: items.slice(), index: index };
    }

    function notify() {
      if (onChange) onChange(state());
    }

    function openPicker() {
      open = true;
      query = '';
      items = [];
      index = -1;
      seq += 1;
      notify();
    }

    function close() {
      open = false;
      query = '';
      items = [];
      index = -1;
      seq += 1;
      notify();
    }

    function queryResults(data) {
      if (!data || !data.articles) return [];
      return data.articles.filter(function (item) {
        return item && item.kind === 'article' && item.slug;
      });
    }

    function run(q) {
      var text = String(q == null ? '' : q).trim();
      query = text;
      seq += 1;
      var mine = seq;
      if (!text || !search) {
        items = [];
        index = -1;
        notify();
        return;
      }
      var settle = function (data) {
        if (mine !== seq || !open) return;
        items = queryResults(data);
        index = items.length ? 0 : -1;
        notify();
      };
      var out;
      try {
        out = search(text);
      } catch (err) {
        settle(null);
        return;
      }
      if (out && typeof out.then === 'function') {
        out.then(settle, function () { settle(null); });
      } else {
        settle(out);
      }
    }

    function setIndex(next) {
      if (!items.length) return;
      var value = typeof next === 'number' && isFinite(next) ? Math.floor(next) : 0;
      index = ((value % items.length) + items.length) % items.length;
      notify();
    }

    function current() {
      return index >= 0 && index < items.length ? items[index] : null;
    }

    return {
      open: openPicker,
      close: close,
      query: run,
      setIndex: setIndex,
      current: current,
      items: function () { return items.slice(); },
      index: function () { return index; },
      isOpen: function () { return open; },
      state: state,
    };
  }

  root.LawCitationPicker = {
    create: create,
  };
})();
