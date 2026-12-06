// SloppaChoppa 2 S4 (SPEC 4.1 growth, 4.4 U1 / U2): growth and structure numbers, by code. The size line of a branch (net lines by
// area, tests apart: git numstat + loc.mjs classes); the function and file ratchets, in SHADOW (recorded, never held: the replay
// over the last merged branches sets their level); one point per landing on main; hotspots (commits in 30 days x the file's
// complexity sum); fan-in and fan-out over the code graph (codegraph.mjs, every graph language). The function numbers come from ESLint's own size rules run
// with every threshold at zero (one more ESLint pass over the touched files, the lint run's tool): each function reports its number
// and the message carries it. JS only today: ruff's and clippy's numbers are a follow-up.
import { gitRun, blobs, diffEntries } from './check.mjs';
import { areaOf, landings, num, delta } from './loc.mjs';
import { classOf } from './classes.mjs';
import { parseEslint } from './tools.mjs';
import { classify, maskClasses, lineText, isJs } from './scan.mjs';
import { graphAt, fans } from '../codegraph.mjs';

/** SPEC 4.1 b / c: the function caps, the file ratchet, the branch's WARN (growth.branch_warn); S4's replay proposes their levels */
export const CAPS = { complexity: 20, lines: 80, depth: 4, params: 6 };
export const FILE_CAP = { lines: 1500, grew: 20 };
export const BRANCH_WARN = 600;
export const FAN_OUT = 15;
const METRIC = { complexity: 'complexity', 'max-lines-per-function': 'lines', 'max-depth': 'depth', 'max-params': 'params', 'max-statements': 'statements' };
/** the ONE measure run: ESLint core size rules at zero, no repo config (the numbers are Choppa's, not the repo's gate) */
export const MEASURE_RUN = { id: 'measure', kind: 'lint', tool: 'eslint', config: null, rules: Object.fromEntries(Object.keys(METRIC).map(r => [r, ['error', r === 'max-lines-per-function' ? { max: 0 } : 0]])) };   // its number form is >= 1
const sign = n => `${n >= 0 ? '+' : ''}${num(n)}`;

// ---------- the numbers of one file ----------
// the name ESLint gives ("Function 'foo'", "Method 'm'"), else the binding left of an anonymous one (`const bar = (p) =>`)
const nameOf = (x, text) => /'([^']+)'/.exec(x.msg)?.[1] || /([\w$]+)\s*[:=]\s*(?:async\s*)?(?:function\b\s*\*?\s*)?$/.exec(lineText(text, x.line).slice(0, x.column - 1))?.[1] || '(anonymous)';
// the lines of the block that starts at a statement (its first `{` before the function's end, to the matching `}`), on code only
function blockSpan(code, line, column, end) {
  const starts = [0]; for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1);
  const lineOf = i => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= i) lo = m; else hi = m - 1; } return lo + 1; };
  const open = code.indexOf('{', (starts[line - 1] ?? 0) + column - 1);
  if (open < 0 || lineOf(open) > end) return [line, line];
  for (let i = open, d = 0; i < code.length; i++) { if (code[i] === '{') d++; else if (code[i] === '}' && --d === 0) return [line, lineOf(i)]; }
  return [line, end];
}
// a function's own lines: the lines of [line, end] that hold code (sum[i]: those among lines 1..i) and that no function nested in it
// covers (fns sorted by start: the ones after `k` that start before its end). A comment or blank line is not counted: the comment that
// heads a nested function sits in its parent's span, and a module closure grew by it whenever a commented function was added inside.
function ownLines(fns, k, sum) {
  const f = fns[k], n = sum.length - 1, count = (a, b) => sum[Math.min(b, n)] - sum[Math.min(a - 1, n)];
  let own = count(f.line, f.end), to = 0;
  for (let i = k + 1; i < fns.length && fns[i].line <= f.end; i++) {
    const g = fns[i];
    if (g.end <= f.end && g.end > to) { own -= count(Math.max(g.line, to + 1), g.end); to = g.end; }   // sorted by start: each line once
  }
  return own;
}
/**
 * One file's ESLint messages of the measure run (parseEslint's shape) -> [{ name, key (name#n: the nth of that name, an id within this
 * side only: the ratchet pairs base and head by `partners`, not by key), line, end, span (ESLint's lines: brace to brace), complexity,
 * lines (its own: the code lines of the span less those of the functions nested in it, which are theirs; else a module's outer
 * closure is measured as one function), depth, params, statements, extract: [a, b] (the largest nested block: the extraction candidate) }]
 */
export function functionsOf(xs, text = '') {
  const by = new Map(), depth = [];
  for (const x of xs) {
    const k = METRIC[x.rule] === 'lines' ? 'span' : METRIC[x.rule];
    if (k === 'depth') { depth.push(x); continue; }
    if (!k) continue;
    const at = `${x.line}:${x.column}`, f = by.get(at) || by.set(at, { name: nameOf(x, text), line: x.line, column: x.column, complexity: 0, span: 0, depth: 0, params: 0, statements: 0, blocks: [] }).get(at);
    f[k] = Number(/(?:of |\()(\d+)\)?\. Maximum/.exec(x.msg)?.[1] || 0);
  }
  const fns = [...by.values()].sort((a, b) => a.line - b.line || a.column - b.column), seen = {}, cls = classify(text), code = maskClasses(text, ['code'], cls);
  for (const f of fns) { f.end = f.line + Math.max(f.span, 1) - 1; f.key = `${f.name}#${(seen[f.name] = (seen[f.name] || 0) + 1)}`; }
  const sum = [0]; for (const l of maskClasses(text, ['code', 'string', 'quote'], cls).split('\n')) sum.push(sum.at(-1) + (/\S/.test(l) ? 1 : 0));
  fns.forEach((f, k) => { f.lines = ownLines(fns, k, sum); });
  // max-depth counts per function: a block belongs to the innermost function around it
  for (const x of depth) {
    const f = fns.filter(g => g.line <= x.line && x.line <= g.end).sort((a, b) => (a.end - a.line) - (b.end - b.line))[0];
    if (f) { f.depth = Math.max(f.depth, Number(/\((\d+)\)/.exec(x.msg)?.[1] || 0)); f.blocks.push(blockSpan(code, x.line, x.column, f.end)); }
  }
  return fns.map(({ blocks, column, ...f }) => ({ ...f, extract: blocks.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) || a[0] - b[0])[0] || null }));
}

// ---------- the ratchets (SPEC 4.1 b, c) ----------
const excessOf = fns => fns.reduce((s, f) => s + Object.keys(CAPS).reduce((t, m) => t + Math.max(0, f[m] - CAPS[m]), 0), 0);
const codeLines = text => (text || '').split('\n').filter(l => /\S/.test(l)).length;
// the base partner of each head function (head key -> base fn), within one name: a function whose body (its own lines, trimmed) is
// unchanged pairs with itself wherever it moved; what is left pairs by the most body lines shared, then the nearest numbers (two unnamed
// functions on one dense line share a body, and their ordinals shift when one is added above), then nearest in file order. Keying
// by name#n alone paired the nth (anonymous) with whatever function now held that ordinal once one was added or removed above it.
const bodyOf = (text, f) => text.split('\n').slice(f.line - 1, f.end).map(l => l.trim());
function shared(a, b) { const n = new Map(); for (const l of b) n.set(l, (n.get(l) || 0) + 1); return a.filter(l => n.get(l) > 0 && n.set(l, n.get(l) - 1)).length; }
const gap = (a, b) => ['complexity', 'statements', 'params', 'depth', 'lines'].reduce((s, m) => s + Math.abs((a[m] || 0) - (b[m] || 0)), 0);
const sides = (fns, text) => fns.map(f => { const body = bodyOf(text, f); return { f, body, joined: body.join('\n') }; });
const byLikeness = (x, y) => y.same - x.same || y.shared - x.shared || x.gap - y.gap || x.far - y.far || x.hi - y.hi;
// bs, hs: sides() of one file, or of several (a move); keep(pair) narrows which pairs may form -> Map(head fn -> base fn)
function partners(bs, hs, keep = () => true) {
  const out = new Map(), taken = new Set(), named = xs => Map.groupBy(xs, x => x.f.name);
  const B = named(bs), H = named(hs);   // pairs never cross names, so one sort serves all; i: the order within a name
  const pairs = [...H].flatMap(([name, hx]) => (B.get(name) || []).flatMap((b, bi) => hx.map((h, hi) => ({ h, b, hi, same: +(h.joined === b.joined), shared: shared(h.body, b.body), gap: gap(h.f, b.f), far: Math.abs(hi - bi) })))).filter(keep);
  for (const p of pairs.sort(byLikeness)) if (!out.has(p.h.f) && !taken.has(p.b.f)) { out.set(p.h.f, p.b.f); taken.add(p.b.f); }
  return out;
}
/**
 * pairDiff([{ file, base: { text, fns } | null, head: { text, fns } | null (deleted) }]) -> per file { pairs: Map(head fn -> base fn),
 * gone: Set(base fn that moved to another file) }. Within each file first; then a head function left without a partner pairs with a
 * base function another file of the same diff lost (shrank or was deleted), so a moved function is not "new". Across files a pair
 * needs half the shorter body in common: same-named functions that only share a name (two `main`s, two unnamed arrows) stay apart.
 */
export function pairDiff(files) {
  const S = files.map(x => ({ b: x.base ? sides(x.base.fns, x.base.text) : [], h: x.head ? sides(x.head.fns, x.head.text) : [] })), local = S.map(s => partners(s.b, s.h));
  const kept = new Set(local.flatMap(m => [...m.values()]));   // in one file a lost base and a lone head of one name cannot both be left: across pairs never stay in a file
  const across = partners(S.flatMap(s => s.b.filter(x => !kept.has(x.f))), S.flatMap((s, k) => s.h.filter(x => !local[k].has(x.f))), p => 2 * p.shared >= Math.min(p.h.body.length, p.b.body.length));
  const moved = new Set(across.values());
  return S.map((s, k) => ({ pairs: new Map([...local[k], ...s.h.filter(x => across.has(x.f)).map(x => [x.f, across.get(x.f)])]), gone: new Set(s.b.filter(x => moved.has(x.f)).map(x => x.f)) }));
}
const metricWords = ms => Object.entries(ms).map(([m, [b, h]]) => `${m} ${b ?? 'new'} -> ${h}${CAPS[m] ? ` (cap ${CAPS[m]})` : ''}`).join(', ');
/**
 * ratchets({ file, base: { text, fns } | null (the file is new), head: { text, fns }, moves? }) -> the shadow findings
 * [{ ratchet: function | file | excess, file, line, name, metrics: { metric: [base, head] }, msg, extract?, shadow: true }]: a function over a
 * cap that grew in a metric over its cap, or newly crosses one; a file over FILE_CAP.lines that grew by more than FILE_CAP.grew; a
 * file whose summed excess over the caps grew. A helper is its own function: the excess is what sees a split that hides nothing (two
 * halves both over the cap sum to more). moves: pairDiff's for this file (a diff's moves); without, the file alone.
 * The base excess counts a function where it is at head, so a move adds to neither file.
 */
export function ratchets({ file, base, head, moves }) {
  const out = [], { fns: bfns = [], text: bt = '' } = base || {}, ht = head.text || '', hfns = head.fns || [], { pairs: bk, gone } = moves ?? pairDiff([{ file, base, head }])[0];
  for (const f of hfns) {
    const b = bk.get(f), ms = {};
    for (const m of Object.keys(CAPS)) { const bm = b ? b[m] : null; if (f[m] > CAPS[m] && !(bm > CAPS[m] && f[m] <= bm)) ms[m] = [bm, f[m]]; }   // null (new) is never over a cap
    if (!Object.keys(ms).length) continue;
    const ex = f.extract && f.extract[1] > f.extract[0] ? `; extract lines ${f.extract[0]}-${f.extract[1]} (its largest nested block)` : '';
    out.push({ ratchet: 'function', file, line: f.line, name: f.name, metrics: ms, msg: `function ${f.name} (${file}:${f.line}): ${metricWords(ms)}${ex}`, ...(ex ? { extract: f.extract } : {}), shadow: true });
  }
  const bl = codeLines(bt), hl = codeLines(ht);
  if (hl > FILE_CAP.lines && hl - bl > FILE_CAP.grew) out.push({ ratchet: 'file', file, line: 0, name: file, metrics: { lines: [bl, hl] }, msg: `file ${file}: ${num(bl)} -> ${num(hl)} code lines (over ${num(FILE_CAP.lines)}, grew by more than ${FILE_CAP.grew}): the split proposal`, shadow: true });
  const own = new Set(bfns), be = excessOf([...bfns.filter(f => !gone.has(f)), ...[...bk.values()].filter(f => !own.has(f))]), he = excessOf(hfns);
  if (he > be) out.push({ ratchet: 'excess', file, line: 0, name: file, metrics: { excess: [be, he] }, msg: `file ${file}: its summed excess over the function caps grew ${be} -> ${he}`, shadow: true });
  return out;
}

// ---------- the size line (SPEC 4.1 a) ----------
/** `git diff --numstat -z -M` text -> { code, tests, docs, config, areas: { area: net code } } (a rename counts at its new path; binaries and the apart classes not at all) */
export function sizeOfNumstat(raw) {
  const s = { code: 0, tests: 0, docs: 0, config: 0, areas: {} }, parts = raw.split('\0');
  for (let i = 0; i < parts.length - 1;) {
    const [a, d, p] = parts[i++].replace(/^\n/, '').split('\t'), f = p === '' ? (i++, parts[i++]) : p;
    if (a === '-') continue;
    const c = classOf(f), n = Number(a) - Number(d);
    if (!(c in s)) continue;
    s[c] += n;
    if (c === 'code') s.areas[areaOf(f)] = (s.areas[areaOf(f)] || 0) + n;
  }
  s.areas = Object.fromEntries(Object.entries(s.areas).filter(([, n]) => n).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]) || (x[0] < y[0] ? -1 : 1)));
  return s;
}
/** the size line: "size: code +412 net (engine/lib +300, ...), tests +80, docs +12"; WARN past `warn` net code lines */
export function sizeLine(s, { warn = BRANCH_WARN } = {}) {
  const areas = Object.entries(s.areas || {}), shown = areas.slice(0, 4).map(([a, n]) => `${a} ${sign(n)}`), rest = areas.slice(4).reduce((t, [, n]) => t + n, 0);
  const why = s.code > warn ? `past ${num(warn)} net code lines` : null;
  const parts = [`code ${sign(s.code)} net${shown.length ? ` (${shown.join(', ')}${areas.length > 4 ? `, ${sign(rest)} in ${areas.length - 4} more` : ''})` : ''}`, ...['tests', 'docs', 'config'].filter(c => s[c]).map(c => `${c} ${sign(s[c])}`)];
  return `${why ? 'WARN ' : ''}size: ${parts.join(', ')}${why ? ` - ${why}` : ''}`;
}

// ---------- one diff ----------
const measureTexts = (tool, side, texts) => {
  if (!texts.size) return new Map();
  const raw = tool(MEASURE_RUN, side, { texts }), by = new Map();
  for (const x of raw === null ? [] : parseEslint(raw)) (by.get(x.file) || by.set(x.file, []).get(x.file)).push(x);
  return by;
};
/**
 * measureDiff({ repo, base, head, tool }) -> { size, line (the size line), ratchets, error? }: the size of base..head and the
 * ratchets over its touched JS code files (both sides; a rename's base under its old path; a deleted file's base, for the functions
 * that moved out of it). A measure run that throws is said (error) and its ratchets are empty: they are shadow, so nothing passes or holds by it.
 */
export function measureDiff({ repo, base, head, tool }) {
  const size = sizeOfNumstat(gitRun(repo, ['diff', '--numstat', '-z', '-M', base, head])), line = sizeLine(size);
  const es = diffEntries(repo, base, head).filter(e => isJs(e.path) && classOf(e.path) === 'code');
  const ht = blobs(repo, es.map(e => `${head}:${e.path}`)), olds = es.filter(e => e.old), ot = blobs(repo, olds.map(e => `${base}:${e.old}`)), bt = es.map(e => (e.old ? ot[olds.indexOf(e)] : null));
  try {
    const H = measureTexts(tool, 'head', new Map(es.map((e, k) => [e.path, ht[k]]).filter(([, t]) => t !== null)));
    const B = measureTexts(tool, 'base', new Map(es.map((e, k) => [e.old, bt[k]]).filter(([f, t]) => f && t !== null && t !== undefined)));
    const files = es.map((e, k) => ({ file: e.path, base: bt[k] ? { text: bt[k], fns: functionsOf(B.get(e.old) || [], bt[k]) } : null, head: ht[k] === null ? null : { text: ht[k], fns: functionsOf(H.get(e.path) || [], ht[k]) } })), P = pairDiff(files);
    const rs = files.flatMap((x, k) => (x.head ? ratchets({ ...x, moves: P[k] }) : []));
    return { size, line, ratchets: rs };
  } catch (e) { return { size, line, ratchets: [], error: String(e.message).split('\n')[0] }; }
}

// ---------- per landing, per week (SPEC 4.1 d-f) ----------
const branchOf = subject => /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject)?.[1] || /^Merge branch '?([^'\s]+)'?/.exec(subject)?.[1] || null;
/**
 * RM-42 S2: a landing's ratchets as moves by kind -> { new (a function born over a cap), crossed (one that crossed a cap), grew (one
 * over a cap that grew), file (the file ratchet), added: ['file name'] (the new and crossed ones: the report names them) }. The excess
 * line is not a move: it stands beside a function line on nearly every merge (PLAN section 2) and says the same thing twice.
 */
export function movesOf(rs) {
  const m = { new: 0, crossed: 0, grew: 0, file: 0, added: [] };
  for (const r of rs) {
    if (r.ratchet === 'file') { m.file++; continue; }
    if (r.ratchet !== 'function') continue;
    const ms = Object.entries(r.metrics), k = ms.every(([, [b]]) => b === null) ? 'new' : ms.some(([x, [b]]) => b !== null && b <= CAPS[x]) ? 'crossed' : 'grew';
    m[k]++; if (k !== 'grew') m.added.push(`${r.file} ${r.name}`);
  }
  return m;
}
/**
 * one point per first-parent landing on ref since a day: [{ sha, day, branch, item, subject, code_net, tests_net, moves }] (moves:
 * movesOf the ratchets of the landing's diff from its first parent; null = not measured). items: { branch: deliverable id }; skip: Set(sha) already stored.
 */
export function landingPoints(repo, ref, since, { tool, items = {}, skip = new Set() } = {}) {
  return landings(repo, ref, since).filter(l => !skip.has(l.sha)).map(l => {
    const branch = branchOf(l.subject), parent = gitRun(repo, ['rev-parse', '--verify', '--quiet', `${l.sha}^1`], { ok: [0, 1] }).trim();
    const m = parent ? measureDiff({ repo, base: parent, head: l.sha, tool }) : null;
    return { sha: l.sha, day: l.day, branch, item: (branch && items[branch]) || null, subject: l.subject, code_net: (l.added.code || 0) - (l.deleted.code || 0),
      tests_net: (l.added.tests || 0) - (l.deleted.tests || 0), moves: m && !m.error ? movesOf(m.ratchets) : null };
  });
}
/** the n merges (points with a branch) that grew the code most */
export const topMerges = (points, n = 5) => points.filter(p => p.branch).sort((a, b) => b.code_net - a.code_net || (a.sha < b.sha ? -1 : 1)).slice(0, n);

// ---------- the standing numbers of the whole tree (RM-42 S2: the TREND of the item) ----------
/**
 * treeNumbers(repo, ref, { tool }) -> ONE measure pass over every JS code file at ref: { sha, functions, over: { metric: functions over
 * its cap }, over_any (over any cap), excess (summed over the caps), files_over: [{ file, lines }] (over FILE_CAP.lines, largest first),
 * top: { fns: [{ file, name, line, excess }], files: [{ file, excess }] } (the n with the most excess), complexity: Map(file -> its
 * complexity sum) (the hotspots' number: they read it here and make no pass of their own) }
 */
export function treeNumbers(repo, ref, { tool, n = 5 } = {}) {
  const sha = gitRun(repo, ['rev-parse', '--verify', `${ref}^{commit}`]).trim(), files = gitRun(repo, ['ls-tree', '-r', '--name-only', sha]).split('\n').filter(f => f && isJs(f) && classOf(f) === 'code');
  const texts = blobs(repo, files.map(f => `${sha}:${f}`)), T = new Map(files.map((f, k) => [f, texts[k]]).filter(([, t]) => t !== null)), by = measureTexts(tool, 'tree', T);
  const over = Object.fromEntries(Object.keys(CAPS).map(m => [m, 0])), fns = [], perFile = [], complexity = new Map();
  let functions = 0;
  for (const [file, text] of T) {
    const xs = functionsOf(by.get(file) || [], text);
    let ex = 0;
    functions += xs.length; complexity.set(file, xs.reduce((s, f) => s + f.complexity, 0));
    for (const f of xs) { const e = excessOf([f]); for (const m of Object.keys(CAPS)) if (f[m] > CAPS[m]) over[m]++; if (e) { fns.push({ file, name: f.name, line: f.line, excess: e }); ex += e; } }
    perFile.push({ file, lines: codeLines(text), excess: ex });
  }
  const top = (xs, k) => xs.filter(x => x[k]).sort((a, b) => b[k] - a[k] || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
  return { sha, functions, over, over_any: fns.length, excess: fns.reduce((s, f) => s + f.excess, 0), files_over: top(perFile.filter(p => p.lines > FILE_CAP.lines), 'lines').map(({ file, lines }) => ({ file, lines })),
    top: { fns: top(fns, 'excess').slice(0, n), files: top(perFile, 'excess').slice(0, n).map(({ file, excess }) => ({ file, excess })) }, complexity };
}
/** the day's point in series.json (structure): treeNumbers' counts without its lists, and test lines per code line (loc totals of the same head) */
export const structurePoint = (t, totals) => ({ sha: t.sha.slice(0, 10), functions: t.functions, over: t.over, over_any: t.over_any, excess: t.excess, files_over: t.files_over,
  tests_per_code: totals?.code ? Math.round(100 * (totals.tests || 0) / totals.code) / 100 : null });

/** U3's churn half: commits in `days` per JS code file at ref times its complexity sum there (treeNumbers' complexity of the same ref), top n */
export function hotspots(repo, ref, { complexity, days = 30, now = Date.now(), n = 5 } = {}) {
  const since = new Date(now - days * 864e5).toISOString(), commits = new Map();
  for (const f of gitRun(repo, ['log', '--no-merges', '--no-renames', '--format=', '--name-only', `--since=${since}`, ref]).split('\n').filter(Boolean)) commits.set(f, (commits.get(f) || 0) + 1);
  return [...commits.keys()].filter(f => complexity.has(f)).map(f => ({ file: f, commits: commits.get(f), complexity: complexity.get(f), score: commits.get(f) * complexity.get(f) }))
    .filter(h => h.score).sort((a, b) => b.score - a.score || (a.file < b.file ? -1 : 1)).slice(0, n);
}
/** U2: fan-in and fan-out of the code files over the code graph at ref -> { in: top n, out: top n } as [{ file, in, out }]; no graph
 *  (norn-code not built, an index that failed) -> { in: [], out: [], why } (the section says n/a, never a guess) */
export function fanList(repo, ref, { n = 5, state } = {}) {
  const g = graphAt({ state, repo, at: ref });
  if (!g.ok) return { in: [], out: [], why: g.why };
  const rows = [...fans(g)].filter(([file]) => g.files.get(file)?.lang && !g.files.get(file).excluded && classOf(file) === 'code').map(([file, x]) => ({ file, ...x }));
  const top = k => rows.filter(r => r[k]).sort((a, b) => b[k] - a[k] || (a.file < b.file ? -1 : 1)).slice(0, n);
  return { in: top('in'), out: top('out') };
}

// ---------- the daily's growth section ----------
/** { merges (the week's top five by code growth), areas (each area's change and share of the week's growth), hotspots, fan } */
export function growthOf({ loc, points, hotspots: hs, fan }) {
  const then = loc.series.length > 7 ? loc.series[loc.series.length - 8] : loc.series[0], ch = a => (loc.areas[a]?.code || 0) - (then?.areas[a]?.code || 0);
  const names = [...new Set([...Object.keys(loc.areas), ...Object.keys(then?.areas || {})])], grew = names.reduce((s, a) => s + Math.max(0, ch(a)), 0);
  const areas = names.filter(a => ch(a)).map(a => ({ area: a, code: loc.areas[a]?.code || 0, then: then?.areas[a]?.code || 0, share: grew && ch(a) > 0 ? ch(a) / grew : 0 })).sort((a, b) => (b.code - b.then) - (a.code - a.then));
  return { since: then?.day ?? null, merges: topMerges(points.filter(p => !then || p.day > then.day)), areas, hotspots: hs, fan };
}
/** the markdown lines of growthOf's result ({ error }: the section says it could not run) */
export function renderGrowth(g) {
  if (g.error) return ['## Growth: could not run', '', g.error, ''];
  const L = [`## Growth: the five merges that grew the code most in 7 d (since ${g.since ?? '-'})`, ''];
  g.merges.forEach((p, i) => L.push(`${i + 1}. \`${p.sha.slice(0, 7)}\` ${p.branch} code ${sign(p.code_net)}, tests ${sign(p.tests_net)}${movesWords(p.moves) ? `, ${movesWords(p.moves)}` : ''}${p.item ? ` (${p.item})` : ''}: ${p.subject.slice(0, 80)}`));
  if (!g.merges.length) L.push('No merge on main in 7 d.');
  L.push('', '| area | code | 7 d | share of the growth |', '|---|---:|---:|---:|', ...g.areas.map(a => `| ${a.area} | ${num(a.code)} | ${delta(a.code, a.then)} | ${Math.round(100 * a.share)} % |`));
  L.push('', '## Hotspots: commits in 30 d x the file\'s complexity sum', '');
  if (g.hotspots === null) L.push('n/a: the tree measure could not run (the Structure section says why).');
  else g.hotspots.forEach((h, i) => L.push(`${i + 1}. \`${h.file}\` ${num(h.score)} = ${h.commits} commits x complexity ${num(h.complexity)}`));
  if (g.hotspots && !g.hotspots.length) L.push('None (no JS code file changed in 30 d).');
  L.push('', `## Fan-in / fan-out (the code graph; fan-out over ${FAN_OUT} is a split candidate)`, '', ...(g.fan.why ? [`n/a: ${g.fan.why}`, ''] : []), 'fan-in (imported by):', ...g.fan.in.map(r => `- \`${r.file}\` ${r.in}`), '', 'fan-out (imports):',
    ...g.fan.out.map(r => `- \`${r.file}\` imports ${r.out}${r.out > FAN_OUT ? ` (over ${FAN_OUT})` : ''}`), '');
  return L;
}
/** a landing's moves in words ('' = none, or not measured) */
const movesWords = m => (!m ? '' : [[m.new, 'new over a cap'], [m.crossed, 'crossed a cap'], [m.grew, 'over a cap grew'], [m.file, `file over ${num(FILE_CAP.lines)} grew`]].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', '));
/**
 * RM-42 S2: the daily's Structure section from { now (structurePoint of today), then: { day, point } | null (the series' point 7 days
 * back), top (treeNumbers' top), points (the landing points of 7 days) } or { error }: the numbers with their change, the five functions
 * and files with the most excess, the merges that added a function over a cap. It prints numbers; nothing holds by them.
 */
export function renderStructure(s) {
  if (!s) return [];
  if (s.error) return ['', '## Structure: could not run', '', s.error, ''];
  const { now: n, then } = s, b = { over: {}, files_over: {}, ...then?.point };   // no point 7 days back: every change is blank
  const rows = [['functions', n.functions, b.functions], ['over a cap (any)', n.over_any, b.over_any], ...Object.keys(CAPS).map(m => [`over ${m} ${CAPS[m]}`, n.over[m], b.over[m]]),
    ['summed excess over the caps', n.excess, b.excess], [`files over ${num(FILE_CAP.lines)} code lines`, n.files_over.length, b.files_over.length]];
  const ratio = (x, y) => (Number.isFinite(x) && Number.isFinite(y) ? `${x >= y ? '+' : ''}${(x - y).toFixed(2)}` : '');
  return ['', `## Structure: functions over a cap, their excess, files over the file cap (at ${n.sha.slice(0, 7)}; the change is against ${then?.day ?? '-'})`, '',
    '| number | now | 7 d |', '|---|---:|---:|', ...rows.map(([w, x, y]) => `| ${w} | ${num(x)} | ${Number.isFinite(y) ? sign(x - y) : ''} |`),
    `| test lines per code line | ${n.tests_per_code?.toFixed(2) ?? 'n/a'} | ${ratio(n.tests_per_code, b.tests_per_code)} |`, '', ...structureLists(s)];
}
// the section's lists: the files over the cap, the five functions and files with the most excess, the merges of 7 days that added a function over a cap
function structureLists({ now: n, top, points }) {
  const list = (xs, row) => (xs.length ? xs.map(row) : ['None.']), added = points.filter(p => p.moves && p.moves.new + p.moves.crossed > 0);
  const names = xs => `${xs.slice(0, 5).map(x => `\`${x}\``).join(', ')}${xs.length > 5 ? ` +${xs.length - 5}` : ''}`;
  return [n.files_over.length ? `Files over ${num(FILE_CAP.lines)} code lines: ${n.files_over.map(f => `\`${f.file}\` ${num(f.lines)}`).join(', ')}.` : `No file over ${num(FILE_CAP.lines)} code lines.`, '',
    'The five functions with the most excess over the caps:', '', ...list(top.fns, (f, i) => `${i + 1}. \`${f.file}:${f.line}\` ${f.name} ${num(f.excess)}`), '',
    'The five files with the most excess:', '', ...list(top.files, (f, i) => `${i + 1}. \`${f.file}\` ${num(f.excess)}`), '',
    `Merges in 7 d that added a function over a cap: ${added.length}`, '', ...added.map(p => `- \`${p.sha.slice(0, 7)}\` ${p.branch ?? p.subject.slice(0, 60)}: ${movesWords(p.moves)} (${names(p.moves.added)})`), ...(added.length ? [''] : [])];
}

/**
 * The ratchets' replay (SPEC 4 "replay before voice"): per merge of the last `last` on main's first-parent line (newest first), its
 * branch (the second parent) measured from its merge base with the first -> [{ merge, subject, size, ratchets, error? }]
 */
export function measureReplay({ repo, main = 'HEAD', last = 50, tool }) {
  return gitRun(repo, ['log', '--merges', '--first-parent', `-n${last}`, '--format=%H %P %s', main]).split('\n').filter(Boolean).map(l => {
    const [sha, p1, p2, ...s] = l.split(' '), base = gitRun(repo, ['merge-base', p1, p2]).trim(), m = measureDiff({ repo, base, head: p2, tool });
    return { merge: sha.slice(0, 8), subject: s.join(' '), size: m.size, ratchets: m.ratchets, ...(m.error ? { error: m.error } : {}) };
  });
}
