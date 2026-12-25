// The lib CLIs as commands (W9B, PLAN-W9 3.3): slop, tests, code, eval and relocate keep their code in engine/lib; this module holds
// the adapters that hand each one the CLI's env, output and project resolution, so norn.mjs names none of them.
import fs from 'node:fs';
import path from 'node:path';
import { ConfigError, metaRoot } from '../../lib/config.mjs';
import { evalCmd, EVAL_USAGE } from '../../lib/eval/cli.mjs';
import { slopCmd, SLOP_USAGE } from '../../lib/slop/cli.mjs';
import { testsCmd } from '../../lib/testscli.mjs';
import { codeCmd } from '../../lib/codecli.mjs';
import { RELOCATE_USAGE, relocateCmd } from '../../lib/relocate.mjs';
import { where } from './shared.mjs';

// slop, tests, and code call back into where(): a ConfigError (bad --project) is exit 2 and one error line, never a stack trace
function delegateLib(run, err) {
  const configExit = e => { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; };
  try { const c = run(); return c instanceof Promise ? c.catch(configExit) : c; } catch (e) { return configExit(e); }
}

// eval replays against copies; the live state dirs of this install are the ones it must never write
function evalRun(a, e, o, r) {
  const sd = path.join(metaRoot(e), 'state');
  const live = fs.existsSync(sd) ? fs.readdirSync(sd).map(x => path.join(sd, x)) : [];
  return evalCmd(a, { out: o, err: r, liveStates: [...live, ...(e.META_STATE ? [e.META_STATE] : [])] });
}

export const COMMANDS = {
  // slop's own: outside a run with nothing named it checks the bare repo (null), never the only registered project; else where()'s order
  slop: { run: (a, e, o, r) => delegateLib(() => slopCmd(a, { env: e, out: o, err: r, where: f => (f.project || f.state || e.META_STATE || e.META_PROJECT || e.META_RUN_STATE ? where(f, e) : null) }), r), usage: SLOP_USAGE, help: [['Plan and land work', 165, 'norn slop                         SloppaChoppa: check a branch, fix, the rule list (rules), line counts, the meter, the daily report']] },
  tests: { run: (a, e, o, r) => delegateLib(() => testsCmd(a, { out: o, err: r, env: e, where: f => where(f, e) }), r), help: [['Plan and land work', 160, 'norn tests                        the test files: run them through the result cache, which ones cover a file, their cases and times, the merge check, CI\'s results']] },
  code: { run: (a, e, o, r) => delegateLib(() => codeCmd(a, { out: o, err: r, where: f => where(f, e) }), r), help: [['Plan and land work', 170, 'norn code                         the code history (per tracked file lines, growth, churn, fan-in) and import-graph map: the Code page\'s data']] },
  eval: { run: evalRun, usage: EVAL_USAGE, help: [['Plumbing', 160, 'norn eval                        replay check-ins against a copy of a state dir']] },
  relocate: { run: (a, e, o, r) => relocateCmd(a, e, o, r), usage: RELOCATE_USAGE, help: [['Machine', 80, 'norn relocate                    move this install to a new folder (a dry run; --apply moves it, repairs every worktree, runs doctor)']] },
};
