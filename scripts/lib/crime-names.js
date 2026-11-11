/**
 * 分则罪名对照：读取 data/taxonomy/crime-names.json，核对条旨是否与两高确定的官方罪名一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TABLE = path.join(ROOT, 'data/taxonomy/crime-names.json');

export function loadCrimeNames(file = TABLE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function checkCrimeNames(rubrics, table = loadCrimeNames()) {
  const problems = [];
  if (table.schemaVersion !== 1) problems.push(`罪名表 schemaVersion 应为 1：${table.schemaVersion}`);
  if (table.docId !== 'criminal-law') problems.push(`罪名表 docId 应为 criminal-law：${table.docId}`);
  if (!table.basisVersion) problems.push('罪名表缺少 basisVersion');
  if (!Array.isArray(table.entries)) {
    problems.push('罪名表 entries 不是数组');
    return problems;
  }

  const scoped = rubrics.filter((r) => r.docId === table.docId && Number(r.slug.split('-')[0]) >= 102);
  const rubricBySlug = new Map(scoped.map((r) => [r.slug, r]));
  const seen = new Set();

  for (const entry of table.entries) {
    const rubric = rubricBySlug.get(entry.slug);
    if (!rubric) {
      problems.push(`罪名表多出条号：${entry.slug}`);
      continue;
    }
    if (seen.has(entry.slug)) {
      problems.push(`罪名表条号重复：${entry.slug}`);
      continue;
    }
    seen.add(entry.slug);
    if (!Array.isArray(entry.names)) {
      problems.push(`罪名表 ${entry.slug} 的 names 不是数组`);
      continue;
    }
    if (entry.names.length === 0) {
      if (!String(rubric.text || '').trim()) problems.push(`${entry.slug} 没有条旨，也不是官方罪名`);
      continue;
    }
    for (const item of entry.names) {
      if (!item.name) problems.push(`罪名表 ${entry.slug} 有空的罪名`);
      if (!item.basis) problems.push(`罪名表 ${entry.slug} 的「${item.name}」缺少依据文件`);
    }
    const official = entry.names.map((item) => item.name).join('、');
    if (rubric.text !== official) {
      const label = rubric.displayNumber || entry.slug;
      problems.push(`${label} 的条旨与官方罪名不一致：条旨「${rubric.text}」，官方「${official}」`);
    }
  }

  for (const rubric of scoped) {
    if (!seen.has(rubric.slug)) problems.push(`罪名表缺少 ${rubric.displayNumber || rubric.slug}`);
  }

  return problems;
}
