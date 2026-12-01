// header-agents S4a (RM-a-77, DEC-a-742): each home publishes the caps dispatch enforces on it, one <state>/caps.json per synced project,
// so the other home's head count can say "n of cap" (its caps live only in that machine's local/budget.json). Numbers only: no path, no
// secret, no account name (the own caps are the budget's max_<executor> keys, e.g. max_sol). sync.mjs publishHome writes the file before
// its walk (only when a value changed: an unchanged budget never makes the walk see a new file) and HOME_FILES carries it; the fetch
// copies it to <state>/homes/<h>/caps.json; homeCaps reads that copy (null when the other home published none: an older engine).
import fs from 'node:fs';
import path from 'node:path';
import { mergeWorkers } from './runs.mjs';
import { shareOf } from './share.mjs';
import { HOME_RE } from './records.mjs';

export const CAPS_FILE = 'caps.json';
const int = v => (Number.isInteger(v) ? v : null);
// the machine-wide caps, the rest of the budget's max_* keys are each executor's own cap (max_astra, max_sol, max_<typed executor>)
const POOL = ['max_claude_workers', 'max_codex'];
const ownCaps = b => Object.fromEntries(Object.keys(b ?? {}).filter(k => k.startsWith('max_') && !POOL.includes(k) && Number.isInteger(b[k])).sort().map(k => [k, b[k]]));

/** the caps in force for `project` on home `home` (budget = the machine budget dispatch reads): a missing cap = null = no cap */
export function effectiveCaps({ budget, project, home, now = Date.now() }) {
  const { reserve, ceiling } = shareOf(budget, project);
  return { at: new Date(now).toISOString(), home, project, max_claude_workers: int(budget?.max_claude_workers), merge_workers: mergeWorkers(budget),
    max_codex: int(budget?.max_codex), accounts: ownCaps(budget), reserve, ceiling };
}

const bare = c => JSON.stringify({ ...c, at: undefined });
const readObj = f => { try { const x = JSON.parse(fs.readFileSync(f, 'utf8')); return x && typeof x === 'object' && !Array.isArray(x) ? x : null; } catch { return null; } };
/** <stateDir>/caps.json = caps, unless the file holds the same values (its `at` aside) -> true when it wrote (temp file + rename) */
export function writeCaps(stateDir, caps) {
  const f = path.join(stateDir, CAPS_FILE), cur = readObj(f);
  if (cur && bare(cur) === bare(caps)) return false;
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(caps) + '\n'); fs.renameSync(tmp, f);
  return true;
}

/** home h's published caps for this project (its copy, <stateDir>/homes/<h>/caps.json) or null (none, unreadable, not an object) */
export const homeCaps = (stateDir, h) => (HOME_RE.test(String(h)) ? readObj(path.join(stateDir, 'homes', h, CAPS_FILE)) : null);
