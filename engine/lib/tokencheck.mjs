// code-tokens S6: the token counter checked against the runs' own counts (`norn tokens check`). Between two successive API calls A
// and B of one session the context grows by A's output plus the text appended between them, and that text is in the transcript:
// so Claude's count of it is context(B) - context(A) - output(A). Ported from the lane's measure/claude_gap.py (the pairing) and
// measure/fit_cross.py (the refit). No model call, no network; read-only: nothing here writes a file.
import { tail } from './agents.mjs';
import { usageCtx } from './harness/claude.mjs';
import { tokensOf, classCounts, TOKEN_WEIGHTS } from './tokens.mjs';

export const CHECK = Object.freeze({ min_appended: 1500, max_output: 1500, total_pct: 5, median_pct: 6, min_turns: 200 });
const CLASSES = Object.keys(TOKEN_WEIGHTS);

// the text of a tool result / user content; an image (or any block that is no text) has no text to count: the turn is dropped
const textOf = (c, call) => typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b?.type === 'text' ? String(b.text ?? '') : (call.odd = true, ''))).join('') : '';
const init = () => ({ calls: [], pre: { texts: [], att: false, odd: false }, last: null });
function onLine(c, j) {
  if (j.isSidechain) return;
  const m = j.message || {};
  if (j.type === 'assistant' && m.usage) {
    const u = m.usage, out = u.output_tokens || 0;
    if (m.id && m.id === c.last) { const a = c.calls.at(-1); a.out = Math.max(a.out, out); return; }   // one message spans several lines
    c.calls.push({ ctx: usageCtx(u), out, model: m.model ?? null, ...c.pre });
    c.pre = { texts: [], att: false, odd: false }; c.last = m.id ?? null;
  } else if (j.type === 'user') {
    const p = c.pre;
    if (typeof m.content === 'string') { p.texts.push(m.content); return; }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === 'tool_result') p.texts.push(textOf(b.content, p));
      else if (b?.type === 'text') p.texts.push(String(b.text ?? ''));
      else p.odd = true;
    }
  } else if (j.type === 'attachment') c.pre.att = true;
}

/** the turns of one main transcript (tailed, sidechain lines skipped) -> [{ model, truth, est, counts }] */
export function turnsOf(file) {
  const r = tail(file, new Map(), init, onLine);
  if (!r) return [];
  const calls = r.c.calls, turns = [];
  for (let i = 1; i < calls.length; i++) {
    const a = calls[i - 1], b = calls[i];
    if (b.model !== a.model || a.out > CHECK.max_output || b.att || b.odd || !b.texts.length || b.ctx < a.ctx) continue;
    const text = b.texts.join(''), est = tokensOf(text);
    if (est < CHECK.min_appended) continue;
    turns.push({ model: a.model, truth: b.ctx - a.ctx - a.out, est, counts: classCounts(text) });
  }
  return turns;
}

// error per turn = est / truth - 1 (a turn whose truth is not above 0 has no ratio: it counts in the total only)
const errRow = ts => {
  const truth = ts.reduce((n, t) => n + t.truth, 0), est = ts.reduce((n, t) => n + t.est, 0);
  const e = ts.filter(t => t.truth > 0).map(t => Math.abs(t.est / t.truth - 1)).sort((x, y) => x - y);
  const q = f => (e.length ? e[Math.min(e.length - 1, Math.floor(f * e.length))] : null);
  const total = truth > 0 ? est / truth - 1 : null, median = e.length ? (e.length & 1 ? e[e.length >> 1] : (e[e.length / 2 - 1] + e[e.length / 2]) / 2) : null;
  const enough = ts.length >= CHECK.min_turns;
  return { turns: ts.length, truth, est, total, median, p90: q(0.9),
    drift: enough ? Math.abs(total) * 100 > CHECK.total_pct || median * 100 > CHECK.median_pct : null };
};
/** turns -> { all, models: { [model]: row }, verdict: 'hold' | 'drift' | null (too few turns) }; row = { turns, truth, est, total, median, p90, drift } */
export function checkOf(turns) {
  const by = {};
  for (const t of turns) (by[t.model ?? '?'] ??= []).push(t);
  const models = Object.fromEntries(Object.entries(by).sort((x, y) => y[1].length - x[1].length).map(([k, ts]) => [k, errRow(ts)]));
  const all = errRow(turns), rows = [all, ...Object.values(models)].filter(r => r.drift !== null);
  // a model of its own may drift while the total holds (the point of the check: a new model): any row with enough turns decides
  return { all, models, verdict: all.drift === null ? null : rows.some(r => r.drift) ? 'drift' : 'hold' };
}

// solve A x = y (Gauss-Jordan, partial pivot) -> x | null when singular
function solve(A, y) {
  const n = y.length, M = A.map((r, i) => [...r, y[i]]);
  for (let k = 0; k < n; k++) {
    let p = k; for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
    if (Math.abs(M[p][k]) < 1e-12) return null;
    [M[k], M[p]] = [M[p], M[k]];
    for (let i = 0; i < n; i++) if (i !== k) { const f = M[i][k] / M[k][k]; for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
/** turns -> the weights a least-squares fit to them gives ({ class: weight }; a class left out = dropped or never seen), or null. Never written anywhere. */
export function refit(turns) {
  const ts = turns.filter(t => t.truth > 0);   // each turn weighted by 1 / sqrt(truth), as the planner's fit
  let cols = CLASSES.filter(k => ts.some(t => t.counts[k] > 0));
  while (cols.length) {
    const A = cols.map(() => cols.map(() => 0)), y = cols.map(() => 0);
    for (const t of ts) {
      const w = 1 / t.truth, x = cols.map(k => t.counts[k]);   // (w x)^2 with w = 1 / sqrt(truth)
      for (let i = 0; i < cols.length; i++) { y[i] += w * x[i] * t.truth; for (let j = 0; j < cols.length; j++) A[i][j] += w * x[i] * x[j]; }
    }
    const c = solve(A, y);
    if (!c) return null;
    const lo = c.indexOf(Math.min(...c));
    if (c[lo] >= 0) return Object.fromEntries(cols.map((k, i) => [k, c[i]]));
    cols.splice(lo, 1);   // a weight below 0 is the fit leaning on another class: drop it and fit again
  }
  return null;
}
