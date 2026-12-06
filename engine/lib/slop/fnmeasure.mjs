// RM-42 S3: the measure run's numbers per function and their pairing across a diff - pure on texts (no git), so the growth rules
// (kinds.mjs, run by check.mjs) and measure.mjs (the ratchets' moves, the series, git's side) read one definition without an import
// cycle. The numbers come from ESLint's own size rules run with every threshold at zero (one more ESLint pass over the touched files,
// the lint run's tool): each function reports its number and the message carries it. JS only.
import { parseEslint } from './tools.mjs';
import { classify, maskClasses, lineText } from './scan.mjs';

const METRIC = { complexity: 'complexity', 'max-lines-per-function': 'lines', 'max-depth': 'depth', 'max-params': 'params', 'max-statements': 'statements' };
/** the ONE measure run: ESLint core size rules at zero, no repo config (the numbers are Choppa's, not the repo's gate) */
export const MEASURE_RUN = { id: 'measure', kind: 'lint', tool: 'eslint', config: null, rules: Object.fromEntries(Object.keys(METRIC).map(r => [r, ['error', r === 'max-lines-per-function' ? { max: 0 } : 0]])) };   // its number form is >= 1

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

/** a text's non-blank lines: the file cap's "code lines" (the series and G2 count the same) */
export const codeLines = text => (text || '').split('\n').filter(l => /\S/.test(l)).length;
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
 * pairDiff([{ file, base: { text, fns } | null, head: { text, fns } | null (deleted) }]) -> per file { pairs: Map(head fn -> base fn) }.
 * Within each file first; then a head function left without a partner pairs with a base function another file of the same diff lost
 * (shrank or was deleted), so a moved function is not "new". Across files a pair needs half the shorter body in common: same-named
 * functions that only share a name (two `main`s, two unnamed arrows) stay apart.
 */
export function pairDiff(files) {
  const S = files.map(x => ({ b: x.base ? sides(x.base.fns, x.base.text) : [], h: x.head ? sides(x.head.fns, x.head.text) : [] })), local = S.map(s => partners(s.b, s.h));
  const kept = new Set(local.flatMap(m => [...m.values()]));   // in one file a lost base and a lone head of one name cannot both be left: across pairs never stay in a file
  const across = partners(S.flatMap(s => s.b.filter(x => !kept.has(x.f))), S.flatMap((s, k) => s.h.filter(x => !local[k].has(x.f))), p => 2 * p.shared >= Math.min(p.h.body.length, p.b.body.length));
  return S.map((s, k) => ({ pairs: new Map([...local[k], ...s.h.filter(x => across.has(x.f)).map(x => [x.f, across.get(x.f)])]) }));
}

/** one measure run over texts, Map(path -> text) -> Map(path -> its ESLint messages); none to measure: no run */
export const measureTexts = (tool, side, texts) => {
  if (!texts.size) return new Map();
  const raw = tool(MEASURE_RUN, side, { texts }), by = new Map();
  for (const x of raw === null ? [] : parseEslint(raw)) (by.get(x.file) || by.set(x.file, []).get(x.file)).push(x);
  return by;
};
/**
 * The touched JS code files of a diff measured on both sides, in ONE measure run per side: es [{ path (head), old (base path | null) }]
 * with their texts bt[k] / ht[k] (null / undefined: none on that side) -> pairDiff's input [{ file, base, head }]. measureDiff reads the
 * texts with git, the growth rules (kinds.mjs) from the check's own cache. Throws when the run does.
 */
export function measured(es, bt, ht, tool) {
  const H = measureTexts(tool, 'head', new Map(es.map((e, k) => [e.path, ht[k]]).filter(([, t]) => t != null)));
  const B = measureTexts(tool, 'base', new Map(es.map((e, k) => [e.old, bt[k]]).filter(([f, t]) => f && t != null)));
  return es.map((e, k) => ({ file: e.path, base: bt[k] ? { text: bt[k], fns: functionsOf(B.get(e.old) || [], bt[k]) } : null, head: ht[k] == null ? null : { text: ht[k], fns: functionsOf(H.get(e.path) || [], ht[k]) } }));
}
