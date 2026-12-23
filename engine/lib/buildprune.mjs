// buildprune BP1 (RM-b-119): a lane worktree stays on disk long after its last run, and its build output with it (89 worktrees held
// 1.1 TB on one project, nearly all of it one target/ each). A project opts in by naming its build folders (project.json build_dirs,
// paths relative to a worktree's root; none = nothing is ever removed, Norn guesses no name); `norn lane prune` removes them from the
// worktrees its lane records name, while the lane is idle. Never the project's own checkout, the merge queue's worktree or any
// repository's own checkout (.git a folder), never a lane whose state (lanestate.mjs, the one reading) is not on ELIGIBLE or unknown,
// whose last run is inside the quiet time or that a live claim holds, never a link, a folder git tracks a file in (any letter case) or
// one whose real path leaves the worktree. Each removal is a line of <state>/buildprune.jsonl with the role that ran it (no default).
// BP2: the tick runs the same plan once an hour (tickPrune) with one more guard, the lane's idle age (policy.build_prune.idle_hours).
// BP3: a run of the lane not ended (lifecycle.mjs LIVE, whatever its heartbeat) keeps it; a pass the time cap cut starts the next one at
// the lane it did not reach (<state>/buildprune.next), wrapping around to the first.
//   buildDirProblem(entry)                    -> why the entry is refused (it names the entry) | null
//   prunePlan(p, { name, apply, by, states, idleHours, until, from }) -> { dirs, rows: [{ lane, entry, path, bytes, more, idle_h, act: goes|kept|removed|partly, why, code }], code, left, next }
//   tickPrune(p, state, { now, ... })         -> a tick.log line | null;  pruneDoctorLines(p) -> norn doctor's [{ level, text }]
import fs from 'node:fs';
import path from 'node:path';
import { loadState, holdOf, holdWho, hhmm, laneId } from './records.mjs';
import { laneWorld, lanesState } from './lanestate.mjs';
import { lanePolicy, LIVE } from './lifecycle.mjs';
import { pathKey, realPath, fwd } from './config.mjs';
import { makeGit } from './dlvgit.mjs';
import { mergeConfig } from './mergecfg.mjs';
import { withDefaults } from './policy.mjs';
import { endMs } from './runchain.mjs';

export class PruneError extends Error {}
// the lane states whose folders may go; any other (busy, away, new, applying, one added later) keeps them: a new state is safe by default
const ELIGIBLE = ['idle', 'finished', 'parked', 'waits-you', 'stopped', 'failed', 'off-main', 'archived'];
const QUIET_MIN = 15;   // a run started or ended this recently may be followed by its hand-off, resume or landing (one was seen 23 s apart)
export const PRUNE_PASS_MS = 120000;   // the tick's pass starts no folder past this (one removal of 20 GB can take minutes); the next tick goes on
const HOUR = 3600e3;
export const SIZE_MS = 20000;   // a folder's size walk stops here: the row says "at least"
const SKIP = ['ENOENT', 'EPERM', 'EACCES', 'EBUSY'];   // the size walk skips an entry gone or refused (a kept lane's build writes meanwhile)

/** a build_dirs entry -> why it is refused | null. Segments of letters, digits, . _ - joined by /; no . or .. segment, no .git segment in any case */
export function buildDirProblem(e) {
  const s = String(e).split('/');
  if (typeof e !== 'string' || !s.every(x => /^[A-Za-z0-9._-]+$/.test(x) && x !== '.' && x !== '..')) return `build_dirs entry "${e}" is no plain relative path (segments of letters, digits, . _ - joined by /)`;
  return s.some(x => x.toLowerCase() === '.git') ? `build_dirs entry "${e}" names a .git folder` : null;
}

/** dir -> { bytes, more }: the files' sizes by lstat, no link followed; more = the walk stopped at the deadline or skipped an entry (at least bytes) */
export function dirSize(dir, deadline = Date.now() + SIZE_MS, io = fs) {
  let bytes = 0, skipped = false;
  // an entry gone or refused between the listing and its read: skipped, the size becomes a lower bound; any other error throws
  const read = f => { try { return f(); } catch (e) { if (!SKIP.includes(e.code)) throw e; skipped = true; return null; } };
  const walk = d => {
    for (const e of read(() => io.readdirSync(d, { withFileTypes: true })) ?? []) {
      if (Date.now() > deadline) return true;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (walk(p)) return true; } else bytes += read(() => io.lstatSync(p).size) ?? 0;
    }
    return false;
  };
  const more = walk(dir);
  return { bytes, more: more || skipped };
}

// the newest start or end event of the lane's runs, else its lane record's created; null = neither known. The quiet time and the tick's
// idle age both read it
const lastActive = (l, runs) => { const t = runs.flatMap(r => [endMs(r), Date.parse(r.history?.findLast(h => h.ev === 'start')?.ts ?? '')]).filter(Number.isFinite); return t.length ? Math.max(...t) : l?.created ? Date.parse(l.created) : null; };
// why the lane's folders stay | null (wt: its worktree's path key). idleHours null: the hand command (no age rule); a number: the tick's
// rule, the age checked last (every check here is cheap: no git, no walk)
function laneWhy(own, l, wt, st, now, last, idleHours, runs) {
  const g = fs.lstatSync(path.join(l.data.worktree, '.git'), { throwIfNoEntry: false });
  if (wt === own.root) return "the project's own checkout";
  if (wt === own.mq) return "the merge queue's worktree";
  if (!g) return 'no git worktree';
  if (g.isDirectory()) return "a repository's own checkout, not a lane worktree";   // a linked worktree's .git is a file
  if (!st) return 'its state is not known';
  if (!ELIGIBLE.includes(st.state)) return `the lane is ${st.state}: ${st.reason}`;
  const r = runs.find(x => LIVE.includes(x.state));   // whatever the lane's state reads
  if (r) return `its run ${r.id} has not ended (${r.state})`;
  if (last !== null && now - last < QUIET_MIN * 60000) return `its last run ended ${Math.floor((now - last) / 60000)} min ago (a hand-off, a resume or a landing may follow)`;
  const h = holdOf(l, now);
  if (h) return `claimed by ${holdWho(h)} until ${hhmm(h.until)} (norn lane claim)`;
  if (idleHours === null) return null;
  if (last === null) return 'its age is not known';
  return now - last < idleHours * HOUR ? `idle ${Math.floor((now - last) / HOUR)} h, under the ${idleHours} h of policy.build_prune.idle_hours` : null;
}
// why one existing folder stays | null: a link (never followed), not a folder, its real path outside the worktree, a file git tracks under
// the entry in any letter case (on Windows TARGET is the folder target, and a plain pathspec misses its files)
function dirWhy(wt, entry, dir, git) {
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink()) return 'a link (symbolic link or junction): never followed';
  if (!st.isDirectory()) return 'not a folder';
  const root = pathKey(wt), real = pathKey(dir);
  if (!real.startsWith(root + '/')) return `its real path ${fwd(realPath(dir))} is outside the worktree`;
  const ls = git(wt, ['ls-files', '--', `:(icase)${entry}`], { allowFail: true });
  return ls === null ? 'git could not list its files' : ls.trim() ? 'git tracks files in it' : null;
}

const nameOf = l => l.data.name ?? l.id.slice(2);
// every lane record that names one worktree (recs, its path key k) must pass: nothing keeps two from naming one path (lanenew.mjs derives
// it from the name; an id of the solo form L:x and the synced form L:<home>/x share it) -> { last: the first record's, why | null }
function worktreeWhy(x, recs, k, own, now, idleHours) {
  const cs = recs.map(m => { const n = nameOf(m), l = x.items[m.id], runs = Object.values(x.items).filter(r => r.kind === 'run' && r.data?.lane === n), last = lastActive(l, runs); return { n, last, why: laneWhy(own, l, k, x.st.get(n), now, last, idleHours, runs) }; });
  const bad = cs.find(c => c.why);
  return { last: cs[0].last, why: !bad ? null : bad === cs[0] ? bad.why : `lane ${bad.n} names this worktree too: ${bad.why}` };
}
// one existing folder's row (c: its worktree's check): sized (by the tick only when it is about to go: the walk is the pass's cost), with
// apply removed and logged
function folderStep(p, lane, entry, wt, dir, c, { apply, by, now, git, size, idleHours }) {
  const r = { lane, entry, path: fwd(dir), bytes: null, more: false, idle_h: c.last === null ? null : Math.floor((now() - c.last) / HOUR), act: 'kept', why: c.why ?? dirWhy(wt, entry, dir, git), code: null };
  if (!isLink(dir) && (idleHours === null || !r.why)) Object.assign(r, size(dir));
  if (r.why) return r;
  r.act = 'goes';
  if (!apply) return r;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { return Object.assign(r, { act: 'partly', code: e.code ?? 'ERROR' }); }   // a file in use: this folder stays partly removed, the next goes on
  r.act = 'removed';
  fs.appendFileSync(logFile(p.state), JSON.stringify({ ts: new Date(now()).toISOString(), lane: r.lane, entry: r.entry, bytes: r.bytes, ...(r.more ? { more: true } : {}), by }) + '\n');
  return r;
}
// load (the state read) and size (the folder walk) are injectable so a test can count or fail them; until = the time cap (tickPrune);
// from = the lane id the pass starts at, the lanes before it last; next = the lane the cap left unreached
export function prunePlan(p, { name = null, apply = false, by, now = () => Date.now(), git = makeGit(), states = world => lanesState(world, { all: true }), load = loadState, size = dirSize, idleHours = null, until = Infinity, from = null } = {}) {
  if (apply && !by) throw new PruneError('a removal names the role that runs it: no by given');   // before any read: no log line without a role
  const dirs = p.build_dirs || [];
  for (const e of dirs) { const w = buildDirProblem(e); if (w) throw new PruneError(w); }
  const read = () => { const items = load(p.state).items; return { items, st: new Map(states(laneWorld(p.state, { now: now(), policy: lanePolicy(p.policy) })).map(s => [s.lane, s])) }; };
  let w = read();
  const all = Object.values(w.items).filter(l => l.kind === 'lane' && l.data?.worktree), key = new Map(all.map(l => [l.id, pathKey(l.data.worktree)])), seen = new Set();
  const ls = all.filter(l => name === null || l.id === laneId(name, p.state)), i = Math.max(0, ls.findIndex(l => l.id === from)), lanes = [...ls.slice(i), ...ls.slice(0, i)];
  if (name !== null && !lanes.length) throw new PruneError(`no lane ${name} with a worktree in ${p.name}`);
  const rows = [], own = { root: pathKey(p.root), mq: pathKey(mergeConfig(p).scratch) }; let left = null;   // read once: a real path per lane costs
  for (const l0 of dirs.length ? lanes : []) {
    const lane = nameOf(l0), wt = l0.data.worktree, k = key.get(l0.id);
    if (seen.has(k)) continue;   // one worktree, one set of rows
    seen.add(k);
    const here = dirs.map(entry => ({ entry, dir: path.join(wt, entry) })).filter(x => fs.existsSync(x.dir) || isLink(x.dir));
    if (!here.length) continue;
    const recs = [l0, ...all.filter(m => m !== l0 && key.get(m.id) === k)];
    let c = worktreeWhy(w, recs, k, own, now(), idleHours);
    if (apply && !c.why) c = worktreeWhy(w = read(), recs, k, own, now(), idleHours);   // a lane that passes is checked again on a fresh read just before its folders go
    for (const { entry, dir } of here) {
      if (now() >= until) { left = l0.id; break; }   // the time cap: no new folder; the one removed before it is finished
      rows.push(folderStep(p, lane, entry, wt, dir, c, { apply, by, now, git, size, idleHours }));
    }
    if (left) break;
  }
  return { dirs, rows, code: rows.some(r => r.act === 'partly') ? 1 : 0, left: left !== null, next: left };
}
const logFile = state => path.join(state, 'buildprune.jsonl'), idleHoursOf = p => withDefaults({ policy: p.policy || {} }).policy.build_prune.idle_hours;

/**
 * the tick's pass (tick.mjs phase prune, after the tick lock is let go): the plan with apply, by tick and the idle age, at most once an
 * hour - the mark is written before the state is read, so a tick that overlaps a running pass finds it and returns. Stopped at the time
 * cap, the mark goes and buildprune.next names the lane it did not reach: the next tick goes on there. No build_dirs or idle_hours 0: nothing read, no mark. -> a tick.log line | null (none removed)
 */
export function tickPrune(p, state, { now = () => Date.now(), ...o } = {}) {
  const h = idleHoursOf(p), mark = path.join(state, 'buildprune.started'), nf = path.join(state, 'buildprune.next');
  if (!p.build_dirs?.length || !h) return null;
  const t0 = now();
  if (t0 - Number(fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : 0) < HOUR) return null;
  fs.writeFileSync(mark, String(t0));
  const r = prunePlan({ ...p, state }, { ...o, now, apply: true, by: 'tick', idleHours: h, until: t0 + PRUNE_PASS_MS, from: fs.existsSync(nf) ? fs.readFileSync(nf, 'utf8') : null });
  if (r.left) { fs.rmSync(mark, { force: true }); fs.writeFileSync(nf, r.next); } else fs.rmSync(nf, { force: true });
  const gone = r.rows.filter(x => x.act === 'removed'), part = r.rows.filter(x => x.act === 'partly').length;
  if (!gone.length && !part && !r.left) return null;
  return `prune: removed ${gone.length} build folder${gone.length === 1 ? '' : 's'} (${human(gone.reduce((a, x) => a + x.bytes, 0), gone.some(x => x.more))}) of lanes ${[...new Set(gone.map(x => x.lane))].join(', ') || '-'}`
    + `${part ? `; ${part} not fully removed (a file in use)` : ''}${r.left ? '; stopped at the time cap, the next tick goes on' : ''}`;
}

/** norn doctor (setup.mjs): one line for a project that names build_dirs - the folders, the age in force, the removals of the last 7 days (the log; no walk) */
export function pruneDoctorLines(p, now = Date.now()) {
  const dirs = p.build_dirs || [], h = idleHoursOf(p);
  if (!dirs.length) return [];
  const f = logFile(p.state), wk = (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n') : []).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; /* an empty or torn line: not a removal */ } }).filter(x => now - Date.parse(x.ts) < 7 * 24 * HOUR);
  return [{ level: 'ok', text: `${p.name}: build folders ${dirs.join(', ')}: ${h ? `the tick removes them from lanes idle ${h} h or more (policy.build_prune.idle_hours)` : 'the tick removes none (policy.build_prune.idle_hours 0)'}; last 7 days: ${wk.length} removed, ${human(wk.reduce((a, x) => a + (x.bytes ?? 0), 0), false)}` }];
}
const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { /* lstat failed: nothing is at the path, so no link; the lane skips it */ return false; } };

/** bytes in words; more: the count stopped early */
export const human = (b, more) => `${more ? 'at least ' : ''}${b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(1)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(1)} GB`}`;
const SAYS = { goes: () => 'would go', removed: () => 'removed', kept: r => `kept: ${r.why}`, partly: r => `not fully removed (${r.code}): a file in it is in use` };
/** the plan as lines: one per lane folder, the lane first (tests and BP2's callers read these words) */
export const pruneLines = (p, { dirs, rows }) => (!dirs.length ? [`${p.name} names no build folders (project.json build_dirs): nothing is removed`]
  : !rows.length ? [`no lane worktree of ${p.name} holds ${dirs.join(', ')}`] : rows.map(r => `${r.lane} ${r.entry} ${r.bytes === null ? '-' : human(r.bytes, r.more)} ${SAYS[r.act](r)}${r.act === 'goes' && r.idle_h !== null ? ` (idle ${r.idle_h} h)` : ''}`));
