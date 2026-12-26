// META-SLOP-A: `norn slop` - check | fix (SloppaChoppa 2 S1c) | answer | loc | sweep | daily | chop | fixtures | replay (S1b) | rules (slop-rules-ui S1) | rule (S2: one rule's
// switch, level, exclude). Code only, no model; every write goes through hostWrite, a rule's patch (and S4: its published copy) through check.mjs overridePlan after its decision.
import fs from 'node:fs';
import path from 'node:path';
import { mkScratch } from '../scratch.mjs';
import { loadRules, slopCheck, gitRun, replay, budget, budgetLines, ruleTable, overridePlan } from './check.mjs';
import { atomicWrite } from '../atomic.mjs';
import { fail } from '../clierr.mjs';
import { loadState, laneId, record } from '../records.mjs';
import { checkBranch, branchBase, projectSlop, copyAtMain } from './runend.mjs';
import { hostWrite, findingLine, explainLines, explained, fixOff, slopChecks, slopAnswers, handedOf, openAsks } from './host.mjs';
import { activeWaivers, covers, fileWaivers, WAIVER_FILE } from './waivers.mjs';
import { planFixes, applyFixes, fixCounts } from './fix.mjs';
import { makeTool } from './tools.mjs';
import { locReport, formatLoc } from './loc.mjs';
import { readGrowth, growthLimit, growthWords } from './growth.mjs';
import { sweep, formatSweep } from './sweep.mjs';
import { dailyReport } from './daily.mjs';
import { CHOP, chopsOf, chopOnItsWay, wayWords, chopWait, lookForChop, skipChop, startChop, dailyChop } from './chop.mjs';
import { sizeOfNumstat, sizeLine } from './measure.mjs';
import { subdirOf, inDir } from '../monorepo.mjs';
import { metaCli } from '../checkins.mjs';
import { slopOn } from '../policy.mjs';
import { META_BIN } from '../rustbin.mjs';

export const SLOP_USAGE = 'usage: norn slop check [--lane L | --diff base..head] [--ci] [--json] | fix [--lane L] | answer <id> --why W | loc [--since YYYY-MM-DD] [--json] | sweep [--json] | daily | chop [--start | --skip W] | fixtures | replay <rule> | rules [--json] | rule <id>'   // R2 reads the verbs from this first line
  + ' --as <ids,...> [--main REF] [--last N] [--config FILE] [--budget [--ratings FILE]] [--json] | rule <id> [--to on|watch|off] [--level L | none] [--exclude glob,... | none] [--params JSON] --why W [--as ROLE] | chop [--start | --skip W] [--target KEY] [--as ROLE]    [--project P | --state D] [--repo DIR]   (check: exit 1 = open BLOCK findings;'
  + ' --ci skips the rules that read the machine state; with no --project a check runs the rules the project published in slop-rules.json at the merge base; a block is waived by an active WVR record or an entry of slop-waivers.json at the merge base; fix: applies the fix lists of the rules to the open findings in the worktree, commits nothing; answer: you wrote the code and a finding of the second voice is wrong or the code must stay so - one sentence why, for the pull request, and it is not asked again on this branch; chop: the next piece of old slop to take out, found by code, and what keeps it from starting by itself; --start opens its lane and queues its run, --skip leaves it alone for ' + CHOP.quiet_days + ' days and names the one after it, both only while the target is still KEY when --target gives one (exit 3: it is another one now, or the chop before it is still on its way); fixtures: the real tools on the rule fixtures, nightly; replay: a rule beside its new form over the last N merges of main, SPEC 3.2; --budget: pass / fail per rule x language against PROVE, the real share from --ratings { fp: real | wrong }; rules: every rule of the project, an off one too - its source, its level built-in / here / on the PR job, what overrides.json changes, its new findings in 30 days, waivers in force and whether it differs from slop-rules.json at main; rule: switch, relevel or narrow one rule - the decision first (lane slop-rules: before, after, the why; only the owner or the controller loosens), then overrides.json and its published copy slop-rules.json at the repo root, checked as the loader checks it and against the fixture of the rule)';
const FLAGS = { check: ['lane', 'diff', 'ci!', 'json!'], fix: ['lane'], answer: ['why'], loc: ['since', 'json!'], sweep: ['json!'], daily: [], chop: ['start!', 'skip', 'target', 'as'], fixtures: [], rules: ['json!'], rule: ['to', 'level', 'exclude', 'params', 'why', 'as'], replay: ['as', 'main', 'last', 'config', 'budget!', 'ratings', 'json!'] };

function parse(verb, argv) {
  const spec = [...(FLAGS[verb] || []), 'project', 'state', 'repo'], f = {};
  for (let i = 0; i < argv.length; i++) {
    const s = spec.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  return f;
}
const toplevel = dir => gitRun(dir, ['rev-parse', '--show-toplevel']).trim();
// the waivers a check honours: the records (a machine's state) and the committed copy at the merge base (waivers.mjs; --ci has only that)
const waiversAt = (repo, base, state) => [...(state ? activeWaivers(state) : []), ...fileWaivers(gitRun(repo, ['show', `${base}:${WAIVER_FILE}`], { ok: [0, 128] }) || null)];

// slop-warn-text: a new warning is read in the text too (a WARN rule's trial once read as a miss): a row like a BLOCK row, its rule
// explained once (told: the rules already explained), at most 20; old ones are only a count (main has hundreds). slop-here S1: a rule
// that could not run and has no BLOCK row (a WARN, a shadow) is one row per reason, its ids then why - the summary's list alone gave a
// worker seven ids and no reason to copy; that list still names every id. slop-unrun S1: the model rules a check with no voice did not
// ask (unasked) are one row of their own - not a failure, so never on that list. -> { lines, sum: the summary line's tail }
function warnRows(findings, told, projectDir, unasked = []) {
  const held = x => x.new && x.level === 'BLOCK' && !x.shadow, soft = findings.filter(x => !x.unrun && !held(x)), warns = soft.filter(x => x.new), shown = warns.slice(0, 20), old = soft.length - warns.length, lines = [], why = new Map();
  for (const x of shown) { lines.push(`${x.shadow ? 'shadow ' : ''}${x.level} ${findingLine(x)}`); if (!told.has(x.rule)) { told.add(x.rule); lines.push(...explainLines(x, { projectDir })); } }
  if (warns.length > shown.length) lines.push(`+${warns.length - shown.length} more new warnings (--json lists all)`);
  for (const x of findings.filter(x => x.unrun && !held(x))) { const w = x.msg.replace(/^could not run: /, ''); why.set(w, [...(why.get(w) || []), x.rule]); }
  for (const [w, ids] of why) lines.push(`could not run ${ids.join(' ')}: ${w}`);
  if (unasked.length) lines.push(`${unasked.join(' ')}: read at \`norn done\`, not here`);
  const listed = warns.length ? ` (${shown.length < warns.length ? `${shown.length} ` : ''}listed above)` : '';
  return { lines, sum: warns.length || old ? `; warnings: ${warns.length} new${listed}, ${old} old${old ? ' (--json lists them)' : ''}` : '' };
}

// slop-rules-ui S1 (RM-39): `norn slop rules` - the rows Slop > Rules shows, from the same reads (routes/slop.mjs ruleRows); writes nothing.
// S4: the project's published copy at main's tip (slop-rules.json, what the PR job reads at a PR's merge base); a root that is no checkout: none
const mainCopy = project => { try { return project?.root ? copyAtMain(project.root, { main: project.deliverables?.main, remote: project.deliverables?.remote }) : null; } catch { return null; /* the root is not a git checkout: no copy */ } };
function rulesCmd(f, project, state, out) {
  const pd = project?.project_dir ?? null, checks = state ? slopChecks(state) : [], reads = state ? { checks, waivers: activeWaivers(state), handed: handedOf(checks, slopAnswers(state), { since: Date.now() - 30 * 864e5 }) } : {};
  const copy = pd ? mainCopy(project) : null, rows = ruleTable({ projectDir: pd, ...reads, copy });
  if (f.json) { out(JSON.stringify({ project: project?.name ?? null, rows }, null, 1)); return 0; }
  const wi = Math.max(...rows.map(r => r.id.length)), wl = Math.max(...rows.map(r => r.here.length));
  const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, came = h => `${h.n} to the author: ${h.fixed} fixed, ${h.answered} answered${h.open ? `, ${h.open} open` : ''}`;
  for (const r of rows) out(`${r.id.padEnd(wi)}  ${r.here.padEnd(wl)}  ${r.levels}${r.patch.length ? ` · patch: ${r.patch.join(', ')}` : ''} · ${r.kind} · ${r.found} new in 30 d${r.waivers ? ` · ${s(r.waivers, 'waiver')}` : ''}${r.handed ? ` · ${came(r.handed)}` : ''}${r.copy === 'differs' ? ' · differs from slop-rules.json at main' : ''}`);
  const own = rows.filter(r => r.source === 'project').length, patched = rows.filter(r => r.patch.length), differ = rows.filter(r => r.copy === 'differs').map(r => r.id);
  const reach = copy ? `the PR job runs slop-rules.json at main${differ.length ? `; ${differ.length} differ from it (${differ.join(' ')}): they hold here until the copy's PR lands` : ', the same as the project folder'}`
    : 'a patch and a P- rule hold on this machine only: the PR job runs the built-in files, another home its own copy of the project folder';
  out(`slop rules: ${s(rows.length, 'rule')} (${rows.length - own} built-in, ${own} project), ${patched.length} patched${patched.length ? ` (${patched.map(r => r.id).join(' ')})` : ''}, ${rows.filter(r => r.state === 'off').length} off; ${pd ? reach : 'no project named: the built-ins (--project P adds its own rules and its patch)'}`);
  return 0;
}

// slop-rules-ui S2 (RM-39): `norn slop rule <id>` - the controller's path to what Slop > Rules' switch does, so no hand edit of
// overrides.json is left: the same check (overridePlan), the decision first (by --as or META_ROLE; records.mjs refuses a loosening from any
// role but the owner's and the controller's), then the file. --level none, --exclude none: back to the rule file's own. --params: any parameter
// of the kind as JSON ({ "shadow_langs": ["js"] }, null = the file's own), the controller's promotion of a language (rules/README.md)
function ruleCmd(f, project, state, { env, out, err }) {
  if (!project?.project_dir || !state) { err('error: rule needs --project (a rule changes in its project folder, the decision in its state)'); return 2; }
  const by = f.as || env.META_ROLE;
  if (!by) { err('error: rule needs --as <role> (or META_ROLE): the decision names who changed the rule'); return 2; }
  let params; try { params = f.params ? JSON.parse(f.params) : {}; } catch (e) { err(`error: --params is JSON: ${e.message}`); return 2; }
  if (f.exclude) params = { ...params, exclude: f.exclude === 'none' ? null : f.exclude.split(',').map(s => s.trim()).filter(Boolean) };
  const change = { ...(f.to ? { state: f.to } : {}), ...(f.level ? { level: f.level } : {}), ...(Object.keys(params).length ? { params } : {}) };
  if (!Object.keys(change).length) { err('error: rule wants --to, --level, --exclude or --params'); return 2; }
  let s, d;
  try {
    s = overridePlan(project.project_dir, f.rule, change);
    // S4: nothing changes, but the published copy is behind the folder (the first copy, a P- file Install wrote before S4): the copy only,
    // no decision (the folder's entries are backed by theirs, or by Slop > Rules' Record as found - K29 reads those)
    if (s.same && s.copy?.changed) { atomicWrite(s.copy.file, s.copy.after); out(`slop rule ${f.rule}: ${s.now} already; wrote ${s.copy.file}, the folder as it is (commit it in a PR)`); return 0; }
    if (s.same) { err(`error: ${f.rule} is ${s.now} already`); return 2; }
    d = record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'slop-rules', question: `slop rule ${f.rule}`, choice: `${s.was} -> ${s.now}`, why: f.why.slice(0, 600), slop_rule: { id: f.rule, from: s.from, to: s.to, before: s.before, after: s.after } } });
  } catch (e) { err(`error: ${e.message}`); return 2; }
  atomicWrite(s.file, s.after, { dir: true });
  if (s.copy?.changed) atomicWrite(s.copy.file, s.copy.after);   // S4: the published copy beside the patch (overridePlan made both)
  out(`slop rule ${f.rule}: ${s.was} -> ${s.now} (${d.id}); wrote ${s.file}${s.copy?.changed ? ` and ${s.copy.file} (commit it in a PR: the PR job reads it at the merge base)` : ''}`);
  return 0;
}

/** `norn slop chop`: the next target and what holds it; --start and --skip act on it (the Slop page's two buttons are this command too) */
function chopCmd(f, p, state, { env, out, err, cli }) {
  const no = w => { err(`refused: ${w}`); return 3; }, by = f.as || env.META_ROLE || 'owner', on = f.start && chopOnItsWay(state, chopsOf(state).started);
  if (!slopOn(p.policy)) return no('SloppaChoppa is off for this project (policy.slop.enabled)');
  if (on) return no(wayWords(on));
  const look = lookForChop(p, state), t = look.target, next = l => (l.target ? `next: ${l.target.words}` : 'no target');
  if ((f.start || f.skip) && (!t || (f.target ?? t.key) !== t.key)) return no(`${f.start ? 'not started' : 'not skipped'}: ${t ? `the next chop is another one now: ${t.words}` : 'there is no target now'}`);
  if (f.start) { const r = startChop(p, state, look, { by, cli }); if (!r.run) return no(r.why); out(`${r.lane}: queued (${r.run}): ${t.words}`); return 0; }
  if (f.skip) { const after = skipChop(state, look, { why: f.skip.trim(), by }); out(`left alone for ${CHOP.quiet_days} days: ${t.words}`); out(next(after)); return 0; }
  out(next(look));
  for (const l of t?.facts ?? []) out(`  ${l}`);
  for (const w of look.why) out(`could not look: ${w}`);
  if (t) out(chopWait(state, p.policy, chopsOf(state).started) ?? 'it starts at the next daily report; now: norn slop chop --start');
  return 0;
}

/** o: { env, out, err, where(flags) -> { project, state } | null (no project / state named), cli: the Norn CLI a chop's run is queued through } */
export function slopCmd(argv, { env = process.env, out, err = console.error, where = () => null, cli = metaCli(META_BIN) } = {}) {
  const verb = argv[0];
  let f;
  try {
    if (!FLAGS[verb]) throw new Error(verb ? `unknown verb ${verb}` : 'missing verb');
    const pos = ['replay', 'rule', 'answer'].includes(verb) && argv[1] && !argv[1].startsWith('--') ? argv[1] : null;   // replay's and rule's rule id, answer's finding id come first
    f = { ...parse(verb, argv.slice(pos ? 2 : 1)), [verb === 'answer' ? 'fp' : 'rule']: pos };
    if (verb === 'answer' && !(f.fp && f.why?.trim())) throw new Error('answer wants <id> (the finding\'s, in [ ]) and --why "<why the code is right>"');
    if (verb === 'replay' && f.ratings && !f.budget) throw new Error('--ratings goes with --budget');
    if (verb === 'rule' && !f.rule) throw new Error('rule wants <id> (a built-in id or P-<name>) and --to, --level or --exclude');
    if (verb === 'rule' && !f.why) throw new Error('--why is required: the decision that changes a rule keeps your reason');
    if (verb === 'chop' && f.skip !== undefined && (f.start || !f.skip.trim())) throw new Error('chop wants --start or --skip "<why this one stays>", not both');
    if (verb === 'replay' && !(f.rule && f.as)) throw new Error('replay wants <rule> --as <ids,...> (the new form: rule or sub-rule ids, LJ/no-console)');
  }
  catch (e) { return fail(err, e.message, SLOP_USAGE); }
  const w = where(f), state = w?.state || null, project = w?.project || null;
  const repoOf = () => toplevel(f.repo || project?.deliverables?.repo || project?.root || process.cwd());
  // gap #7: a monorepo project (project.subdir; not with an explicit --repo) counts and sweeps only its own folder / branches
  const own = !f.repo && project && subdirOf(project) ? { name: project.name, subdir: subdirOf(project) } : null;
  // check / fix: the checkout of --repo, of --lane's worktree, or here
  let repo = f.repo ? toplevel(f.repo) : process.cwd();
  if ((verb === 'check' || verb === 'fix') && f.lane) {
    const lane = state && loadState(state).items[laneId(f.lane, state)];
    if (!lane?.data?.worktree) { err(`error: lane ${f.lane} names no worktree${state ? '' : ' (no state: pass --project / --state)'}`); return 2; }
    repo = lane.data.worktree;
  }
  if (verb === 'answer') {
    const branch = branchBase(toplevel(repo))?.branch, why = f.why.trim();
    if (!state || !branch) { err(`error: answer needs ${state ? 'the lane branch checked out here (or --repo DIR)' : 'the project of the branch (a run has it; by hand --project or --state)'}`); return 2; }
    try { out(`answered ${findingLine(hostWrite(state, { type: 'answer', branch, fp: f.fp, why, run: env.META_RUN_ID }).finding)}: ${why}`); return 0; } catch (e) { err(`error: ${e.message}`); return 2; }
  }
  if (verb === 'fix') {
    repo = toplevel(repo);
    const c = checkBranch({ repo, state, projectDir: project?.project_dir });
    if (!c) { out('slop fix: no lane branch here (detached, on main, or no main to diff against): nothing to fix'); return 0; }
    const ws = waiversAt(repo, c.base, state), open = c.result.blocks.filter(b => !ws.some(w => covers(w, b)));
    const plan = planFixes({ repo, base: c.base, open, rules: projectSlop({ projectDir: project?.project_dir }).rules, off: state ? fixOff(state) : new Set() }), files = applyFixes(repo, plan);
    for (const x of plan.fixed) out('fixed ' + findingLine(x));
    for (const x of plan.left) out(`not fixed (${x.why}) ${findingLine(x.f)}`);
    const n = plan.fixed.length, s = k => (k === 1 ? '' : 's');
    out(`slop fix: ${n} finding${s(n)} fixed in ${files.length} file${s(files.length)}${n ? ` (${fixCounts(plan.fixed)})` : ''}; nothing committed: review the diff, commit, then run norn slop check`);
    return 0;
  }
  if (verb === 'check') {
    repo = toplevel(repo);
    const [typed, head] = f.diff ? f.diff.split('..') : [null, 'HEAD'];
    if (f.diff && (f.diff.includes('...') || !(typed && head))) { err('error: --diff wants base..head (two dots: the check starts at their merge base)'); return 2; }
    // SPEC 1.3 F2: the diff starts at the merge base, as at every door - never the typed tip (main's later changes would read as the branch's)
    const base = typed && gitRun(repo, ['merge-base', typed, head], { ok: [0, 1, 128] }).trim();
    if (f.diff && !base) { err(`error: --diff ${f.diff}: no merge base (a revision that does not resolve, or no common history)`); return 2; }
    const c = checkBranch({ repo, state, base, head, projectDir: project?.project_dir, machine: !f.ci });
    if (!c) { out('slop check: no lane branch here (detached, on main, or no main to diff against): nothing to check'); return 0; }
    const at = `${c.result.base.slice(0, 7)}..${c.result.head.slice(0, 7)}`;
    const ws = waiversAt(repo, c.result.base, state);
    const blocks = c.result.blocks.map(b => ({ ...explained(b, project?.project_dir), waived: ws.find(x => covers(x, b))?.id }));
    // A partial CI check must not clear this branch's machine holds.
    if (state && !f.diff && !f.ci) hostWrite(state, { type: 'check', branch: c.branch, lane: f.lane, base: c.result.base, head: c.result.head, hash: c.result.hash, blocks: c.result.blocks, findings: c.result.findings });
    if (!c.result.files.length) { out(`slop check: nothing to check: ${at} changes no file`); return 0; }
    // S4: the size line (RM-42 S3: a branch past its lines, a function born over the threshold, a file over the cap are the rules G1-G3, among the findings)
    const open = blocks.filter(b => !b.waived), size = sizeOfNumstat(gitRun(repo, ['diff', '--numstat', '-z', '-M', c.result.base, c.result.head]));
    if (f.json) out(JSON.stringify({ branch: c.branch, ...c.result, blocks, size }, null, 1));
    else {
      // RM-27: each open finding says what / why / what to do - once per rule (the first of its findings), so ten K2s are not ten copies
      const told = new Set();
      for (const b of blocks) { out((b.waived ? `waived (${b.waived}) ` : 'BLOCK ') + findingLine(b)); if (!b.waived && !b.unrun && !told.has(b.rule)) { told.add(b.rule); for (const l of explainLines(b, { projectDir: project?.project_dir })) out(l); } }
      const left = state ? openAsks(state, c.branch, c.result.findings) : [];   // what the branch carries from the second voice: only what its author still has to settle is said
      const unrun = c.result.findings.filter(x => x.unrun).map(x => x.rule), w = warnRows(c.result.findings.filter(x => !x.voice || left.includes(x)), told, project?.project_dir, c.result.unasked);
      for (const l of w.lines) out(l);
      out(`slop check: ${open.length} BLOCK${blocks.length > open.length ? ` (+${blocks.length - open.length} waived)` : ''} on ${c.branch ?? head} ${at}, ${c.result.files.length} file(s); ran: ${c.result.ran.join(' ')}${unrun.length ? `; could not run: ${unrun.join(' ')}` : ''}${w.sum}`);
      out(sizeLine(size));
    }
    return open.length ? 1 : 0;
  }
  if (verb === 'loc') {
    const r = locReport(own ? inDir(repoOf(), own.subdir) : repoOf(), { since: f.since }), g = state && !f.repo ? readGrowth(state) : null;
    out(f.json ? JSON.stringify(r, null, 1) : [formatLoc(r), ...(g ? ['', `growth: ${growthWords(g, growthLimit(project?.policy))} (${g.landings.length} landings since ${g.since})`] : [])].join('\n'));
    return 0;
  }
  if (verb === 'sweep') {
    const r = sweep(repoOf(), { state, own });
    out(f.json ? JSON.stringify(r, null, 1) : formatSweep(r));
    return 0;
  }
  if (verb === 'daily') {
    if (!state) { err('error: daily needs --project / --state (it writes the report there)'); return 2; }
    const r = dailyReport({ repo: repoOf(), state, own, main: project?.deliverables?.main, remote: project?.deliverables?.remote, projectDir: project?.project_dir });
    out(`slop daily: ${r.line} -> ${r.file}`);
    if (project?.file) out(dailyChop({ ...project, state }, state, { cli }));
    return 0;
  }
  if (verb === 'chop') {
    if (!project?.file || !state) { err('error: chop needs --project (it reads its main and opens a lane in it)'); return 2; }
    return chopCmd(f, { ...project, state }, state, { env, out, err, cli });
  }
  if (verb === 'rules') return rulesCmd(f, project, state, out);
  if (verb === 'rule') return ruleCmd(f, project, state, { env, out, err });
  if (verb === 'replay') {
    const rows = replay({ repo: repoOf(), old: f.rule, as: f.as.split(','), main: f.main || 'HEAD', last: f.last ? Number(f.last) : 50, config: f.config ? fs.readFileSync(f.config, 'utf8') : null, tool: makeTool({ env }) });
    const sum = k => rows.reduce((a, r) => a + r[k].length, 0);
    if (f.budget) {   // slop-langs S5: the budget instead of the pairing; nothing promotes itself (the controller writes overrides.json)
      const b = budget(rows, { ratings: f.ratings ? JSON.parse(fs.readFileSync(f.ratings, 'utf8')) : {} });
      out(f.json ? JSON.stringify(b, null, 1) : [...budgetLines(b), `slop replay ${f.rule} --budget: ${rows.length} merges, ${b.length} rule x language rows`].join('\n'));
      return 0;
    }
    if (f.json) out(JSON.stringify(rows, null, 1));
    else for (const r of rows) out([`${r.merge} ${r.subject}`, `  old [${r.old.join(' ')}]  new [${r.new.join(' ')}]`, ...r.missed.map(m => `  MISSED ${m}`), ...r.added.map(a => `  added ${a}`), ...r.unrun.map(u => `  could not run: ${u}`)].join('\n'));
    out(`slop replay ${f.rule} as ${f.as}: ${rows.length} merges; old ${sum('old')}, new ${sum('new')}, missed ${sum('missed')}, added ${sum('added')} (label each by hand), could not run ${sum('unrun')}`);
    return 0;
  }
  // fixtures: each tool rule's real tool on its fixture, compared with the recorded output (nightly; needs the network once)
  let bad = 0;
  for (const rule of loadRules().filter(r => r.tool)) {
    for (const which of ['hit', 'miss']) {
      const fx = rule.fixture[which], dir = mkScratch('slop-fx-');
      try {
        const g = (...a) => gitRun(dir, a);
        g('init', '-q', '-b', 'main'); g('config', 'user.email', 'slop@norn'); g('config', 'user.name', 'slop'); g('config', 'core.autocrlf', 'false');
        const put = files => { for (const [p, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); } };
        put(fx.base); g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'base'); g('checkout', '-q', '-b', 'fx');
        for (const p of Object.keys(fx.base)) if (!(p in fx.head)) fs.rmSync(path.join(dir, p));
        put(fx.head); g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', 'head');
        const key = r => r.blocks.map(b => `${b.file}:${b.line}`).sort().join(' ');
        const real = slopCheck({ repo: dir, base: 'main', only: [rule.id], tool: makeTool({ env }) });
        const rec = slopCheck({ repo: dir, base: 'main', only: [rule.id], tool: (r, side) => (fx.recorded[side] === undefined ? null : JSON.stringify(fx.recorded[side])) });
        const same = key(real) === key(rec);   // a rule that could not run is a BLOCK at `*`: never the recorded key
        if (!same) bad++;
        out(`${same ? 'ok  ' : 'DIFF'} ${rule.id} ${which}: real [${key(real)}]${real.findings.filter(x => x.unrun).map(x => ' ' + x.msg).join('')} recorded [${key(rec)}]`);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  return bad ? 1 : 0;
}
