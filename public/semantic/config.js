/**
 * 语义召回的产品口径：相似度下限。标定与验收见 docs/rag-plan.md 与 test/semantic-floor.test.js。
 */

export const SEMANTIC_MIN_SCORE = 0.55;

export function aboveFloor(rows) {
  return rows.filter((row) => row.score >= SEMANTIC_MIN_SCORE);
}
