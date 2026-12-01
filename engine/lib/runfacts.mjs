// Run facts (NORN-WATCH S5, D11): the sibling state dirs, and in them the pids of live runs and the worktrees of ended ones - what
// `norn doctor`'s stray list and the derelict sweep spare. Out of strays.mjs (the process listing behind killtree.mjs) and runs.mjs
// (tests/helpers/tmp.mjs reaches derelict.mjs), so neither drags records.mjs / runs.mjs into a small graph (tests/killtree.test.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { loadState } from './records.mjs';
import { norm } from './strays.mjs';

/** the state dir and every sibling state dir with runs.jsonl: the projects that share this machine's worker caps (D11) */
export function projectStates(state) {
  const parent = path.dirname(path.resolve(state));
  const states = new Set([path.resolve(state)]);
  for (const d of fs.existsSync(parent) ? fs.readdirSync(parent) : []) if (fs.existsSync(path.join(parent, d, 'runs.jsonl'))) states.add(path.join(parent, d));
  return [...states];
}
// a heartbeat's supervisor + executor pids; a torn file (a beat mid-write) or no hb dir adds none, and the next sweep reads it again
const hbPids = s => { const out = [], read = f => { try { return JSON.parse(fs.readFileSync(path.join(s, 'hb', f), 'utf8')); } catch { return {}; } };
  let files = []; try { files = fs.readdirSync(path.join(s, 'hb')); } catch { return out; }
  for (const h of files.map(read)) for (const p of [h.pid, h.supervisor_pid]) if (Number.isInteger(p)) out.push(p);
  return out; };
// an unreadable state dir has no ended runs: its worktrees count as nobody's, the next sweep reads it again
const runsIn = s => { try { return Object.values(loadState(s).items).filter(i => i.kind === 'run'); } catch { return []; } };
/** live run pids + ended runs' worktrees of the given state dirs */
export function runFacts(stateDirs) {
  const live = new Set(), ended = [];
  for (const s of stateDirs) {
    for (const p of hbPids(s)) live.add(p);
    const runs = runsIn(s), busy = new Set(runs.filter(r => r.state === 'running').map(r => norm(r.data.worktree)));
    for (const r of runs) if (r.data.worktree && !['running', 'queued'].includes(r.state) && !busy.has(norm(r.data.worktree))) ended.push({ run: r.id, worktree: norm(r.data.worktree), ts: r.updated || r.created });
  }
  return { live, ended };
}
