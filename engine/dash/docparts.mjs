// META-UX-BUILD S3 (REPORT s.2, "Docs = the one reader"): the Docs file list = the project's own docs (project.json "docs") + every
// file the instruction scan finds, grouped by who loads it; each group capped (subviews.mjs capList) with its full count. A file is
// its own part (GET /api/docs?part=file&file=<key>, through ui.mjs loadParts); each scan finding sits beside its paragraph / line.
// The list and the findings come from the ONE instruction scan (server insCache); nothing here reads a file. Pure: the browser loads it.
import { capList, SUB_CAP } from './subviews.mjs';

/** [id, label] in the order the list shows them: who loads the file; session, on-read and on-demand are the three homes (PLAN-HOMES s.2) */
export const DOC_GROUPS = [['session', 'Every run loads'], ['checkin', 'Check-ins read'], ['chat', 'The chat reads'], ['role', 'Roles load'],
  ['on-read', 'In a folder: a run gets it when it reads there'], ['on-demand', 'On demand: notes and files a run opens'], ['memory', 'Memory · the index and its topic files'], ['skills', 'Skills'], ['source', 'Sources (they generate files above)'],
  ['project', 'Project docs']];
const fwd = s => String(s ?? '').replace(/\\/g, '/').toLowerCase();
/** a project doc's key (its index in project.json "docs"); a scan file's key is its row id */
export const docKey = i => `doc-${i}`;

/** the group of one scan row: memory + its topic files, skills + their sources, else its load class */
export function groupOf(r) {
  if (r.kind === 'memory' || r.kind === 'memory-topic') return 'memory';
  if (r.kind === 'skill' || r.kind === 'skill-source') return 'skills';
  return DOC_GROUPS.some(([k]) => k === r.load) ? r.load : 'on-demand';
}
const note = r => [r.where === 'home' ? 'user' : '', r.role ? `role ${r.role}` : '', (r.harness || []).length === 1 && r.harness[0] !== 'claude' ? r.harness[0] : ''].filter(Boolean).join(', ');

/**
 * docsList({ v (the instruction view or null while the first scan runs), docs (project docs [{ i, tab, path, exists }]), limit })
 * -> { files (every file), groups: [{ id, label, n, rows: [{ key, name, note, path, tokens, findings, exists, linked? }] }] (capped,
 * empty groups left out), memory (the gauge numbers, no topic list) }. A project doc the scan also lists shows once, in its load group.
 */
export function docsList({ v = null, docs = [], limit = SUB_CAP } = {}) {
  const scanned = new Set((v?.rows || []).map(r => fwd(r.path)));
  const perPath = new Map();
  for (const f of v?.findings || []) for (const p of new Set(f.places.filter(x => x.file).map(x => fwd(x.file)))) perPath.set(p, (perPath.get(p) || 0) + 1);
  const linked = new Map((v?.memory_map?.topics || []).map(t => [t.id, t.linked]));
  const all = new Map(DOC_GROUPS.map(([k]) => [k, []]));
  for (const r of v?.rows || []) all.get(groupOf(r)).push({ key: r.id, name: r.name, note: note(r), path: r.path, tokens: r.tokens ?? null, findings: r.findings || 0, exists: !!r.exists,
    ...(r.kind === 'memory-topic' ? { linked: linked.get(r.id) ?? 0 } : {}) });
  for (const d of docs) if (!scanned.has(fwd(d.path))) all.get('project').push({ key: docKey(d.i), name: d.tab, note: '', path: d.path, tokens: null, findings: perPath.get(fwd(d.path)) || 0, exists: !!d.exists });
  const mem = all.get('memory'); mem.sort((a, b) => (a.linked === undefined ? -1 : b.linked === undefined ? 1 : 0));   // the index first
  const groups = DOC_GROUPS.filter(([k]) => all.get(k).length).map(([id, label]) => ({ id, label, ...capList(all.get(id), limit) }));
  const m = v?.memory_map;
  return { files: [...all.values()].reduce((n, xs) => n + xs.length, 0), groups,
    memory: m ? { lines: m.lines, kb: m.kb, max_lines: m.max_lines, max_kb: m.max_kb, topics: (m.topics || []).length, orphans: (m.orphans || []).length, broken: (m.broken || []).length } : null };
}

/** the first file a wide screen opens when the URL names none: the first one that exists */
export const firstDoc = list => list.groups.flatMap(g => g.rows).find(r => r.exists)?.key ?? null;

/** the findings of one file by line (both reader modes): at = Map line -> findings (a finding's marker sits on the first line of each of its
 * places in this file: two copies of a rule in one file are two lines), lit = Map line -> findings over EVERY line of their places here
 * (line..end: what a hover or a pin lights, S3), + the whole-file ones (no place with a line here, or past the end). file = the file's path */
export function findingsByLine(findings = [], lines = Infinity, file = '') {
  const at = new Map(), lit = new Map(), whole = [], me = fwd(file), put = (m, L, f) => { if (!m.has(L)) m.set(L, []); if (!m.get(L).includes(f)) m.get(L).push(f); };
  for (const f of findings) {
    const ps = f.places.filter(p => p.file && fwd(p.file) === me && p.line >= 1 && p.line <= lines);
    for (const p of ps) { put(at, p.line, f); for (let L = p.line; L <= Math.min(p.end ?? p.line, lines); L++) put(lit, L, f); }
    if (!ps.length) whole.push(f);
  }
  return { at, lit, whole };
}

// doc-findings-view S1 (PLAN.md sec. 2): the Rendered reader is cut into LINE UNITS that cover every line of the file once, in order: a
// heading, a paragraph, one list item (its depth kept, its indent stripped: a nested item rendered alone with 4 spaces would be a code
// block), a table (its separator line too), a quote, a rule, a run of blank lines, and a fenced block as three units (its two marker
// lines each a row, the body one code unit); frontmatter is a fenced block. Cut here, in the browser, so the file part pays 0 bytes.
const RE = { fence: /^([ \t]*)(`{3,}|~{3,})(.*)$/, head: /^ {0,3}#{1,6}(?:[ \t]|$)/, rule: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  item: /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/, quote: /^ {0,3}>/, tsep: /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/ };
const indentOf = l => l.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
const blank = l => !l.trim();
/** a file's lines as the reader numbers them: a final newline ends the last line, it opens no empty one */
export const fileLines = text => { const ls = String(text ?? '').split(/\r?\n/); if (ls.length > 1 && ls.at(-1) === '') ls.pop(); return ls; };

/** lines -> [{ kind (blank | heading | para | item | quote | table | rule | mark | code), line, end, depth, lang?, indent? }] in file order */
export function lineUnits(lines) {
  const out = [], n = lines.length, open = [];   // open: the marker indents of the list items above
  const depth = (k, item) => { if (!k && !item) open.length = 0; while (open.length && open.at(-1) >= k) open.pop(); const d = open.length; if (item) open.push(k); return d; };
  const table = i => i + 1 < n && lines[i].includes('|') && lines[i + 1].includes('-') && RE.tsep.test(lines[i + 1]);
  const starts = i => RE.fence.test(lines[i]) || RE.head.test(lines[i]) || RE.rule.test(lines[i]) || RE.item.test(lines[i]) || RE.quote.test(lines[i]) || table(i);
  const put = (kind, a, b, x = {}) => out.push({ kind, line: a + 1, end: b + 1, depth: 0, ...x });
  const fenced = (a, close, lang, indent, d) => {   // marker, body, marker: the close is the first line that ends it, else the file's end
    let j = a + 1; while (j < n && !close(lines[j])) j++;
    put('mark', a, a, { depth: d }); if (j > a + 1) put('code', a + 1, j - 1, { depth: d, lang, indent }); if (j < n) put('mark', j, j, { depth: d });
    return j + 1;
  };
  let i = 0;
  if (n > 1 && lines[0].trimEnd() === '---' && lines.slice(1).some(l => /^(?:---|\.\.\.)[ \t]*$/.test(l))) i = fenced(0, l => /^(?:---|\.\.\.)[ \t]*$/.test(l), 'yaml', 0, 0);
  while (i < n) {
    const l = lines[i], k = indentOf(l), f = l.match(RE.fence);
    let j = i + 1;
    if (blank(l)) { while (j < n && blank(lines[j])) j++; put('blank', i, j - 1); i = j; continue; }
    if (f) { const c = f[2][0], len = f[2].length; i = fenced(i, x => new RegExp(`^[ \t]*${c === '`' ? '`' : '~'}{${len},}[ \t]*$`).test(x), f[3].trim().split(/\s+/)[0] || '', k, depth(k, false)); continue; }
    if (RE.head.test(l) || RE.rule.test(l)) { put(RE.head.test(l) ? 'heading' : 'rule', i, i, { depth: depth(k, false) }); i = j; continue; }
    if (table(i)) { j = i + 2; while (j < n && !blank(lines[j]) && lines[j].includes('|')) j++; put('table', i, j - 1, { depth: depth(k, false) }); i = j; continue; }
    if (RE.quote.test(l)) { while (j < n && RE.quote.test(lines[j])) j++; put('quote', i, j - 1, { depth: depth(k, false) }); i = j; continue; }
    if (k >= 4 && !open.length) { while (j < n && !blank(lines[j]) && indentOf(lines[j]) >= 4) j++; put('code', i, j - 1, { lang: '', indent: 4 }); i = j; continue; }   // an indented code block
    const item = RE.item.test(l);
    while (j < n && !blank(lines[j]) && !starts(j)) j++;
    put(item ? 'item' : 'para', i, j - 1, { depth: depth(k, item) }); i = j;
  }
  return out;
}

/** the units whose text goes through the Markdown parser (a marker line and a blank run are drawn as they are) */
export const PARSED = new Set(['heading', 'para', 'item', 'quote', 'table', 'rule', 'code']);
const strip = (l, k) => { let c = 0, x = 0; while (x < l.length && c < k && (l[x] === ' ' || l[x] === '\t')) { c += l[x] === '\t' ? 4 : 1; x++; } return l.slice(x); };
/** one unit's Markdown, rendered by itself: its first line's indent stripped (an ordered item keeps its own number); a code body in a fence
 * longer than any backtick run inside it */
export function unitSource(u, lines) {
  const ls = lines.slice(u.line - 1, u.end);
  if (u.kind !== 'code') { const k = indentOf(ls[0]); return ls.map(l => strip(l, k)).join('\n'); }
  const body = ls.map(l => strip(l, u.indent ?? 0)), fence = '`'.repeat(Math.max(3, ...body.flatMap(l => [...l.matchAll(/`+/g)].map(m => m[0].length + 1))));
  return `${fence}${u.lang ?? ''}\n${body.join('\n')}\n${fence}`;
}

/** run-length ages ([[age_days | null, count], ...], the scan's lineAges) -> one age per line */
export const expandAges = runs => (runs || []).flatMap(([a, k]) => Array(k).fill(a));

// doc-findings-view S3 (PLAN.md sec. 2 "Hover, focus, tap"): a finding's colour when its lines are lit - high = --bad-bg, medium =
// --warn-bg, the rest --soft (the bar's colour in context.css follows the same word)
export const litOf = x => ({ high: 'bad', medium: 'warn' })[x?.severity] ?? 'soft';
const LIT = ['lit', 'lit-bad', 'lit-warn', 'lit-soft'];
/** hover / focus on a finding lights every element of the open file that carries it (data-f: the ids on a row or a gutter line) with lit +
 * lit-<colour>; id null only clears. Lit by hand in the page, not drawn: a hover repaints nothing. A pin is drawn (pin, pages/docs.mjs).
 * -> the elements lit */
export function lightFind(root, id, lit = 'soft') {
  for (const el of root.querySelectorAll('.lit')) el.classList.remove(...LIT);
  if (!id) return 0;
  let n = 0; for (const el of root.querySelectorAll('[data-f]')) if (el.dataset.f.split(' ').includes(id)) { el.classList.add('lit', `lit-${LIT.includes(`lit-${lit}`) ? lit : 'soft'}`); n++; }
  return n;
}
