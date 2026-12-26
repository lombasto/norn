// One chop at a time: how old slop leaves (policy.slop.chops_per_week; 0 = by hand only, the default). A list did not do it: Norn's own stood
// at 286 rows and no fix was ever ordered from it, while the 20 lanes of November that had one named target each took 3,796 lines out. So code
// picks ONE target, a lane of its own makes the cut with the whole codebase in view, and it lands only when the code shrinks (rule G4). No
// list is shown and nothing is scored: there is the next target, with the reason it was picked.
// Three finders (CHOP_KINDS), over what Norn has stored already and main's files; each kind has its turn, its biggest target first:
//   never   a file that no counted run has called (the code rank's `delete` reading, docs/code-rank.md)
//   copies  the same functions in several files (the code graph's body hashes), or one program started directly from many files
//   fixes   a file whose landings are mostly fixes, again and again (the code signals, docs/code-signals.md)
// A finder is a hint, never a verdict (a one-time tool never runs, a copy may be on purpose): the brief has the run check the claim first, and
// "kept: <why>" is a good end. A target started or skipped is not picked again for CHOP.quiet_days. `norn slop daily` looks once a day and
// starts the target when the week has room and no earlier chop is on its way; `norn slop chop` does the same by hand. chops.jsonl: host.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { gitRun } from './check.mjs';
import { classOf } from './classes.mjs';
import { hostWrite, slopChops } from './host.mjs';
import { num } from './loc.mjs';
import { mainTip } from './runend.mjs';
import { symbols } from '../codegraph.mjs';
import { RANK_FILE } from '../coderank.mjs';
import { readSignals } from '../codesignals.mjs';
import { deliverableConfig, loadDeliverables } from '../deliverables.mjs';
import { openDlvRuns } from '../dlvmerge.mjs';
import { dispatchRun } from '../checkins.mjs';
import { newLane, lanePaths, BRIEF_TESTS } from '../lanenew.mjs';
import { inDir, subdirOf } from '../monorepo.mjs';
import { loadState } from '../records.mjs';
import { readJsonS } from '../fsnap.mjs';
import { LIVE } from '../runchain.mjs';
import { slopOn } from '../policy.mjs';

/** the kinds in the order of their first turn */
export const CHOP_KINDS = Object.freeze({ never: 'Never runs', copies: 'Same job in many places', fixes: 'Keeps needing fixes' });
/** every threshold: under it a target is not worth a run of its own. copy_tokens: a shorter function is alike by chance; copy_lines: the lines
 *  that go when one copy stays; starts: the files that start one program themselves; fixes, fix_share: the landings with a fix in 90 days, and their share
 *  of the file's landings; fix_days: one fixed longer ago has settled */
export const CHOP = Object.freeze({ copy_tokens: 12, copy_lines: 40, starts: 10, fixes: 8, fix_share: 2 / 3, fix_days: 30, quiet_days: 90, facts: 12 });
const DAY = 864e5, tick = f => `\`${f}\``, some = (xs, n = CHOP.facts) => [...xs.slice(0, n), ...(xs.length > n ? [`${xs.length - n} more`] : [])];
const names = fs_ => (fs_.length > 3 ? `${fs_.length} files` : `${fs_.slice(0, -1).map(tick).join(', ')} and ${tick(fs_.at(-1))}`);

// ---------- the finders: each -> [{ kind, key (what makes it the same target tomorrow), size, words, facts }] or { why } (it could not look) ----------
function neverRuns({ state, has }) {
  const R = readJsonS(path.join(state, 'code', RANK_FILE));
  if (!R?.measured?.use) return { why: 'no run is counted here (`norn code rank`)' };
  return R.rows.filter(x => x.readings.includes('delete') && has(x.file)).map(x => ({ kind: 'never', key: x.file, size: x.lines, facts: [],
    words: `${tick(x.file)} never runs: ${num(x.lines)} lines, not called once in ${num(x.use.runs)} counted runs since ${x.use.since}` }));
}
/** the same function body in two files or more, summed per set of files. A whole file that stands in several places, byte for byte, is one on
 *  purpose (a crate's build script, a package kept as it came), so its functions alone make no target */
function sameFunctions({ state, repo, tip, prefix, files, blob, symbolsOf }) {
  const r = symbolsOf({ state, repo, at: tip, files: files.filter(f => /\.(?:[cm]?[jt]sx?|py|rs)$/.test(f)).map(f => prefix + f) });
  if (!r.files) return { why: `no code graph: ${r.why}` };
  const defs = Object.entries(r.files).flatMap(([f, a]) => (a.defs ?? []).filter(d => ['function', 'method'].includes(d.kind) && d.tokens >= CHOP.copy_tokens).map(d => ({ ...d, file: f.slice(prefix.length) })));
  const sets = new Map();
  for (const ds of Map.groupBy(defs, d => d.hash).values()) {
    const in_ = [...new Set(ds.map(d => d.file))].sort(), lines = ds[0].end_line - ds[0].line + 1;
    if (new Set(in_.map(f => blob.get(f))).size > 1) { const k = in_.join(' '), s = sets.get(k) ?? { files: in_, size: 0, fns: [] }; sets.set(k, s); s.size += (in_.length - 1) * lines; s.fns.push({ name: ds[0].name, lines, at: ds.map(d => `${d.file}:${d.line}`) }); }
  }
  return [...sets].filter(([, s]) => s.size >= CHOP.copy_lines).map(([key, s]) => ({ kind: 'copies', key, size: s.size, words: `${names(s.files)} hold the same ${s.fns.length === 1 ? 'function' : `${s.fns.length} functions`}: ${num(s.size)} lines too many`,
    facts: some(s.fns.sort((a, b) => b.lines - a.lines).map(f => `${tick(f.name)} (${f.lines} lines): ${some(f.at, 6).join(', ')}`)) }));
}
// a program started where it is needed, not through a helper: the first word of the command, in JavaScript, Python and Rust
const STARTS = [/(?<![\w.])(?:cp\.|child_process\.)?(?:spawn|exec|execFile)(?:Sync)?\(\s*['"`]([\w.-]+)/g,
  /(?:\bsubprocess\.(?:run|Popen|call|check_call|check_output)\(\s*\[?|(?<![\w.])(?:run|Popen|check_call|check_output)\(\s*\[)\s*['"]([\w.-]+)/g, /\bCommand::new\(\s*"([\w.-]+)"/g];
const STARTS_ERE = '(spawn|exec|execFile)(Sync)?\\(|(run|Popen|call|check_call|check_output)\\(|Command::new\\(';
function sameStarts({ home, tip, has }) {
  const by = new Map();
  for (const l of gitRun(home, ['grep', '-I', '-z', '-E', '-e', STARTS_ERE, tip, '--'], { ok: [0, 1] }).split('\n')) {
    const z = l.indexOf('\0'), f = l.slice(tip.length + 1, z);
    if (z > 0 && has(f)) for (const re of STARTS) for (const [, p] of l.slice(z + 1).matchAll(re)) { const m = by.get(p) ?? new Map(); by.set(p, m); m.set(f, (m.get(f) ?? 0) + 1); }
  }
  return [...by].filter(([, m]) => m.size >= CHOP.starts).map(([p, m]) => { const n = [...m.values()].reduce((a, b) => a + b, 0);
    return { kind: 'copies', key: `starts:${p}`, size: n, words: `${tick(p)} is started directly from ${n} places in ${m.size} files`, facts: some([...m].sort((a, b) => b[1] - a[1]).map(([f, k]) => `${tick(f)}: ${k}`), 40) }; });
}
function needsFixes({ state, has, now }) {
  const s = readSignals(state);
  if (s?.fixes?.status !== 'measured') return { why: s?.fixes?.reason ?? 'no code signals stored (`norn code history`)' };
  return Object.entries(s.files).filter(([f, x]) => has(f) && x.fixes?.n_90d >= CHOP.fixes && x.fixes.n_90d >= CHOP.fix_share * x.landings && now - Date.parse(x.fixes.last[0].day) < CHOP.fix_days * DAY)
    .map(([f, x]) => ({ kind: 'fixes', key: f, size: x.fixes.n_90d, words: `${tick(f)} keeps needing fixes: ${x.fixes.n_90d} landings fixed it in 90 days, the last on ${x.fixes.last[0].day}`, facts: x.fixes.last.map(c => `${c.day} ${c.sha} ${c.subject}`) }));
}
/** o: { repo (the top level), state, subdir (a monorepo project's folder), tip (main), now } -> { rows: every target, why: [the words of each finder that could not look] } */
export function chopTargets({ repo, state, subdir = '', tip, now = Date.now(), symbolsOf = symbols }) {
  const home = inDir(repo, subdir), blob = new Map(gitRun(home, ['ls-tree', '-r', '-z', tip]).split('\0').map(l => l.match(/^\d+ blob (\w+)\t(.+)$/s)).filter(m => m && classOf(m[2]) === 'code').map(([, b, f]) => [f, b]));
  const o = { repo, home, state, tip, now, symbolsOf, blob, files: [...blob.keys()], prefix: subdir ? `${subdir}/` : '', has: f => blob.has(f) };
  const got = [neverRuns, sameFunctions, sameStarts, needsFixes].map(f => { try { return f(o); } catch (e) { return { why: `${f.name}: ${e.message.split('\n')[0]}` }; } });   // one finder that fails stops no other
  return { rows: got.flatMap(g => (Array.isArray(g) ? g : [])), why: got.flatMap(g => g.why ?? []) };
}

// ---------- the pick ----------
/** the stored chops: { next (the last look: { at, sha, target { kind, key, words } | null, why, refused? }) | null, started, skipped (oldest first) } */
export function chopsOf(state, rows = slopChops(state)) {
  const by = Map.groupBy(rows, r => r.ev);
  return { next: by.get('next')?.at(-1) ?? null, started: by.get('start') ?? [], skipped: by.get('skip') ?? [] };
}
/** the kind that had its turn longest ago goes first, in it the biggest target; one started or skipped in the last CHOP.quiet_days is left alone */
export function pickChop(rows, { started, skipped }, now = Date.now()) {
  const id = r => `${r.kind} ${r.key}`, quiet = new Set([...started, ...skipped].filter(r => now - Date.parse(r.at) < CHOP.quiet_days * DAY).map(id));
  const turn = k => Date.parse(started.findLast(r => r.kind === k)?.at ?? 0), left = Map.groupBy(rows.filter(r => !quiet.has(id(r))), r => r.kind);
  const kind = Object.keys(CHOP_KINDS).sort((a, b) => turn(a) - turn(b)).find(k => left.has(k));
  return kind ? left.get(kind).reduce((a, b) => (b.size > a.size ? b : a)) : null;
}

// ---------- when it starts ----------
export const chopsPerWeek = pol => (slopOn(pol) ? Math.max(0, Number(pol?.slop?.chops_per_week) || 0) : 0);
/** the chop still on its way: its lane has a live run, or work of it is not merged yet -> its start row | null */
export function chopOnItsWay(state, started, { items = loadState(state).items, dlvs = loadDeliverables(state) } = {}) {
  if (!started.length) return null;
  const open = openDlvRuns(dlvs), busy = new Set(Object.values(items).filter(r => r.kind === 'run' && (LIVE.includes(r.state) || open.has(r.id))).map(r => r.data.lane));
  return started.findLast(r => busy.has(r.lane)) ?? null;
}
export const wayWords = started => `${started.lane} is still on its way, and chops go one at a time`;
/** why the next chop does not start by itself, in words | null: it starts at the next daily look */
export function chopWait(state, pol, started, { now = Date.now(), ...facts } = {}) {
  const week = chopsPerWeek(pol), on = chopOnItsWay(state, started, facts), last7 = started.filter(r => now - Date.parse(r.at) < 7 * DAY).length;
  if (on) return wayWords(on);
  if (!week) return 'chops start by hand only (Settings: Chops in 7 days is 0)';
  return last7 >= week ? `${last7} started in the last 7 days, the limit is ${week}` : null;
}

// ---------- the brief ----------
const CHECK = {
  never: t => [`Is it true? The count sees the processes whose calls are counted. It does not see browser code, a script that a person or CI starts, a hook, or a tool made for one occasion. Search the whole repository for \`${path.posix.basename(t.key)}\` and for every name it exports, in text files too, and read \`git log -- ${t.key}\` for why it came.`],
  copies: t => (t.key.startsWith('starts:')
    ? ['Read all the places first and group them by what they need (a wait, a timeout, an error, bytes or text). Find the helpers that do this already, and pick the best one.']
    : ['Are they copies on purpose? Parts that ship on their own, or files that a build step writes, may have to stay apart. Read what each copy is for, and where they differ.']),
  fixes: t => [`Read the fixes before the code: \`git log -p --since=90.days -- ${t.key}\`. Write down, in two or three sentences, the cause that each of them worked around. If they have no common cause, the file is only busy: keep it.`],
};
const CUT = {
  never: () => ['Delete the file and all that exists only for it: the branches of its callers, options, settings, tests, lines of the docs.'],
  copies: t => (t.key.startsWith('starts:')
    ? ['Move the callers to that one helper and delete what they no longer need. If that is more than one run can do well, do the part that takes out the most, and say in your notes what is left.']
    : ['Keep one, in a module that all of them can import already, and delete the others. No new layer around it.']),
  fixes: () => ['Take out the cause: a simpler design with less code, that needs none of those special cases. Moving code around or tidying it up is not a chop.'],
};
/** the brief of target t for lane; o: { dir (the project's folder in the repo, '' = the repo itself: the paths of a target start there), remote (null: the repo has none), main, notes (the lane's notes file) } */
export function chopBrief(t, lane, { dir, remote, main, notes }) {
  const list = xs => xs.map(x => `- ${x}`), today = remote ? `\`git fetch ${remote}\`, then \`git merge --ff-only ${remote}/${main}\`` : `\`git merge --ff-only ${main}\``;
  return [`# ${lane}: ${t.words}`, '', `Scope: ${dir ? `${dir}/**` : '**'}`, `Chop: ${t.words}`, 'Builds on: none', BRIEF_TESTS,
    'Done: the code is smaller than you found it, its tests pass, and your notes say what went; or nothing changed, and your summary says why the code stays.', '',
    'A chop takes one piece of old slop out. Code picked this one; you make the cut, with the whole codebase in view. The code has to shrink: `norn done` refuses a chop that takes out no more lines of code than it puts in (rule G4; tests and docs do not count).', '',
    ...(t.facts.length ? ['## What was found', ...list(t.facts), ''] : []),
    '## First', ...list([`${today}: cut the main of today.`, ...(dir ? [`\`cd ${dir}\`: the paths and the commands of this brief start in that folder.`] : []), ...CHECK[t.kind](t)]), '',
    '## The cut', ...list([...CUT[t.kind](t), 'Change every caller, test and line of the docs that goes with it. Leave no alias, no option that nothing sets, no second way to do the same thing.', 'Restyle and rename nothing else. A test goes only with the behaviour it tests; none gets weaker.']), '',
    '## What stays', 'All that a person can see or use: a command, a page, a setting, a wording. If the best cut would take one away, do not make that cut: write it in your notes under `## Owner-only questions`, with 2 to 4 options, one of them marked `(recommended)`.', '',
    '## The end', ...list(['The cut is made: `norn done --summary "<what went, and how many lines>"`.', `The claim is wrong, or the code is right as it is: change nothing and end with \`norn done --summary "kept: <why, in one sentence>"\`. That is a good end: Norn does not pick it again for ${CHOP.quiet_days} days.`]),
    ...(notes ? ['', `Notes: ${notes}`] : []), ''].join('\n');
}

// ---------- the acts ----------
const store = (state, { target: t, sha, why }, refused = null) => hostWrite(state, { type: 'chop', row: { ev: 'next', target: t && { kind: t.kind, key: t.key, words: t.words }, sha, why, ...(refused ? { refused } : {}) } });
/** the next one of a look's targets, stored -> the look with it */
const pickNext = (state, look, now) => { const next = { ...look, target: pickChop(look.rows, chopsOf(state), now) }; store(state, next); return next; };
/** look at main for the next target, and store it -> { target | null, sha, why, rows (every target) } */
export function lookForChop(p, state, { now = Date.now(), symbolsOf } = {}) {
  const { repo, main, remote } = deliverableConfig(p), sha = mainTip(repo, { main, remote });
  const { rows, why } = sha ? chopTargets({ repo, state, subdir: subdirOf(p), tip: sha, now, symbolsOf }) : { rows: [], why: [`no ${main} branch`] };
  return pickNext(state, { sha, why, rows }, now);
}
/** leave the target of a look alone for CHOP.quiet_days -> the look with the one after it */
export function skipChop(state, look, { why, by, now = Date.now() }) {
  const { kind, key, words } = look.target;
  hostWrite(state, { type: 'chop', row: { ev: 'skip', kind, key, words, why, by } });
  return pickNext(state, look, now);
}
const slug = t => path.posix.basename(t.key.split(' ')[0]).replace(/^starts:/, '').replace(/\.\w+$/, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().slice(0, 24);
/** start the target of a look: its lane, its brief, its queued run; the one after it is the next -> { lane, run } | { why }: refused, and it stays the next one */
export function startChop(p, state, look, { by, cli, now = Date.now() }) {
  const t = look.target, { repo, main, remote } = deliverableConfig(p), lane = `chop-${chopsOf(state).started.length + 1}-${slug(t)}`;
  const no = w => { const why = `${lane}: ${w.split('\n')[0]}`; store(state, look, why); return { why }; };
  try {
    const own = { ...p, state }, { brief, notes } = lanePaths(own, lane);
    newLane(own, { name: lane, by });
    fs.mkdirSync(path.dirname(brief), { recursive: true });
    fs.writeFileSync(brief, chopBrief(t, lane, { dir: subdirOf(p), main, remote: gitRun(repo, ['remote']).split('\n').includes(remote) ? remote : null, notes: notes?.replace(/\\/g, '/') }));
    // the class for work that has to see the whole codebase: its row of the policy table (Settings) names the model and the effort
    const r = dispatchRun(cli, ['run', '--queue', '--executor', 'claude', '--class', 'critical_implementation', '--lane', lane, '--stage', 'S1', '--brief', brief, '--priority', 'P2', '--project', p.file, '--state', state, '--as', by], { state });
    if (!r.run) return no(r.reason?.text ?? r.out.split('\n').at(-1));   // the error is the last line (clierr.mjs)
    hostWrite(state, { type: 'chop', row: { ev: 'start', kind: t.kind, key: t.key, words: t.words, lane, run: r.run, by } });
    pickNext(state, look, now);
    return { lane, run: r.run };
  } catch (e) { return no(e.message); }
}
/** the daily look: the next target, started when nothing holds it (chopWait) -> the words */
export function dailyChop(p, state, { now = Date.now(), cli, symbolsOf } = {}) {
  const look = lookForChop(p, state, { now, symbolsOf });
  if (!look.target) return 'chop: no target';
  const wait = chopWait(state, p.policy, chopsOf(state).started, { now });
  if (wait) return `chop: next: ${look.target.words}; not started: ${wait}`;
  const r = startChop(p, state, look, { by: 'tick', cli });
  return r.run ? `chop: ${r.lane} queued (${r.run}): ${look.target.words}` : `chop: could not start ${r.why}`;
}
