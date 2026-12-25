// RM-a-57 triage card (docs/code-graph.md "A consumer: norn code card"): one short answer about a file before a worker reads it - what it is,
// who depends on it, what changes with it, its fixes, its tests and the commits each part is indexed at - from the two contract readers
// (codegraph.mjs graphAt / dependents / fans, codesignals.mjs readSignals) and the tests index (testtimes.mjs testsFor over impact.json).
// A part whose index does not exist reads "not indexed"; nothing is guessed, and no part triggers an index run (graphAt noIndex).
// The measurement: policy.code.card 'ab' offers the MCP tool to every second worker run (cardGroup by run number); the worker's MCP server
// marks each run's group (markCard, <state>/code/card/<RUN>.json) and cardReport compares the finished runs of both groups. No model.
// The same report measures warn-on-edit (codewarn.mjs warnMarks, groups warn / control): `norn code warn --report`.
import fs from 'node:fs';
import path from 'node:path';
import { graphAt, dependents, fans } from './codegraph.mjs';
import { readSignals } from './codesignals.mjs';
import { testsFor, IMPACT_FILE, NO_TEST } from './testtimes.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { idNum } from './nid.mjs';
import { usageOfRun, homeSessions } from './cost.mjs';
import { runTranscript } from './standing.mjs';
import { transcriptReads } from './readev.mjs';
import { defaultProjectsDir } from './billing.mjs';
import { readJsonS } from './fsnap.mjs';
import { tokensOf, readTokens } from './tokens.mjs';
import { tokWord } from './codeindex.mjs';

// the one place for the card's thresholds (listed in docs/code-graph.md); tokens are counted by tokens.mjs. The cap keeps the 1,600
// characters its old 400 (characters / 4) meant: the counter gives 800 for them (0.499 tokens a character over 160 live cards, 2026-11-30)
export const CARD_LIMITS = Object.freeze({ tokens: 800, dependents: 5, partners: 5, tests: 5, subject: 72, min_group: 15 });
const NA = 'not indexed', ENDED = ['exited', 'lost', 'killed'];
const norm = f => String(f).replace(/\\/g, '/').replace(/^\.\//, '');
export const ageOf = s => (s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`);
const ageAt = (iso, now) => Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
// the file on disk, read once -> its lines and what reading it whole costs (tokens.mjs readTokens); not there -> nulls
const sizeOn = file => { let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return { lines: null, read_tokens: null }; }
  return { lines: t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0, read_tokens: readTokens(t) }; };

/** the cards of `files` (paths relative to the project folder `repo`) -> { cap, not_indexed: { graph, signals, tests }, cards: [Card] }.
 *  graph / signals / impact: the readers' answers when the caller has them (tests), else read here. */
export function cards({ state, repo, files, graph, signals, impact, now = Date.now() }) {
  const g = graph ?? graphAt({ state, repo, noIndex: true });
  let s = signals, sWhy = null;
  if (s === undefined) try { s = readSignals(state); } catch (e) { s = null; sWhy = `unreadable: ${e.message}`; }
  const im = impact ?? readJsonS(path.join(state, 'tests', IMPACT_FILE));
  const fan = g.ok ? fans(g) : null;
  const stamps = { graph: g.ok ? { commit: g.stamp.commit.slice(0, 12), age_s: g.stamp.age_s, exact: g.stamp.exact } : null,
    signals: s ? { sha: s.sha, age_s: ageAt(s.at, now) } : null, tests: im ? { sha: im.sha ?? null, age_s: ageAt(im.at, now) } : null };
  const not_indexed = { graph: g.ok ? null : g.why, signals: s ? null : sWhy ?? 'none stored (`norn code history` writes them)', tests: im ? null : `no ${IMPACT_FILE} (\`norn tests index\` writes it)` };
  return { cap: CARD_LIMITS.tokens, not_indexed, cards: files.map(norm).map(f => cardOf(f, { g, s, im, fan, stamps, repo })) };
}

function cardOf(file, { g, s, im, fan, stamps, repo }) {
  const gf = g.ok ? g.prefix + file : null, row = g.ok ? g.files.get(gf) : null, rel = x => path.posix.relative(g.prefix || '.', x) || x;
  let deps = { na: NA };
  if (row) {
    const d = dependents(g, gf, { depth: 1 }), by = x => fan.get(x)?.in ?? 0;
    deps = { n: d.rows.length + d.truncated, top: d.rows.map(x => x.file).sort((a, b) => by(b) - by(a) || (a < b ? -1 : 1)).slice(0, CARD_LIMITS.dependents).map(rel) };
  }
  const x = s?.files[file];
  const partners = x ? x.partners.map(p => ({ file: p.file, shared: p.shared, landings: x.landings })) : { na: NA };
  const fixes = !x ? { na: NA } : s.fixes.status !== 'measured' ? { na: `n/a (${s.fixes.reason})` } : { n_90d: x.fixes.n_90d, n_365d: x.fixes.n_365d, last: x.fixes.last[0] ?? null };
  const t = im ? testsFor(im, [file]).rows[0] : null, tests = t?.known ? t.tests : { na: NA };
  const c = { file, lang: row?.lang ?? null, ...sizeOn(path.join(repo, file)), ...(row?.excluded ? { excluded: row.why } : {}), dependents: deps, partners, fixes, tests, stamps, basis: 'measured' };
  return { ...c, ...fit(c) };
}

// the card's text, cut to the token cap: the longest list loses its last entry first (counted in "+N more"), then the fix subject shortens
function fit(c) {
  const keep = { dependents: c.dependents.top?.length ?? 0, partners: Array.isArray(c.partners) ? Math.min(c.partners.length, CARD_LIMITS.partners) : 0, tests: Array.isArray(c.tests) ? Math.min(c.tests.length, CARD_LIMITS.tests) : 0 };
  let subject = CARD_LIMITS.subject, text = render(c, keep, subject);
  while (tokensOf(text) > CARD_LIMITS.tokens) {
    const k = Object.keys(keep).sort((a, b) => keep[b] - keep[a])[0];
    if (keep[k] > 1) keep[k]--; else if (subject > 20) subject -= 10; else break;
    text = render(c, keep, subject);
  }
  return { text, tokens: tokensOf(text) };
}
const more = (shown, n) => (n > shown ? `, +${n - shown} more` : '');
function render(c, keep, subject) {
  const d = c.dependents, p = c.partners, fx = c.fixes, t = c.tests, st = c.stamps;
  const what = `${c.file} · ${c.lang ?? 'not a graph language'}, ${c.lines === null ? 'no such file' : `${c.lines.toLocaleString('en-US')} lines, ${tokWord(c.read_tokens)} tokens to read whole`}${c.excluded ? ` · excluded: ${c.excluded}` : ''}`;
  const used = d.na ? `  used by: ${d.na}` : d.n ? `  used by ${d.n} files: ${d.top.slice(0, keep.dependents).join(', ')}${more(keep.dependents, d.n)}` : '  used by: no file';
  const chg = p.na ? `  changes with: ${p.na}` : p.length ? `  changes with: ${p.slice(0, keep.partners).map(x => `${x.file} ${x.shared}/${x.landings}`).join(', ')}${more(keep.partners, p.length)}` : '  changes with: none over the thresholds';
  const sub = x => (x.length > subject ? x.slice(0, subject - 1) + '…' : x);
  const fix = fx.na ? `  fixes: ${fx.na}` : `  fixes: ${fx.n_90d} in 90 d, ${fx.n_365d} in 365 d${fx.last ? `; last ${fx.last.day} ${sub(fx.last.subject)}` : ''}`;
  const tst = t.na ? `  tests: ${t.na}` : t.length ? `  tests: ${t.slice(0, keep.tests).join(', ')}${more(keep.tests, t.length)}` : `  tests: ${NO_TEST} it`;
  const at = [st.graph && `graph ${st.graph.commit} (${ageOf(st.graph.age_s)}${st.graph.exact ? '' : ', newest stored'})`, st.signals && `signals ${st.signals.sha} (${ageOf(st.signals.age_s)})`,
    st.tests && `tests ${st.tests.sha ?? '?'} (${ageOf(st.tests.age_s)})`].filter(Boolean);
  return [what, used, chg, fix, tst, `  indexed: ${at.length ? at.join(', ') : 'nothing'}; measured`].join('\n');
}

// ---- the A/B measurement ----
/** the run's group under policy.code.card: 'ab' -> 'card' for an even run number, 'control' for an odd one; off (or no run) -> null */
export function cardGroup(policy, run) {
  const mode = policy?.code?.card ?? POLICY_DEFAULTS.code.card, n = run ? idNum(run) : NaN;
  return mode === 'ab' && Number.isInteger(n) ? (n % 2 ? 'control' : 'card') : null;
}
const markDir = state => path.join(state, 'code', 'card');
/** record the run's group once (the first server of the run decides; a later one never changes it) */
export function markCard(state, run, group, now = Date.now()) {
  const f = path.join(markDir(state), `${run}.json`);
  fs.mkdirSync(markDir(state), { recursive: true });
  try { fs.writeFileSync(f, JSON.stringify({ run, group, at: new Date(now).toISOString() }), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const cardMarks = state => (fs.existsSync(markDir(state)) ? fs.readdirSync(markDir(state)).filter(f => f.endsWith('.json')).map(f => readJsonS(path.join(markDir(state), f))).filter(Boolean) : []);
/** the finished marked runs per group: tokens per run, distinct files read per run, the done rate -> { ok, why?, min, groups: { <test>, control } }.
 *  marks: [{ run, group }] (default the card's), names: [test group, control group] (default card, control);
 *  usageOf(item) -> { total } (cost.mjs), readsOf(item) -> number | null (the run's transcript Read calls); a run they cannot measure is counted apart */
export function cardReport({ state, items, marks = cardMarks(state), names = ['card', 'control'], projectsDir = defaultProjectsDir(), usageOf = (sessions => it => usageOfRun(it, { projectsDir, sessions }))(homeSessions(state)), readsOf = it => readsOfRun(it, projectsDir) }) {
  const groups = Object.fromEntries(names.map(k => [k, []])), [a, b] = names;
  for (const m of marks) { const it = items[m.run]; if (it && ENDED.includes(it.state) && groups[m.group]) groups[m.group].push(it); }
  const sizes = Object.fromEntries(names.map(k => [k, { runs: groups[k].length }])), min = CARD_LIMITS.min_group;
  if (groups[a].length < min || groups[b].length < min) return { ok: false, why: `too few runs: ${a} ${groups[a].length}, ${b} ${groups[b].length} (${min} each needed)`, min, groups: sizes };
  const sum = runs => {
    const tok = runs.map(it => usageOf(it)?.total).filter(Number.isFinite), rd = runs.map(readsOf).filter(Number.isFinite);
    return { runs: runs.length, tokens_per_run: mean(tok), tokens_unmeasured: runs.length - tok.length, files_per_run: mean(rd), files_unmeasured: runs.length - rd.length,
      done_rate: runs.filter(it => it.end?.outcome === 'done').length / runs.length };
  };
  return { ok: true, min, groups: Object.fromEntries(names.map(k => [k, sum(groups[k])])) };
}
function readsOfRun(it, projectsDir) {
  const t = runTranscript(it, { projectsDir });
  return t ? new Set(transcriptReads(t).filter(e => e[1] === 'read').map(e => e[2])).size : null;
}
/** the report in words (what: the measured thing the owner keeps or drops) */
export function reportLines(r, what = 'the card') {
  if (!r.ok) return [r.why];
  const n = x => (x === null ? 'n/a' : Math.round(x).toLocaleString('en-US')), row = (k, x) => `${k.padEnd(8)} ${String(x.runs).padStart(5)}  ${n(x.tokens_per_run).padStart(14)}  ${(x.files_per_run === null ? 'n/a' : x.files_per_run.toFixed(1)).padStart(10)}  ${(100 * x.done_rate).toFixed(0).padStart(5)} %`
    + (x.tokens_unmeasured || x.files_unmeasured ? `  (unmeasured: tokens ${x.tokens_unmeasured}, files ${x.files_unmeasured})` : '');
  return ['group     runs  tokens per run  files read   done', ...Object.entries(r.groups).map(([k, x]) => row(k, x)), `measured from the finished runs' records and transcripts; the owner decides whether ${what} stays`];
}
