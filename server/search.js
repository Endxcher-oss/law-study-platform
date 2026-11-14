/**
 * 检索层：中文二元组 + 英文词元，线性扫描打分、分面、快照高亮。
 * 为什么不用倒排索引、排序与参数口径见 docs/search.md。
 */

import { cnToInt, suffixSeq } from '../scripts/lib/cn-num.js';

const FULLWIDTH_OFFSET = 0xfee0;

export function normalizeQuery(input) {
  let s = String(input || '');
  s = s.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - FULLWIDTH_OFFSET));
  s = s.replace(/\u3000/g, ' ');
  return s.trim();
}

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const QUOTES = '"“”\'‘’';
const QUOTED = /^["“”'‘’]([^"“”'‘’]{2,})["“”'‘’]/;

function unitTerms(text) {
  const terms = new Map();
  const addTerm = (t, weight = 1) => {
    if (!t || t.length < 1) return;
    if (/^[\s的了吗呢和与及或是在有为之了]+$/.test(t)) return;
    const prev = terms.get(t);
    if (!prev || prev.weight < weight) terms.set(t, { term: t, weight });
  };

  const tokens = text.match(/[A-Za-z0-9_.\-+#]+|[\u3400-\u4dbf\u4e00-\u9fff]+|[\s\S]/g) || [];
  for (const tk of tokens) {
    if (/^[A-Za-z0-9_.\-+#]+$/.test(tk)) {
      addTerm(tk.toLowerCase(), 1.4);
    } else if (CJK.test(tk)) {
      if (tk.length === 1) addTerm(tk, 1);
      else for (let i = 0; i < tk.length - 1; i++) addTerm(tk.slice(i, i + 2), 1);
    }
  }
  return [...terms.values()];
}

function splitUnits(q) {
  const units = [];
  const isQuote = (c) => QUOTES.includes(c);
  for (let i = 0; i < q.length; ) {
    const c = q[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (isQuote(c)) {
      const m = QUOTED.exec(q.slice(i));
      if (m) {
        units.push({ text: m[1], phrase: m[1].toLowerCase(), quoted: true });
        i += m[0].length;
        continue;
      }
      i += 1;
      continue;
    }
    let j = i;
    while (j < q.length && !/\s/.test(q[j]) && !isQuote(q[j])) j += 1;
    units.push({ text: q.slice(i, j) });
    i = j;
  }
  return units;
}

function mergeTerms(list) {
  const merged = new Map();
  for (const t of list) {
    const prev = merged.get(t.term);
    if (!prev || prev.weight < t.weight) merged.set(t.term, t);
  }
  return [...merged.values()];
}

function parseQuery(input) {
  const raw = normalizeQuery(input);
  const clauses = [];
  let group = null;
  let joinNext = false;
  let pendingNot = false;
  let boolean = false;

  const close = () => {
    if (!group || !group.length) {
      group = null;
      return;
    }
    const positive = group.filter((a) => !a.negated).map((a) => a.unit);
    const negative = group.filter((a) => a.negated).map((a) => a.unit);
    clauses.push({
      positive,
      negative,
      terms: mergeTerms(positive.flatMap((u) => u.terms)),
      phrases: positive.flatMap((u) => (u.phrase ? [u.phrase] : [])),
      raw: positive.map((u) => u.text).join(' ').trim(),
    });
    group = null;
  };

  for (const u of splitUnits(raw)) {
    if (!u.quoted && u.text === 'OR') {
      boolean = true;
      close();
      joinNext = false;
      pendingNot = false;
      continue;
    }
    if (!u.quoted && u.text === 'AND') {
      boolean = true;
      joinNext = !!group;
      continue;
    }
    if (!u.quoted && u.text === 'NOT') {
      boolean = true;
      pendingNot = true;
      continue;
    }
    const unit = { text: u.text, terms: unitTerms(u.text), phrase: u.phrase || null };
    if (!unit.terms.length && !unit.phrase) {
      pendingNot = false;
      continue;
    }
    if (!group) {
      group = [];
    } else if (!joinNext && !pendingNot) {
      close();
      group = [];
    }
    group.push({ unit, negated: pendingNot });
    joinNext = false;
    pendingNot = false;
  }
  close();
  return { raw, clauses, boolean };
}

export function tokenize(query) {
  const { raw, clauses, boolean } = parseQuery(query);
  return {
    terms: mergeTerms(clauses.flatMap((c) => c.terms)),
    phrases: [...new Set(clauses.flatMap((c) => c.phrases))],
    raw,
    clauses,
    boolean,
  };
}

export function splitList(value) {
  const list = (Array.isArray(value) ? value : [value]).flatMap((v) => String(v ?? '').split(','));
  return [...new Set(list.map((v) => v.trim()).filter((v) => v && v !== 'all'))];
}

export function matchesFilters(record, opts = {}) {
  if (!record) return false;
  const scopes = opts.scopes || (opts.scope ? splitList(opts.scope) : []);
  if (scopes.length && !scopes.includes(record.division)) return false;
  if (opts.docId && record.docId !== opts.docId) return false;
  if (opts.onlyAnnotated && !record.hasAnnotation) return false;
  return true;
}

export function filterRecordIds(records, opts = {}) {
  if (!opts) return null;
  const scopes = opts.scope ? splitList(opts.scope) : [];
  if (!scopes.length && !opts.docId && !opts.onlyAnnotated) return null;
  const filter = { ...opts, scopes };
  const allowed = [];
  for (const [id, record] of records) {
    if (matchesFilters(record, filter)) allowed.push(id);
  }
  return allowed;
}

export function directHit(db, query) {
  const q = normalizeQuery(query);
  if (!q) return null;

  const idPattern = q.match(/^([a-z][a-z0-9-]*)\s*[#/\s]\s*(\d+)(?:\s*条)?$/i);
  if (idPattern && db.docs.has(idPattern[1])) {
    return { docId: idPattern[1], number: Number(idPattern[2]), seq: 0, slug: String(Number(idPattern[2])) };
  }

  const m =
    q.match(/^(.*?)\s*第\s*([0-9]+|[一二三四五六七八九十百千零〇两]+)\s*条(?:之([一二三四五六七八九十]+))?\s*$/) ||
    q.match(/^(\D+?)\s*([0-9]+)\s*条?\s*$/);
  if (!m) return null;
  const number = /^\d+$/.test(m[2]) ? Number(m[2]) : cnToInt(m[2]);
  if (!number) return null;
  const seq = m[3] ? suffixSeq(`之${m[3]}`) : 0;
  const slug = seq ? `${number}-${seq}` : String(number);
  const namePart = m[1].replace(/[《》〈〉"'“”]/g, '').trim();
  if (!namePart) return { docId: null, number, seq, slug };
  const hits = nameMatches(db, namePart);
  if (!hits.length) return null;
  const withArticle = hits.find((d) => db.getArticle(d.id, slug));
  const doc = withArticle || hits[0];
  return { docId: doc.id, number, seq, slug, suffix: m[3] || null, ambiguous: hits.length > 1 ? hits.map((d) => d.id) : null };
}

function compactName(s) {
  return normalizeQuery(s).replace(/[（(].*?[)）]/g, '').replace(/[《》〈〉\s]/g, '');
}

export function documentMatches(db, name, limit = Infinity) {
  const n = compactName(name);
  if (!n) return [];
  const score = new Map();
  const note = (id, s) => {
    const cur = score.get(id);
    if (cur === undefined || s < cur) score.set(id, s);
  };
  for (const id of db.aliasIndex?.get(n) || []) note(id, 0);
  for (const d of db.catalog) {
    const compact = compactName(d.title);
    const short = compactName(d.shortTitle);
    const aliases = (d.aliases || []).map(compactName);
    if (short === n || compact === n || aliases.includes(n)) note(d.id, 0);
    else if (short.startsWith(n) || compact.startsWith(n) || aliases.some((a) => a.startsWith(n))) note(d.id, 1);
    else if (compact.includes(n) || (short.length >= 2 && n.includes(short)) || aliases.some((a) => n.includes(a))) note(d.id, 2);
  }
  const catRank = (x) => (x.category === '宪法' ? 0 : x.category === '法律' ? 1 : x.category === '行政法规' ? 2 : 3);
  return [...score.entries()]
    .map(([id, s]) => ({ doc: db.catalogById.get(id), level: s }))
    .filter((x) => x.doc)
    .sort((a, b) => a.level - b.level || catRank(a.doc) - catRank(b.doc) || a.doc.shortTitle.length - b.doc.shortTitle.length)
    .slice(0, limit);
}

export function nameMatches(db, name) {
  return documentMatches(db, name).map((x) => x.doc);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlight(text, terms) {
  if (!text) return '';
  const list = [
    ...new Set(
      (Array.isArray(terms) ? terms : [])
        .map((t) => (typeof t === 'string' ? t : t && t.term))
        .filter((t) => t && t.length),
    ),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, 40);
  let html = escapeHtml(text);
  if (!list.length) return html;
  const re = new RegExp(list.map(escapeRe).join('|'), 'gi');
  html = html.replace(re, (m) => `\u0001${m}\u0002`);
  return html.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
}

const FIELD_WEIGHT = { title: 6, rubric: 5, annot: 4, text: 2.5 };

function countOccurrences(hay, term, cap = 6) {
  if (!hay) return 0;
  let idx = hay.indexOf(term);
  let n = 0;
  while (idx !== -1 && n < cap) {
    n += 1;
    idx = hay.indexOf(term, idx + term.length);
  }
  return n;
}

const CATEGORY_RANK = { 宪法: 0, 法律: 1, 行政法规: 2, 司法解释: 3, 指导性案例: 2 };

export function search(db, opts = {}) {
  const { q, scope = 'all', docId = null, sort = 'relevance', page = 1, pageSize = 20, onlyAnnotated = false, gazetteOnly = false } = opts;
  const { terms, raw, clauses, boolean } = tokenize(q);
  const hasQuery = clauses.length > 0;

  const namedDocs = hasQuery && !gazetteOnly && !boolean ? documentMatches(db, raw) : [];
  const exactDocs = new Set(namedDocs.filter((x) => x.level === 0).map((x) => x.doc.id));

  const scopes = gazetteOnly ? [] : splitList(scope);

  let pool = gazetteOnly ? db.corpus.filter((r) => r.kind === 'gazette') : db.corpus.filter((r) => r.kind !== 'gazette');
  const poolOpts = { docId, onlyAnnotated: !gazetteOnly && onlyAnnotated };
  if (docId || poolOpts.onlyAnnotated) pool = pool.filter((r) => matchesFilters(r, poolOpts));

  const results = [];
  let scanned = 0;
  const scanStart = performance.now();

  for (const rec of pool) {
    scanned += 1;
    if (!hasQuery) {
      results.push({ rec, score: 0, hits: [], groups: 0 });
      continue;
    }
    const fields = [
      { name: 'title', weight: FIELD_WEIGHT.title, hay: rec.titleTextLower ?? rec.titleText ?? '' },
      { name: 'rubric', weight: FIELD_WEIGHT.rubric, hay: rec.rubricTextLower ?? (rec.rubricText || '').toLowerCase() },
      { name: 'text', weight: FIELD_WEIGHT.text, hay: rec.textLower ?? rec.text ?? '' },
      { name: 'annot', weight: FIELD_WEIGHT.annot, hay: rec.annotTextLower ?? rec.annotText ?? '' },
    ];
    let score = 0;
    const matched = new Set();
    let clauseMatched = false;
    let groupHits = 0;

    for (const clause of clauses) {
      const negated = clause.negative.some(
        (unit) => unit.terms.length > 0 && unit.terms.every((t) => fields.some((f) => countOccurrences(f.hay, t.term) > 0)),
      );
      if (negated) continue;
      if (!clause.terms.length) {
        clauseMatched = true;
        continue;
      }
      const termScores = new Map();
      const unitsOk = clause.positive.every((unit) => {
        let hit = 0;
        for (const t of unit.terms) {
          if (!termScores.has(t.term)) {
            let s = 0;
            for (const f of fields) {
              const n = countOccurrences(f.hay, t.term);
              if (n) s += (1 + Math.log2(n)) * f.weight * t.weight;
            }
            termScores.set(t.term, s);
          }
          if (termScores.get(t.term) > 0) hit += 1;
        }
        const need = unit.terms.length <= 2 ? unit.terms.length : Math.ceil(unit.terms.length * 0.6);
        return hit >= need;
      });
      if (!unitsOk) continue;

      const clauseHits = [...termScores].filter(([, s]) => s > 0).map(([term]) => term);
      for (const h of clauseHits) matched.add(h);

      let clauseScore = [...termScores.values()].reduce((sum, s) => sum + s, 0);
      clauseScore *= 0.6 + 0.4 * (clauseHits.length / termScores.size);

      const lowerText = fields[2].hay;
      const lowerTitle = fields[0].hay;
      for (const p of [...clause.phrases, clause.raw.toLowerCase()].filter((x) => x && x.length >= 3)) {
        if (lowerText.includes(p)) clauseScore += 12;
        else if (lowerTitle.includes(p)) clauseScore += 20;
      }

      const numHit = clause.raw.match(/第?\s*(\d+)\s*条/);
      if (numHit && rec.displayNumber && rec.displayNumber.includes(`第${numHit[1]}条`)) clauseScore += 30;

      clauseMatched = true;
      groupHits += 1;
      score += clauseScore;
    }
    if (!clauseMatched) continue;

    results.push({ rec, score, hits: [...matched], groups: groupHits, tier: exactDocs.has(rec.docId) ? 0 : 1 });
  }
  const ms = Math.round((performance.now() - scanStart) * 10) / 10;

  const filtered = scopes.length ? results.filter((r) => matchesFilters(r.rec, { scopes })) : results;

  const cmp = {
    relevance: (a, b) => a.tier - b.tier || b.groups - a.groups || b.score - a.score || (CATEGORY_RANK[a.rec.category] ?? 9) - (CATEGORY_RANK[b.rec.category] ?? 9) || (b.rec.promulgationDate || '').localeCompare(a.rec.promulgationDate || ''),
    date_desc: (a, b) => (b.rec.promulgationDate || '').localeCompare(a.rec.promulgationDate || '') || b.score - a.score,
    date_asc: (a, b) => (a.rec.promulgationDate || 'zzz').localeCompare(b.rec.promulgationDate || 'zzz') || b.score - a.score,
    hierarchy: (a, b) => (CATEGORY_RANK[a.rec.category] ?? 9) - (CATEGORY_RANK[b.rec.category] ?? 9) || (a.rec.docShortTitle || '').localeCompare(b.rec.docShortTitle || '') || (a.rec.number - b.rec.number) || ((a.rec.seq || 0) - (b.rec.seq || 0)),
    order: (a, b) => (a.rec.docShortTitle || '').localeCompare(b.rec.docShortTitle || '') || (a.rec.number - b.rec.number) || ((a.rec.seq || 0) - (b.rec.seq || 0)),
    annot: (a, b) => (b.rec.hasAnnotation ? 1 : 0) - (a.rec.hasAnnotation ? 1 : 0) || b.score - a.score,
  }[sort] || ((a, b) => b.score - a.score);

  const sorted = filtered.sort(cmp);

  const total = sorted.length;
  const start = (page - 1) * pageSize;
  const pageItems = sorted.slice(start, start + pageSize).map((r) => ({
    ...r.rec,
    score: Math.round(r.score * 10) / 10,
    hits: r.hits,
    snippet: hasQuery ? buildSnippet(r.rec, terms.map((t) => t.term), r.hits) : null,
  }));

  const facets = { category: {} };
  for (const r of filtered) {
    facets.category[r.rec.category] = (facets.category[r.rec.category] || 0) + 1;
  }

  const docHits = docId
    ? []
    : namedDocs
        .filter((x) => x.level <= 1)
        .slice(0, 5)
        .map(({ doc, level }) => ({
          id: doc.id,
          title: doc.title,
          shortTitle: doc.shortTitle,
          category: doc.category,
          division: doc.division,
          articleCount: doc.articleCount,
          promulgationDate: doc.promulgationDate,
          level,
        }));

  return { query: raw, terms: terms.map((t) => t.term), total, page, pageSize, scanned, ms, items: pageItems, facets, docHits, sort, scope: scopes, docId, onlyAnnotated, gazetteOnly };
}

function buildSnippet(rec, terms, matched) {
  const candidates = [
    { field: 'text', hay: rec.text, weight: 2.5 },
    { field: 'title', hay: rec.titleText, weight: 1.5 },
    { field: 'rubric', hay: rec.rubricText, weight: 5 },
    { field: 'annot', hay: rec.annotText, weight: 4 },
  ].filter((c) => c.hay);

  let best = null;
  for (const c of candidates) {
    let occ = 0;
    let covered = 0;
    for (const t of terms) {
      const n = countOccurrences(c.hay, t, 4);
      if (n) covered += 1;
      occ += n;
    }
    if (!occ) continue;
    const score = covered * c.weight + Math.min(occ, 4) * 0.5;
    if (!best || score > best.score) best = { ...c, score, occ };
  }
  if (!best) return { field: null, html: escapeHtml((rec.text || '').slice(0, 160)), truncated: (rec.text || '').length > 160 };

  const hay = best.hay;
  const sortedTerms = [...terms].sort((a, b) => b.length - a.length);
  let pos = -1;
  let used = '';
  for (const t of sortedTerms) {
    const i = hay.indexOf(t);
    if (i !== -1) {
      pos = i;
      used = t;
      break;
    }
  }
  if (pos === -1) return { field: best.field, html: escapeHtml(hay.slice(0, 160)), truncated: hay.length > 160 };

  const before = 60;
  const after = 130;
  const start = Math.max(0, pos - before);
  const end = Math.min(hay.length, pos + after);
  let slice = hay.slice(start, end);
  const html = `${start > 0 ? '…' : ''}${highlight(slice, terms)}${end < hay.length ? '…' : ''}`;
  return { field: best.field, html, truncated: start > 0 || end < hay.length, matchedTerm: used };
}

export function suggest(db, q, limit = 8) {
  const nq = normalizeQuery(q);
  if (!nq) return { docs: [], articles: [] };

  const dir = directHit(db, nq);
  const docs = nameMatches(db, nq).slice(0, limit).map((d) => ({
    id: d.id,
    title: d.title,
    shortTitle: d.shortTitle,
    category: d.category,
    division: d.division,
    articleCount: d.articleCount,
  }));

  const res = search(db, { q: nq, pageSize: limit });
  const articles = res.items.slice(0, limit).map((r) => ({
    docId: r.docId,
    articleId: r.id,
    slug: r.slug,
    docShortTitle: r.docShortTitle,
    displayNumber: r.displayNumber,
    snippet: r.snippet ? r.snippet.html.replace(/<[^>]+>/g, '') : (r.text || '').slice(0, 80),
    kind: r.kind,
  }));

  return { direct: dir, docs, articles, total: res.total };
}
