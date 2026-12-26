// RM-44 stage A (audit D1): the merge doors fail closed. merge-brief and merge-land (the queue's landing too: landing.mjs)
// pass a head only on a stored check of (branch, base, head, selected rules) - checks.jsonl, written by hostWrite - and run the check
// (3-10 s) when none fits. A branch with no hold entry is no pass: the hold view is for people, the stored check is the gate.
import { gitRun, slopCheck, rulesHash } from './check.mjs';
import { makeTool } from './tools.mjs';
import { hostWrite, storedCheck, unwaived, findingLine, isAsk, asksOn } from './host.mjs';
import { mainBase, projectSlop } from './runend.mjs';

/**
 * doorCheck({ state, repo, branch, head, projectDir, rules?, tool, main, remote }) -> { check (the stored line), open (its BLOCKs no waiver
 * covers), asks (the second voice's findings in it, host.mjs asksOn: they hold nothing), ran (the check ran now) }. The diff starts at
 * head's merge base with main. Throws when the head or main cannot be read: a door that cannot check does not pass.
 */
export function doorCheck({ state, repo, branch, head, projectDir = null, rules = null, tool = makeTool(), main = 'main', remote = 'origin' }) {
  const ps = projectSlop({ state, branch, projectDir }), set = rules || ps.rules;   // the project's effective rules: the hash the run end stored
  const H = gitRun(repo, ['rev-parse', '--verify', `${head}^{commit}`]).trim(), B = mainBase(repo, H, { main, remote });
  if (!B) throw new Error(`slop: no ${main} with a common history to diff ${branch} ${H.slice(0, 7)} against`);
  let check = storedCheck(state, { branch, base: B, head: H, hash: rulesHash(set) }), ran = false;
  if (!check) {
    const r = slopCheck({ repo, base: B, head: H, tool, state, ...ps, rules: set });
    check = hostWrite(state, { type: 'check', branch, base: r.base, head: r.head, hash: r.hash, blocks: r.blocks, findings: r.findings }).check;
    ran = true;
  }
  return { check, open: unwaived(state, check.findings.filter(f => f.new && f.level === 'BLOCK' && !f.shadow)), asks: asksOn(state, branch, check.findings), ran };
}

/** the PR body's words on a passed door (RM-44 B): the WARN findings of the stored check at that head, one line each, then the second voice's
 *  that are still in the diff, each with its author's answer */
export function doorWarns(d) {
  const w = d.check.findings.filter(f => f.new !== false && f.level === 'WARN' && !f.shadow && !isAsk(f)), at = d.check.head.slice(0, 7);
  return [...(w.length ? [`SloppaChoppa at ${at}: ${w.length} WARN finding(s) (they do not hold the merge):`, ...w.map(f => '- ' + findingLine(f))] : [`SloppaChoppa at ${at}: no WARN finding.`]),
    ...(d.asks.length ? [`The second voice asked the author about ${d.asks.length} place(s) still in the diff:`, ...d.asks.map(f => `- ${findingLine(f)}\n  ${f.answer ? `Answer: ${f.answer}` : 'Not answered.'}`)] : [])].join('\n');
}

/** the refusal words of a door: null (pass) or "N open slop BLOCK finding(s) at <sha7>: <first lines>" */
export function doorWhy(d) {
  if (!d.open.length) return null;
  return `${d.open.length} open slop BLOCK finding(s) at ${d.check.head.slice(0, 7)} - fix them (norn slop check in its worktree) or waive each (norn rec add waiver): ${d.open.map(findingLine).join('; ')}`;
}
