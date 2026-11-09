/**
 * RRF 融合：BM25 top 50 与语义 top 50 按 1/(k+rank) 累加，k=60。
 * 排序与兜底规则见 docs/architecture.md。
 */

export function fuse(bm25Ids, semanticIds, options = {}) {
  const k = options.k || 60;
  const bm25Rank = new Map();
  bm25Ids.forEach((id, index) => {
    if (!bm25Rank.has(id)) bm25Rank.set(id, index + 1);
  });
  const semanticRank = new Map();
  semanticIds.forEach((id, index) => {
    if (!semanticRank.has(id)) semanticRank.set(id, index + 1);
  });
  const ids = new Set([...bm25Rank.keys(), ...semanticRank.keys()]);
  const rows = [];
  for (const id of ids) {
    const b = bm25Rank.get(id) || Infinity;
    const s = semanticRank.get(id) || Infinity;
    const score = (b === Infinity ? 0 : 1 / (k + b)) + (s === Infinity ? 0 : 1 / (k + s));
    rows.push({ id, score, bm25Rank: b, semanticRank: s });
  }
  rows.sort(
    (a, b) =>
      b.score - a.score ||
      (a.bm25Rank === b.bm25Rank ? 0 : a.bm25Rank < b.bm25Rank ? -1 : 1) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return { order: rows.map((row) => row.id), rows };
}
