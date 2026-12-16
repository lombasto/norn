// Start-up crash evidence and retry verdict (RM-b-131). The supervisor checks for an idle exit and decides whether to retry;
// the launcher uses the same clean-tree test under the worktree lock before starting the retry.
import fs from 'node:fs';
import path from 'node:path';
import { HANDOFF_FILE, resultDir, resultPath } from './result.mjs';
import { adapterFor, harnessOf } from './harness/index.mjs';
import { isLandingStage } from './usageguard.mjs';
import { takesDwarf } from './crew.mjs';

// RM-b-131: absence is evidence only when we could check. A CLI's separate stderr can explain
// a readiness failure; in a mixed stream even one diagnostic could instead be the first turn.
function startupFile(file) {
  try { return fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
const observed = d => d.session_id != null || d.usage != null || d.tokens != null || d.cost_usd != null || d.turns != null || d.tool != null;
export function startupIdle(spec, cmd, started, before, after) {
  try {
    const { state, run, log, final, notes } = spec;
    if (startupFile(resultPath(state, run)) || startupFile(path.join(resultDir(state, run), HANDOFF_FILE))) return false;
    const note = notes && startupFile(notes);
    if (note && (!note.isFile() || Math.max(note.mtimeMs, note.ctimeMs, note.birthtimeMs) >= started)) return false;
    const mixed = cmd.stdout === 'log', answer = startupFile(final);
    if ((!mixed && cmd.stdout !== 'final') || (mixed && (!Number.isInteger(before) || before !== after))) return false;
    if (!answer ? !mixed : !answer.isFile() || answer.size !== 0) return false;
    const output = fs.readFileSync(mixed ? log : final, 'utf8');
    const family = cmd.parse === 'none' ? harnessOf(spec.executor, spec.provider) : cmd.parse;
    return (mixed || !output.length) && !observed(adapterFor(family).parse(output));
  } catch { return false; }
}

// Missing is the default. A malformed value is distinct from an intentional zero for the log.
export function startupRetryMax(policy) {
  const n = policy?.startup_retry_max;
  return n === undefined ? 1 : n === 0 || n === 1 ? n : null;
}
export const cleanTree = d => !!d.branch && !!d.head && d.dirty?.files === 0 && d.dirty.untracked === 0;
export function startupCrash({ spec: s, start, end: e, exitMs, idle, classifierFailed, paused, prior }) {
  if (e.outcome !== 'crash' || !Number.isInteger(e.pid) || e.pid <= 0 || !Number.isInteger(e.exit) || !e.exit || e.exit === 143
      || e.signal || e.error || e.external_term || e.capped || e.cutoff || e.ctx_forced || e.paused || paused || e.swept || e.reap_error
      || classifierFailed || !idle || start?.state !== 'running' || !start.data || start.history?.some(h => h.ev === 'kill' || h.ev === 'lost')) return null;
  if (!s.lane || !s.stage || !s.brief || !s.worktree || s.lock === false || !takesDwarf(s) || isLandingStage(s.stage)
      || s.kind === 'talk' || s.critique || s.adopt || s.parent || s.resumeSid || s.resumeOf || s.resumes || s.nudge
      || s.slopOf || s.dodOf || s.fallbackOf || s.limitFallback || s.auth_requeues || !takesDwarf(start.data)
      || start.data.kind === 'talk' || start.data.parent || start.data.resume_of || start.data.resumes || start.data.fallback_of) return null;
  const elapsed_ms = exitMs - Date.parse(start.created);
  if (!Number.isFinite(exitMs) || !(elapsed_ms >= 0 && elapsed_ms <= 120000) || s.session_id || start.data.session_id
      || observed(e) || e.transcript || e.result || e.handoff || e.autofix || !cleanTree(e) || start.data.base !== e.head
      || (e.own_diff && Object.values(e.own_diff).some(Boolean))) return null;
  const source = start.data.requeue_of;
  if (source !== s.requeueOf || (source && (prior?.id !== source || prior.end?.startup_crash?.verdict !== 'eligible' || prior.end.swept))) return null;
  return { elapsed_ms, verdict: source ? 'exhausted' : startupRetryMax(s.policy) ? 'eligible' : 'off' };
}
