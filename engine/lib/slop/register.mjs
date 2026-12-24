// SloppaChoppa 2 S7 (SPEC 4.5, 4.7) + doc-findings-view H1 (PLAN-HOMES s.2): the rule register - one row per rule of a project's rule
// files (CLAUDE.md, AGENTS.md, its rules/ files, standing owner rulings), each with a class (how it is checked) and its guarantor (the
// check that stops a breach: { kind: slop | hook | test | ci, ids }), as data in <project folder>/rules/slop/register.json. A row's
// `source` is its home: the file the rule is written in; `sources` are globs. This module loads it (the old form, `home` + `checks`, is
// refused with the command that migrates it), splits a rule file into sentences, follows a moved sentence to its new file, counts the
// drift on the tree clock (the daily report), finds a new rule sentence with no row on a diff (K26, a WARN: say how it is checked) and
// lists the deferrals whose cited record is done (K22's resolver over the tree: daily.mjs), each with its fixer brief. check.mjs and
// rules.mjs import this module (K26's detector, the ledger), so it imports nothing of either.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../atomic.mjs';
import { readText } from '../fsnap.mjs';
import { globToRe } from '../dlvgit.mjs';

export const REG_CLASSES = ['mechanical', 'proxy', 'voice', 'unchecked'], GUARANTOR_KINDS = ['slop', 'hook', 'test', 'ci'];
export const MIGRATE_REGISTER = 'norn migrate --register';
export const registerFile = projectDir => path.join(projectDir, 'rules', 'slop', 'register.json');
const matchAny = (globs, f) => globs.some(g => globToRe(g).test(f));
/** a file a suite runs, by the name its runner looks for (x.test.mjs, test_x.py, x_test.go, XTest.java): the only one a scan takes for the test of a rule that
 *  names it. A conftest.py or a helper beside the tests holds no test; one that does guard a rule is named in its row, with how */
export const suiteFile = f => /[^/][._]test\.\w+$|(?:^|\/)test_[^/]+\.\w+$|[a-z0-9]Tests?\.\w+$/.test(f);

/** a row's guarantor is fine: absent, or { kind, ids: [string] } (ids empty = the kind it needs, none yet) */
const badGuarantor = g => g !== undefined && (!g || !GUARANTOR_KINDS.includes(g.kind) || !Array.isArray(g.ids) || g.ids.some(x => typeof x !== 'string' || !x.trim()));
/** the project's register, checked: { sources: { repo, project }, prose: { source: [quote] }, rows } | null (none yet). sources.repo
 * are globs from the repo's top, sources.project from the project folder; a row's source is one file they match; prose quotes the
 * sentences that state no rule (no row needed). A row of the old form (home / checks) throws, naming the migration */
export function loadRegister(projectDir) {
  const t = projectDir ? readText(registerFile(projectDir)) : null;
  if (t === null) return null;
  const r = JSON.parse(t), sources = { repo: r.sources?.repo || [], project: r.sources?.project || [] }, all = [...sources.repo, ...sources.project], ids = new Set();
  for (const w of r.rows || []) {
    if ('home' in w || 'checks' in w) throw new Error(`register.json ${w.id || '?'}: the old form (home + checks; guarantor replaces them): run ${MIGRATE_REGISTER} --project <name>`);
    const bad = !w.id || ids.has(w.id) ? 'a unique id' : typeof w.source !== 'string' || !matchAny(all, w.source) ? 'a source matched by sources' : typeof w.text !== 'string' || !w.text.trim() ? 'a quoted text'
      : !REG_CLASSES.includes(w.class) ? `a class (${REG_CLASSES.join(' | ')})` : badGuarantor(w.guarantor) ? `a guarantor { kind: ${GUARANTOR_KINDS.join(' | ')}, ids: [..] } or none` : null;
    if (bad) throw new Error(`register.json ${w.id || '?'}: a row needs ${bad}`);
    ids.add(w.id);
  }
  const stray = Object.keys(r.prose || {}).filter(s => !matchAny(all, s));
  if (stray.length) throw new Error(`register.json: prose of a source not matched by sources (${stray.join(', ')})`);
  return { sources, prose: r.prose || {}, rows: r.rows || [] };
}
/** the files of the register's sources: repo / project are the files to pick from (paths from the repo's top / the project folder) */
export const sourceFiles = (reg, { repo = [], project = [] }) => ({ repo: repo.filter(f => matchAny(reg.sources.repo, f)), project: project.filter(f => matchAny(reg.sources.project, f)) });
/** the files under a folder, '/'-separated from it (the project sources; a project folder is small) */
export function filesUnder(dir) {
  const out = [], walk = rel => { let es; try { es = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { /* a folder that cannot be read (absent project folder, removed mid-walk) adds no files: its sources are simply not there */ return; } for (const e of es) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') walk(r); } else out.push(r); } };
  walk('');
  return out;
}

const norm = s => s.replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
const ITEM = /^\s*(?:[-*+]|\d+\.|[a-z]\.|[ivx]+\.)\s+/, SPLIT = /(?<=[.!?])\s+(?=[A-Z`"'(*[])/g;
/** the sentences of a rule file: [{ line, text }]. A list item or a blank line starts a block; headings, code fences, HTML comments
 * and table rows are no rule text; a sentence needs three words */
export function sentences(text) {
  const out = [], lines = text.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, '')).split(/\r?\n/);
  let block = [], fence = false;
  const flush = () => {
    let s = '';
    const at = block.map(b => { const off = s ? s.length + 1 : 0; s += (s ? ' ' : '') + b.t; return [off, b.line]; });
    let i = 0;
    for (const m of [...s.matchAll(SPLIT), { index: s.length, 0: '' }]) {
      const t = norm(s.slice(i, m.index));
      if (/[A-Za-z]{2,}\W+\S+\W+\S+/.test(t)) out.push({ line: at.filter(([o]) => o <= i).at(-1)[1], text: t });
      i = m.index + m[0].length;
    }
    block = [];
  };
  lines.forEach((l, k) => {
    if (/^\s*(```|~~~)/.test(l)) { flush(); fence = !fence; return; }
    if (fence || !l.trim() || /^\s*(#|\|)/.test(l)) return flush();
    if (ITEM.test(l)) flush();
    block.push({ line: k + 1, t: l.replace(ITEM, '').trim() });
  });
  if (block.length) flush();
  return out;
}

/** a row's quote covers a sentence: the quote holds it, or a quote ending in "..." starts it */
export const covers = (quote, s) => { const q = norm(quote), pre = q.endsWith('...'), n = norm(s), p = pre ? norm(q.slice(0, -3)) : q; return p.includes(n) || (pre && n.startsWith(p)); };
/** the sentences of one source no row and no prose quote covers (reg null: every sentence) */
export const uncovered = (reg, source, text) => sentences(text).filter(s => ![...(reg?.rows || []).filter(w => w.source === source).map(w => w.text), ...(reg?.prose?.[source] || [])].some(q => covers(q, s.text)));
/** the first sentence of a text a row's quote covers -> { line, text } | null */
export const rowLine = (w, text) => (text == null ? null : sentences(text).find(s => covers(w.text, s.text)) || null);
const wordsOf = s => new Set(norm(s).toLowerCase().replace(/\.\.\.$/, '').match(/[a-z0-9]+/g) || []);
/** the sentence of a text nearest a quote that is gone (an edited sentence): half or more of the quote's words -> { line, text } | null */
export function draftQuote(quote, text) {
  const q = wordsOf(quote);
  let best = null;
  for (const s of text == null ? [] : sentences(text)) { const w = wordsOf(s.text); let n = 0; for (const x of q) if (w.has(x)) n++; const j = n / ((q.size + w.size - n) || 1); if (n * 2 >= q.size && (!best || j > best.j)) best = { ...s, j }; }
  return best && { line: best.line, text: best.text };
}

/**
 * A moved sentence is followed (PLAN-HOMES s.2 step 3): a row whose quote is gone from its source but covers a sentence of another
 * source text (same words, another file) -> [{ id, from, to, line }]. texts: { source: text | null }. An edited sentence is no move.
 */
export function follow(reg, texts) {
  const out = [];
  for (const w of reg.rows) {
    if (rowLine(w, texts[w.source])) continue;
    for (const [to, t] of Object.entries(texts)) { if (to === w.source) continue; const s = rowLine(w, t); if (s) { out.push({ id: w.id, from: w.source, to, line: s.line }); break; } }
  }
  return out;
}
/** writes the moves into register.json (only each moved row's source) -> the moves written; a register of the old form throws */
export function applyFollow(projectDir, moves) {
  if (!moves.length) return [];
  const f = registerFile(projectDir), r = JSON.parse(fs.readFileSync(f, 'utf8')), by = new Map(moves.map(m => [m.id, m]));
  for (const w of r.rows || []) if (by.has(w.id)) w.source = by.get(w.id).to;
  atomicWrite(f, JSON.stringify(r, null, 1) + '\n');
  return moves;
}

/**
 * The drift numbers (SPEC 4.5) of a register over its sources' texts ({ source: text | null (gone) }) and the stored checks of the week:
 * noCheck (unchecked rows + sentences with no row), the breaches per row (its slop guarantor's new findings, one per fingerprint,
 * shadow left out), the rotten rows (their quote covers no sentence of their source; each with the drafted new quote when the
 * sentence was edited); noGuarantor lists the rows that name no guarantor id, but those of class unchecked (counted there once).
 */
export function drift(reg, texts, checks = []) {
  const noRow = Object.entries(texts).flatMap(([source, t]) => (t === null ? [] : uncovered(reg, source, t).map(s => ({ source, ...s }))));
  const rotten = reg.rows.filter(w => !rowLine(w, texts[w.source])).map(w => ({ ...w, draft: draftQuote(w.text, texts[w.source]) }));
  const seen = new Map(checks.flatMap(c => (c.findings || []).filter(f => f.new !== false && !f.shadow).map(f => [f.fp, f.rule.split('/')[0]])));
  const breaches = reg.rows.filter(w => w.guarantor?.kind === 'slop' && w.guarantor.ids.length).map(w => {
    const by = {};
    for (const r of seen.values()) if (w.guarantor.ids.includes(r)) by[r] = (by[r] || 0) + 1;
    return { id: w.id, n: Object.values(by).reduce((a, b) => a + b, 0), by };
  }).filter(b => b.n);
  const unchecked = reg.rows.filter(w => w.class === 'unchecked');
  return { noCheck: unchecked.length + noRow.length, unchecked, noRow, rotten, noGuarantor: reg.rows.filter(w => w.class !== 'unchecked' && !w.guarantor?.ids.length), breaches };
}

/** the register's section of the daily report: drift's result + due (dueDeferrals) + followed (the moves written), or { error } */
export function renderDrift(d) {
  if (d.error) return [`## Rule register: ${d.error}`, ''];
  const L = [`## Rule register: rules with no check: ${d.noCheck}`, '', `${d.unchecked.length} row(s) of class unchecked, ${d.noRow.length} rule sentence(s) with no row; ${d.rotten.length} rotten row(s); ${d.noGuarantor.length} row(s) with no guarantor.`, ''];
  L.push(...(d.followed || []).map(m => `- followed: ${m.id} moved from ${m.from} to \`${m.to}:${m.line}\` (its source rewritten)`),
    ...d.noRow.map(s => `- no row: \`${s.source}:${s.line}\` ${s.text.slice(0, 160)}`), ...d.unchecked.map(w => `- unchecked: ${w.id} (${w.source}) ${w.text.slice(0, 120)}`),
    ...d.rotten.map(w => `- rotten: ${w.id} (${w.source}): its quote is no longer in its source${w.draft ? `; edited? \`${w.source}:${w.draft.line}\` ${w.draft.text.slice(0, 120)}` : ''}`), ...d.noGuarantor.map(w => `- no guarantor: ${w.id}`));
  if (d.breaches.length) L.push('', 'Breaches in 7 d:', '', ...d.breaches.map(b => `- ${b.id}: ${b.n} new (${Object.entries(b.by).map(([r, n]) => `${r} ${n}`).join(', ')})`));
  if (d.due?.length) L.push('', `Deferrals that came due: ${d.due.length}`, '', ...d.due.map(f => `- \`${f.file}:${f.line}\` ${f.ids.join(', ')}: do the deferred removal (${f.snippet.trim().slice(0, 120)})`));
  return [...L, ''];
}

/** K26's detector: the new sentences of a rule file (the rule's files + the register's repo source globs) that no row covers */
export function registerKind(rule, ctx) {
  const reg = rule.register || null, files = [...(rule.files || []), ...(reg?.sources.repo || [])], pick = ctx.entries.filter(e => e.status !== 'D' && matchAny(files, e.path));
  const side = (s, key) => pick.flatMap(e => { const t = ctx.text(s, e[key]); return t === null ? [] : uncovered(reg, e.path, t).map(x => ({ file: e.path, line: x.line, msg: rule.title, snippet: x.text })); });
  return { head: side('head', 'path'), base: side('base', 'old') };
}
