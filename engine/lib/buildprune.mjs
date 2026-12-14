// buildprune BP1 (RM-b-119): a lane worktree stays on disk long after its last run, and its build output with it (89 worktrees held
// 1.1 TB on one project, nearly all of it one target/ each). A project opts in by naming its build folders (project.json build_dirs,
// paths relative to a worktree's root; none = nothing is ever removed, Norn guesses no name); `norn lane prune` removes them from the
// worktrees its lane records name, while the lane is idle. Never the project's own checkout or the merge queue's worktree, never a lane
// whose state (lanestate.mjs, the one reading) is busy or that a live claim holds, never a link, a folder git tracks a file in or one
// whose real path leaves the worktree. Each removal is a line of <state>/buildprune.jsonl.
//   buildDirProblem(entry)            -> why the entry is refused (it names the entry) | null
//   prunePlan(p, { name, apply, by }) -> { dirs, rows: [{ lane, entry, path, bytes, more, act: goes|kept|removed|partly, why, code }], code }
import fs from 'node:fs';
import path from 'node:path';
import { loadState, holdOf, holdWho, hhmm, laneId } from './records.mjs';
import { laneWorld, lanesState } from './lanestate.mjs';
import { lanePolicy } from './lifecycle.mjs';
import { pathKey, realPath, fwd } from './config.mjs';
import { makeGit } from './dlvgit.mjs';
import { mergeConfig } from './mergecfg.mjs';

export class PruneError extends Error {}
// the lane states that keep a lane's folders: a run running, starting, queued (held / starting), paused or landing; away = a run of
// another home may use it, unknown here
const BUSY = ['running', 'starting', 'held', 'paused', 'landing', 'away'];
export const SIZE_MS = 20000;   // a folder's size walk stops here: the row says "at least"

/** a build_dirs entry -> why it is refused | null. Segments of letters, digits, . _ - joined by /; no . or .. segment, nothing under .git */
export function buildDirProblem(e) {
  const s = String(e).split('/');
  if (typeof e !== 'string' || !s.every(x => /^[A-Za-z0-9._-]+$/.test(x) && x !== '.' && x !== '..')) return `build_dirs entry "${e}" is no plain relative path (segments of letters, digits, . _ - joined by /)`;
  return s[0] === '.git' ? `build_dirs entry "${e}" is under .git` : null;
}

/** dir -> { bytes, more }: the files' sizes by lstat, no link followed; more = the walk stopped at the deadline (at least bytes) */
export function dirSize(dir, deadline = Date.now() + SIZE_MS) {
  let bytes = 0;
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (Date.now() > deadline) return true;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (walk(p)) return true; } else bytes += fs.lstatSync(p).size;
    }
    return false;
  };
  const more = walk(dir);
  return { bytes, more };
}

// why the lane's folders stay | null; read fresh for each lane when removing (its state may change between two lanes)
function laneWhy(p, l, st, now) {
  const wt = pathKey(l.data.worktree);
  if (wt === pathKey(p.root)) return "the project's own checkout";
  if (wt === pathKey(mergeConfig(p).scratch)) return "the merge queue's worktree";
  if (BUSY.includes(st?.state)) return `the lane is ${st.state}: ${st.reason}`;
  const h = holdOf(l, now);
  return h ? `claimed by ${holdWho(h)} until ${hhmm(h.until)} (norn lane claim)` : null;
}
// why one existing folder stays | null: a link (never followed), not a folder, its real path outside the worktree, a file git tracks
function dirWhy(wt, entry, dir, git) {
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink()) return 'a link (symbolic link or junction): never followed';
  if (!st.isDirectory()) return 'not a folder';
  const root = pathKey(wt), real = pathKey(dir);
  if (!real.startsWith(root + '/')) return `its real path ${fwd(realPath(dir))} is outside the worktree`;
  const ls = git(wt, ['ls-files', '--', entry], { allowFail: true });
  return ls === null ? 'git could not list its files' : ls.trim() ? 'git tracks files in it' : null;
}

export function prunePlan(p, { name = null, apply = false, by = 'owner', now = () => Date.now(), git = makeGit() } = {}) {
  const dirs = p.build_dirs || [];
  for (const e of dirs) { const w = buildDirProblem(e); if (w) throw new PruneError(w); }
  const read = () => { const items = loadState(p.state).items; return { items, st: new Map(lanesState(laneWorld(p.state, { now: now(), policy: lanePolicy(p.policy) }), { all: true }).map(s => [s.lane, s])) }; };
  let w = read();
  const lanes = Object.values(w.items).filter(l => l.kind === 'lane' && l.data?.worktree && (name === null || l.id === laneId(name, p.state)));
  if (name !== null && !lanes.length) throw new PruneError(`no lane ${name} with a worktree in ${p.name}`);
  const rows = [];
  for (const l0 of dirs.length ? lanes : []) {
    const lane = l0.data.name ?? l0.id.slice(2), wt = l0.data.worktree, here = dirs.map(entry => ({ entry, dir: path.join(wt, entry) })).filter(x => fs.existsSync(x.dir) || isLink(x.dir));
    if (!here.length) continue;
    if (apply) w = read();   // the lane is checked again just before its folders go
    const why = laneWhy(p, w.items[l0.id], w.st.get(lane), now());
    for (const { entry, dir } of here) {
      const r = { lane, entry, path: fwd(dir), bytes: null, more: false, act: 'kept', why: why ?? dirWhy(wt, entry, dir, git), code: null };
      if (!isLink(dir)) Object.assign(r, dirSize(dir));
      rows.push(r);
      if (r.why) continue;
      r.act = 'goes';
      if (!apply) continue;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { Object.assign(r, { act: 'partly', code: e.code ?? 'ERROR' }); continue; }   // a file in use: this folder stays partly removed, the next goes on
      r.act = 'removed';
      fs.appendFileSync(path.join(p.state, 'buildprune.jsonl'), JSON.stringify({ ts: new Date(now()).toISOString(), lane, entry, bytes: r.bytes, ...(r.more ? { more: true } : {}), by }) + '\n');
    }
  }
  return { dirs, rows, code: rows.some(r => r.act === 'partly') ? 1 : 0 };
}
const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { /* lstat failed: nothing is at the path, so no link; the lane skips it */ return false; } };

const size = (b, more) => `${more ? 'at least ' : ''}${b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(1)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(1)} GB`}`;
const SAYS = { goes: () => 'would go', removed: () => 'removed', kept: r => `kept: ${r.why}`, partly: r => `not fully removed (${r.code}): a file in it is in use` };
/** the plan as lines: one per lane folder, the lane first (tests and BP2's callers read these words) */
export const pruneLines = (p, { dirs, rows }) => (!dirs.length ? [`${p.name} names no build folders (project.json build_dirs): nothing is removed`]
  : !rows.length ? [`no lane worktree of ${p.name} holds ${dirs.join(', ')}`] : rows.map(r => `${r.lane} ${r.entry} ${r.bytes === null ? '-' : size(r.bytes, r.more)} ${SAYS[r.act](r)}`));
