// META-SLOP-A (REVIEW-FABLE 3.1-3.2): the run-end backstop. Every lane run end that leaves commits is checked on its branch's diff
// against main (the merge base; RM-44 D1: stopped, Done-red and hand-off too); a DONE's open BLOCK findings and the second voice's go
// back to the SAME lane as one resume with the list (the supervisor). The merge doors (door.mjs) check the head they merge.
// slop-rules-ui S4: a check with no project folder (the PR job) runs the project's published copy, slop-rules.json at its merge base.
import { execFile } from 'node:child_process';
import { gitRun, slopCheck, effectiveRules, fingerprint, rulesHash, matchAny } from './check.mjs';
import { loadState, loadShared } from '../records.mjs';
import { readText } from '../fsnap.mjs';
import { parseReady } from '../ready.mjs';
import { isWork } from '../gate.mjs';
import { isLandingStage } from '../usageguard.mjs';
import { makeTool } from './tools.mjs';
import { findingLine, explainLines, hostWrite, slopChecks, storedCheck, unwaived, voiceReadsToday, isAsk, openAsks, carriedOn } from './host.mjs';
import { parseRulesCopy, RULES_FILE } from './waivers.mjs';
import { voiceGate, leadLines, parseHunks } from './voice.mjs';
import { codeRisk } from '../coderisk.mjs';

/** main's sha: the remote's main first (it is the fresher), else the local branch, else null */
export function mainTip(repo, { main = 'main', remote = 'origin' } = {}) {
  for (const ref of [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`]) {
    const got = gitRun(repo, ['rev-parse', '--verify', '--quiet', ref], { ok: [0, 1] }).trim();
    if (got) return got;
  }
  return null;
}
/** the merge base of a commit with main (mainTip), or null (no main, or no common history) */
export function mainBase(repo, head = 'HEAD', o = {}) {
  const tip = mainTip(repo, o);
  return tip ? gitRun(repo, ['merge-base', head, tip], { ok: [0, 1] }).trim() || null : null;
}
/** the branch and merge base of a checkout against main, or null (no branch / no main) */
export function branchBase(repo, o = {}) {
  let branch;
  try { branch = gitRun(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).trim(); } catch { return null; }   // detached or not a repo: no lane branch
  if (branch === (o.main || 'main')) return null;
  const base = mainBase(repo, 'HEAD', o);
  return base ? { branch, base } : null;
}

// slop-rules-ui S4 (RM-39): the published rules copy at a commit -> text | null (none there). The PR job reads it at the merge base (a
// branch cannot loosen its own gate: K29 holds a change of it with no decision); the rule list reads it at main's tip, what the next PR's
// merge base holds. copyAtMainA: the same for a dashboard GET, on an async git (no sync process on the loop)
export const copyAt = (repo, rev) => gitRun(repo, ['show', `${rev}:${RULES_FILE}`], { ok: [0, 128] }) || null;
export function copyAtMain(repo, o) { const tip = mainTip(repo, o); return tip ? copyAt(repo, tip) : null; }
const gitA = (repo, args) => new Promise(res => execFile('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 16 << 20 }, (e, out) => res(e ? null : out)));
export async function copyAtMainA(repo, { main = 'main', remote = 'origin' } = {}) {
  for (const ref of [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`]) if ((await gitA(repo, ['rev-parse', '--verify', '--quiet', ref]))?.trim()) return (await gitA(repo, ['show', `${ref}:${RULES_FILE}`])) || null;
  return null;
}

/**
 * The project's side of every check (RM-45 + RM-44): its effective rule set (built-ins + <project folder>/rules/slop/ P-*.json +
 * overrides.json; S4: with no folder, copy - the published copy, parsed), K22's record resolver (state: the cited ids resolve there) and,
 * for a check of a branch, what the records know of it beside its diff: the second voice's findings from its last read (carried) and
 * whether it makes a chop (chop). The run end, the doors, the queue and a hand check all take it from here: the rule-set hash a stored
 * check carries is the one the door looks for, and no check stands in for one that knew more of the branch.
 */
export function projectSlop({ state = null, branch = null, projectDir = null, copy = null } = {}) {
  // K22 cites DEC / DIR / Q (the records) and RM (the roadmap items, a shared kind: every home's). Folded here, not through roadmap.mjs:
  // that module reaches the merge queue, which reaches this one (a K10 cycle).
  const items = state && { ...loadState(state).items, ...loadShared(state, 'item').items };
  return { rules: effectiveRules({ projectDir, copy }), resolve: items && (id => items[id]?.state ?? null), ...(items && branch ? { carried: carriedOn(state, branch), chop: chopOn(items, branch) } : {}) };
}
// the brief of the work on a branch says whether it is a chop (`Chop:`, ready.mjs): that of its lane's last run that started, but for a landing's, whose brief is about the merge
function chopOn(items, branch) {
  const all = Object.values(items), lane = all.find(x => x.kind === 'lane' && x.data?.branch === branch)?.data.name;
  const run = lane && all.findLast(({ kind, data: d, history }) => kind === 'run' && d.lane === lane && isWork(d) && d.brief && !isLandingStage(d.stage) && history.some(h => h.ev === 'start'));
  return !!run && !!parseReady(readText(run.data.brief)).chop;
}

/** check a checkout's committed branch: { branch, base, result } | null (no lane branch to check). state + projectDir: projectSlop;
 * no projectDir and no rules: the copy at the merge base (S4); brief: the run's brief text; machine false: skip the machine rules */
export function checkBranch({ repo, state = null, base = null, head = 'HEAD', rules, tool = makeTool(), projectDir = null, brief = null, machine = true } = {}) {
  const bb = base ? { branch: branchBase(repo)?.branch ?? null, base } : branchBase(repo);
  if (!bb) return null;
  const ps = projectSlop({ state, branch: bb.branch, projectDir, copy: projectDir || rules ? null : parseRulesCopy(copyAt(repo, bb.base)) });
  return { branch: bb.branch, base: bb.base, result: slopCheck({ repo, base: bb.base, head, tool, brief, machine, state, ...ps, rules: rules || ps.rules }) };
}

// no-shim S1 (RM-38, Q-b-150): the diff's first lead (leadLines: a shim-like code line by a model rule's leads, in that rule's files) or
// null - a short day's reads go to such a diff first (voiceGate); the lead itself is never a finding
function diffLead(repo, base, head, rules) {
  const m = rules.filter(r => r.kind === 'model' && r.leads?.length);
  if (!m.length) return null;
  const hunks = parseHunks(gitRun(repo, ['-c', 'core.quotepath=off', 'diff', '-U0', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-M', base, head]));
  return leadLines(hunks.filter(h => m.some(r => matchAny(r.files || ['**'], h.file))), m, matchAny)[0] || null;
}

// One run, one read: the second voice's findings stay with the branch (projectSlop: carried), and the quote check drops each whose line is
// no longer an added line (fixed). A run that was read (or `after`, the run it was started to finish: its open findings, its red Done
// check) is not read again, so a fix never draws a new list; a read that failed is no read.
// -> { tool (the check's), gate, t (the tool that counts the reads) }; no read: a tool with no voice
function secondVoice({ repo, state, base, head, branch, rules, voice, run, after, risk, now }) {
  const checks = slopChecks(state), models = new Set(rules.filter(r => r.kind === 'model').map(r => r.id));
  if (voice === false || checks.some(c => c.branch === branch && c.voice_reads && c.run && [run, after].includes(c.run) && !c.findings.some(f => f.unrun && models.has(f.rule)))) { const t = makeTool(); return { tool: t, gate: null, t }; }
  const used = voice ? voiceReadsToday(state, now) : 0, gate = voice ? voiceGate({ risk, cap: voice.cap, used, checks, now, lead: diffLead(repo, base, head, rules) }) : null;
  const t = makeTool({ voice, used }), skip = !voice ? 'no second voice is routed for this run' : !gate.read ? gate.why : null;   // the voice's daily cap: today's reads so far
  return { tool: (rule, ...a) => { if (skip && rule.kind === 'model') throw new Error(skip); return t(rule, ...a); }, gate, t };
}

/** SloppaChoppa 2 S2: a run's branch check, once per (branch, base, head, selected rules) - `norn done` runs it in the worker's session, the run end
 * reads the check stored at that head instead of running it again. With a voice routed only a line endCheck stored with one (voice_routed)
 * stands in: a hand `norn slop check` at the same head has no voice (makeTool throws for the model rules), so taking it would skip the
 * run's one read (slop-here S1: 106 of 592 run ends); with none routed a full check of this diff suffices. -> null (no lane branch, or no commits past main) |
 * { branch, check (the stored line), open (its BLOCKs no waiver covers), asks (the second voice's findings the author has neither fixed nor
 * answered, host.mjs openAsks), result (slopCheck's; null = read from the store), risk (the one-line risk rank, coderisk.mjs), gate
 * (voiceGate's answer, a diff with a lead read first; null = no voice, or this run was read) }. The voice reads only when the gate says read: a
 * skipped diff's model rules are the WARN "could not run: skipped by the risk rank: ..." with the gate's words. A run end with no route
 * asks them too (the wrapper: a run end is where they read, so no voice there is a miss, not a design): each is the WARN "could not run:
 * no second voice is routed for this run". voice false = an end nobody is handed a list at (stopped, a hand-off, a landing: it wrote none of
 * the code): the model rules are not asked, asks is empty, and what the branch still has open goes to its next DONE. Throws as checkBranch. */
export function endCheck({ repo, state, projectDir = null, voice = null, brief = null, lane = null, run = null, after = null, now = Date.now() }) {
  const bb = branchBase(repo), head = bb && gitRun(repo, ['rev-parse', 'HEAD']).trim();
  if (!bb || bb.base === head) return null;
  const rules = projectSlop({ projectDir }).rules, had = storedCheck(state, { ...bb, head, hash: rulesHash(rules), voice });
  let rk;
  try { rk = codeRisk({ dir: repo, state, base: bb.base, head }); } catch (e) { const w = String(e.stderr || e.message).trim().split('\n')[0]; rk = { pct: null, na: w, line: `risk rank n/a: ${w}` }; }
  const risk = rk.line, asked = fs_ => (voice === false ? [] : openAsks(state, bb.branch, fs_));
  if (had) return { branch: bb.branch, check: had, open: unwaived(state, had.findings.filter(f => f.new && f.level === 'BLOCK' && !f.shadow)), asks: asked(had.findings), result: null, risk, gate: null };
  const v = secondVoice({ repo, state, ...bb, head, rules, voice, run, after, risk: rk, now });
  const c = checkBranch({ repo, state, base: bb.base, head, rules, projectDir, tool: v.tool, brief }), asks = asked(c.result.findings);
  // dated by now, the clock voiceReadsToday counted on: a read spent here is in the next run end's day, so its gate says the reads left before its own
  return { branch: c.branch, asks, ...hostWrite(state, { type: 'check', branch: c.branch, lane, run, base: c.base, head: c.result.head, hash: c.result.hash, blocks: c.result.blocks, findings: c.result.findings, voice_reads: v.t.reads, ...(voice ? { voice_routed: true, asks: asks.map(f => f.fp) } : {}), at: new Date(now).toISOString() }), result: c.result, risk, gate: v.gate };
}

/** SPEC 1.3 F7: the hold of a run-end check that threw - one BLOCK "could not check" on the branch, stored under a hash no rule set has
 * (no door reads it as a check: the door runs its own) -> a hostWrite check payload | null (no lane branch, or no commits past main) */
export function couldNotCheck(repo, why) {
  const bb = branchBase(repo), head = bb && gitRun(repo, ['rev-parse', 'HEAD']).trim();
  if (!bb || bb.base === head) return null;
  const f = { rule: 'check', level: 'BLOCK', file: '*', line: 0, msg: `could not check: ${why}`, snippet: 'could-not-check', fp: fingerprint('check', '*', 'could-not-check'), new: true };
  return { type: 'check', branch: bb.branch, base: bb.base, head, hash: 'could-not-check', blocks: [f], findings: [f] };
}

// the resume prompt names at most SLOP_GROUPS (rule, file) groups and SLOP_FIRST lines of each: a BLOCK list of thousands of hits
// (one fixture's trailing whitespace) once made a prompt too long to start the resume (solve-shack RUN-140)
export const SLOP_GROUPS = 20, SLOP_FIRST = 3;
/** the full list, one finding a line (the file the resume prompt names) */
export const slopList = open => open.map(f => '- ' + findingLine(f)).join('\n') + '\n';
/** what a run is handed at its end (the DONE it is refused, or the resume prompt): the BLOCK findings - per rule and file a count and the first
 *  lines, the rule's what / why / fix under its first shown finding (RM-27) -, then the second voice's, each to fix or to answer; the full
 *  list in listFile, and what to do with it */
export function slopPrompt(all, brief, { listFile = null, projectDir = null } = {}) {
  const asks = all.filter(isAsk), open = all.filter(f => !isAsk(f)), groups = new Map(), told = new Set();
  for (const f of open) { const k = `${f.rule} \`${f.file}\``; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }   // the path in backticks, as findingLine
  const shown = [...groups].slice(0, SLOP_GROUPS), rest = groups.size - shown.length;
  const lines = f => ['  - ' + findingLine(f), ...(told.has(f.rule) ? [] : (told.add(f.rule), explainLines(f, { pad: '    ', projectDir })))];
  return [...(open.length ? [`Norn's slop check found ${open.length} BLOCK finding(s) your branch adds, in ${groups.size} rule / file group(s):`] : []),
    ...shown.flatMap(([k, fs_]) => [`- ${k}: ${fs_.length}`, ...fs_.slice(0, SLOP_FIRST).flatMap(lines), ...(fs_.length > SLOP_FIRST ? [`  - ... ${fs_.length - SLOP_FIRST} more`] : [])]),
    ...(rest > 0 ? [`- ... ${rest} more group(s)`] : []),
    ...(asks.length ? [`The second voice, another model, read your diff. ${asks.length} finding(s) for you, who wrote it (the id is in [ ]):`, ...asks.flatMap(lines),
      'Settle each: fix it and commit, or, when the code is right as it is, say why in one sentence: `norn slop answer <id> --why "<why it is right>"`. The answer goes into the text of the pull request, and the finding is not asked again on this branch.'] : []),
    ...(listFile ? [`The full list: ${listFile}`] : []),
    ...(open.length ? [`Fix each ${asks.length ? 'BLOCK' : 'one'} in this worktree and commit; run \`norn slop check\` until it lists none; then end with \`norn done\` as before.`,
      'A finding that must stay needs a waiver from the owner or the controller: say so and end with `norn done --outcome stopped --why "slop waiver needed"`.'] : ['Then end with `norn done` as before.']),
    ...(brief ? [`Your brief: ${brief}`] : [])].join('\n');
}
