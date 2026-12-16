// Run facts (NORN-WATCH S5, D11): the sibling state dirs, and in them the pids of live runs and the worktrees of ended ones - what
// `norn doctor`'s stray list and the derelict sweep spare. Out of strays.mjs (the process listing behind killtree.mjs) and runs.mjs
// (tests/helpers/tmp.mjs reaches derelict.mjs), so neither drags records.mjs / runs.mjs into a small graph (tests/killtree.test.mjs).
// DWARVES S2 (2.2 R3-R5, R9): the facts a run's start and end record for the box score - pure functions over a brief's text, a file
// list, slop findings and folded runs; the start (runs.mjs) and the end (supervisor.mjs) read git themselves.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadState, idNum } from './records.mjs';
import { norm } from './strays.mjs';
import { findTranscript } from './harness/claude.mjs';
import { parseReady, inScope } from './ready.mjs';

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

// ---------- Evidence the sweep reads before it changes a run ----------
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; /* missing or torn evidence: try the next source */ } };
export const readRunSpec = (state, run) => readJson(path.join(state, 'runs', run + '.spec.json'));
// The second signal (owner report 2026-11-19): a stale .hb alone is never a death. The run's own output (its log, its transcript, the
// newest mtime) -> ms, or null when there is none. Spec fields fill in what the start record lacks (projectsDir is the spec's only).
export function runActivityMs(state, it) {
  const spec = readRunSpec(state, it.id) || {}, d = it.data || {};
  let t = null;
  for (const f of [d.log ?? spec.log, d.transcript ?? findTranscript(spec.projectsDir, d.session_id ?? spec.session_id)]) {
    if (!f) continue;
    try { const m = fs.statSync(f).mtimeMs; if (t === null || m > t) t = m; } catch { /* no mtime yet: try the other output */ }
  }
  return t;
}

// ---------- DWARVES S2: box-score facts (pure) ----------
// a numbered item of the Build list: "1. ..." / "2) ..." at the margin (a nested list is the item's own detail)
const ITEM = /^\d+[.)]\s/;
/** a brief's size -> { bytes, items (numbered items under ## Build), scope_globs, tests (a Tests line is there), sha (sha1 of the text) } */
export function briefStats(text) {
  const t = String(text ?? ''), r = parseReady(t);
  let inBuild = false, items = 0;
  for (const l of t.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(l)) inBuild = /^##\s+Build\b/i.test(l);
    else if (inBuild && ITEM.test(l)) items++;
  }
  return { bytes: Buffer.byteLength(t, 'utf8'), items, scope_globs: r.scope.length, tests: !!r.tests?.trim(), sha: crypto.createHash('sha1').update(t).digest('hex') };
}
/** how many of files (repo-relative) the Scope globs hold */
export const scopeFiles = (globs, files) => files.filter(f => inScope(f, globs)).length;
/** the slop findings a run added: { block, warn, info } over the findings whose fp the branch's previous check did not have; a rule
 * that could not run (unrun) is no finding of the run's */
export function slopCounts(findings, prevFps = []) {
  const prev = new Set(prevFps), out = { block: 0, warn: 0, info: 0 };
  for (const f of findings) { const k = String(f.level).toLowerCase(); if (!f.unrun && !prev.has(f.fp) && k in out) out[k]++; }
  return out;
}
/** R9 rework: the latest earlier run of the same lane and stage that ended done or was ruled landed -> its id, else null. A resume
 * (resumeOf) continues its run: no redo. id: the new run's (absent at start: every run on record is earlier) */
export function redoOf(runs, { lane, stage, id, resumeOf }) {
  if (resumeOf || !lane) return null;
  const hit = runs.filter(r => r.kind === 'run' && r.id !== id && r.data.lane === lane && (r.data.stage ?? null) === (stage ?? null) && r.data.kind !== 'checkin'
    && (r.end?.outcome === 'done' || r.landed) && (!id || idNum(r.id) < idNum(id)));
  return hit.sort((a, b) => idNum(b.id) - idNum(a.id))[0]?.id ?? null;
}
