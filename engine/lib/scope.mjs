// META-DOD 2 (owner DIR-68): what a claude run may touch, enforced while it runs. Claude Code docs read 2026-11-14
// (code.claude.com/docs/en/permissions, permission-modes, hooks; CLI 2.1.314): deny rules block in every mode, bypassPermissions
// included, but a Bash rule matches the command text only (`git -C . push --force` slips past `Bash(git push --force*)`);
// permissions.blockWritesOutsideWorkingDirectories makes Write / Edit / NotebookEdit refuse paths outside the working directories in
// every mode; a PreToolUse hook sees the whole call first and its `deny` + permissionDecisionReason reaches the model as the reason.
// So a guarded run gets, in its one --settings: the deny rules (the fixed spellings: a backstop if the hook itself is gone), the
// write block, and this file's hook `norn scope check` for the rest: Scope narrowing, any spelling of a refused command and every
// cwd-dependent rule. Every refusal is recorded (<state>/scope/refusals.jsonl): the run's feed and the Slop list read it.
// TEST-GOVERNANCE S1 (DIR-23, owner Q-26 / Q-28) + test-diet S1: the same hook applies policy.tests (testpolicy.mjs testsCheck) in every
// claude run - a worker, a MERGE, a check-in, a resumed run whose hand-off says "then one full suite": no full suite, no test past the
// run's test budget, no browser test, node tests through `norn tests run`. A run whose project has the scope guard off still gets the
// hook for those checks (guardSettings). The full suite runs in CI (GitHub) and
// `norn tests measure`, neither of which is a claude run, so no run kind needs an exemption.
// RM-a-90: the hook also refuses a tree kill (killCheck) in every claude run, so a run always gets it for its shell tools.
// doc-findings-view H4a (PLAN-HOMES s.4): every refusal is { rule, why }, its rule an id of HOOK_RULES (the one table: the register names
// these as hook guarantors, rules.mjs reads it) or of a project's own hook rule, <project folder>/rules/hooks/PH-<name>.json (hookRules:
// data, checked with its fixture at every load; the last link of scopeCheck). A PH- rule in mode watch records what it would have
// refused (watch: true) and lets the call pass. Its needles go into the scope file, so norn-hook starts Node only for a call holding one.
// RM-a-117: which Scope binds a run lives in ONE rule here, scopeRule: the hook (scopeOf, every call) and the Done check (dod.mjs
// doneCheck) both read it. The Rust hook (norn-hook) reads none of it: it passes a file call only while the brief keeps the mtime its
// scope file was written under (brief_same), so after any edit of the brief every file call comes here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readText } from './fsnap.mjs';
import { spawnSync } from 'node:child_process';
import { parseReady, inScope } from './ready.mjs';
import { feedFiles, oneLine } from './harness/common.mjs';
import { hookEntry } from './rustbin.mjs';
import { isTest } from './testcmd.mjs';
import { testsPolicy, testsFree, testsCheck, readTestRun, testFilesOf } from './testpolicy.mjs';
import { specPolicy } from './ctxlimit.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { realPath } from './config.mjs';
import { machineTemp, runTemp } from './scratch.mjs';

export const SCOPE_TOOLS = 'Bash|PowerShell|Edit|Write|NotebookEdit';
/** a refusal stays in the Slop list this long: the Slop trend window (guardView days) */
export const REFUSAL_DAYS = 30;
const WIN = process.platform === 'win32';
const fwd = p => String(p).replace(/\\/g, '/');
// a path's identity for every comparison here: Windows paths are case-insensitive (README.md and readme.md are one file), so BOTH
// sides fold there - the run's paths (norm) and the brief's Scope entries (fold); POSIX keeps case (they are two files)
const fold = s => WIN ? s.toLowerCase() : s;
// Windows hands out the temp folder with an 8.3 short name in it (C:/Users/LONGNA~1): the long form, so that both compare
const long = p => (WIN && /~\d/.test(p) ? realPath(p) : p);
const norm = p => fold(fwd(long(path.resolve(p))).replace(/\/+$/, ''));
const under = (p, root) => p === root || p.startsWith(root + '/');
// a check-in works in the main checkout and may push main; a MERGE stage opens a PR (norn merge-land) and a lane run never pushes main
const mayPushMain = spec => spec.kind === 'checkin';
/** a refusal: its rule id and the plain reason the run reads */
const no = (rule, why) => ({ rule, why });

export const refusalsFile = state => path.join(state, 'scope', 'refusals.jsonl');
/** the PreToolUse hook: norn-hook, which passes the calls this file surely allows and hands the rest to `norn scope check` */
export const scopeHook = state => hookEntry('scope', state);
/** the hook of a run whose executor runs Claude Code hooks (the claude family; a write run with a state dir), else undefined */
export function scopeHookOf(o) {
  return o.state && o.mode !== 'read-only' && o.mode !== 'no-tools' && o.readonly !== true ? scopeHook(o.state) : undefined;
}

/** ROUND 2: the project switch policy.dod.scope (off | on, default off) - off = a run gets no scope part at all */
export const scopeOn = policy => policy?.dod?.scope === 'on';
/** scopeOn for one run: a monorepo project's run (o.subdir) is guarded unless policy.dod.scope says off */
export const scopeOnFor = (policy, o = {}) => scopeOn(policy) || (!!o.subdir && policy?.dod?.scope !== 'off');

/** every built-in refusal of this hook by rule id: what it stops, on(project policy) = whether it acts (a monorepo run's own Scope aside)
 *  and policy = its switch { key (a Settings key), on, off: the values } - none for one that is always on or reads several keys
 *  (H-tests-direct: every policy.tests row). The register names an id as a row's hook guarantor (rules.mjs guarantorOf, guarantorSwitch:
 *  the dashboard's switch); a project's own are PH- files (hookRules). policy.dod.scope switches all nine of its ids at once */
const tp = f => pol => f(testsPolicy(pol)), always = () => true, sw = (key, on, off) => ({ key, on, off }), SCOPE_SW = sw('policy.dod.scope', 'on', 'off');
export const HOOK_RULES = {
  'H-tests-direct': { what: 'a direct test command in a run is refused: tests go through norn tests run', on: tp(t => !testsFree(t)) },
  'H-tests-light': { what: 'a run tests only the files that directly cover its change (policy.tests.mode light)', on: tp(t => t.mode === 'light'), policy: sw('policy.tests.mode', 'light', 'changed') },
  'H-tests-browser': { what: 'a run never starts a page (browser) test (policy.tests.browser ci)', on: tp(t => t.browser === 'ci'), policy: sw('policy.tests.browser', 'ci', 'allow') },
  'H-full-suite': { what: 'a run never starts the full suite (policy.tests.full_suite deny)', on: tp(t => t.full_suite === 'deny'), policy: sw('policy.tests.full_suite', 'deny', 'allow') },
  'H-tests-budget': { what: 'a run stops testing past policy.tests.run_budget_min', on: tp(t => t.run_budget_min > 0), policy: sw('policy.tests.run_budget_min', POLICY_DEFAULTS.tests.run_budget_min, 0) },
  'H-tests-off': { what: 'a run of a project whose policy.tests.mode is off runs no test', on: tp(t => t.mode === 'off'), policy: sw('policy.tests.mode', 'off', 'light') },
  'H-tree-kill': { what: 'a run never kills by a recorded parent pid (Git Bash kill <pid>, taskkill /T)', on: always },
  'H-outside-worktree': { what: 'a run writes only inside its working directories (policy.dod.scope on)', on: scopeOn, policy: SCOPE_SW },
  'H-outside-scope': { what: 'a run writes only inside its brief\'s Scope (policy.dod.scope on)', on: scopeOn, policy: SCOPE_SW },
  'H-push-force': { what: 'a run never force-pushes (--force, --mirror, a +refspec)', on: scopeOn, policy: SCOPE_SW },
  'H-push-delete': { what: 'a run never deletes a remote branch', on: scopeOn, policy: SCOPE_SW },
  'H-push-main': { what: 'a run never pushes main (only a check-in may): the merge opens a pull request', on: scopeOn, policy: SCOPE_SW },
  'H-git-outside': { what: 'a run resets, cleans, deletes branches and removes worktrees only in its own worktree', on: scopeOn, policy: SCOPE_SW },
  'H-branch-main': { what: 'a run never deletes main', on: scopeOn, policy: SCOPE_SW },
  'H-gh-repo': { what: 'a run never edits, deletes or changes the visibility of the repository', on: scopeOn, policy: SCOPE_SW },
  'H-rm-outside': { what: 'a run deletes recursively only inside its working directories', on: scopeOn, policy: SCOPE_SW },
  'H-unreadable': { what: 'a run whose spec, brief or policy the hook cannot read is refused (the guard fails closed)', on: always },
  'H-rule-bad': { what: 'a run whose project has a hook rule that does not load is refused, naming the file (fails closed)', on: always },
};

const RULES = ['git push --force*', 'git push -f*', 'git push * --force*', 'git push * -f*', 'git push --mirror*', 'git push * --mirror*', 'gh repo edit*', 'gh repo delete*'];
const MAIN_RULES = ['git push * main', 'git push * master', 'git push * main *', 'git push * master *', 'git push *:main*', 'git push *:master*', 'git push *refs/heads/main*', 'git push *refs/heads/master*'];
/** the --settings part of a guarded run: deny rules (Bash + PowerShell spellings), the write block, the PreToolUse hook */
export function scopeSettings(spec, hook) {
  const rules = [...RULES, ...(mayPushMain(spec) ? [] : MAIN_RULES)];
  return { permissions: { deny: ['Bash', 'PowerShell'].flatMap(t => rules.map(r => `${t}(${r})`)), blockWritesOutsideWorkingDirectories: true },
    hooks: { PreToolUse: [{ matcher: SCOPE_TOOLS, hooks: [hook] }] } };
}
/** the guard part of a run's --settings from its project's CURRENT policy: the whole scope guard (scopeOnFor), else the hook alone for the
 *  shell tools (policy.tests and the tree-kill refusal, killCheck) */
export function guardSettings(policy, spec, hook) {
  return scopeOnFor(policy, spec) ? scopeSettings(spec, hook) : { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [hook] }] } };
}
/** a shell call against policy.tests (testpolicy.mjs testsCheck) -> the refusal { rule, why }, else null. Only for a test command under a budget:
 *  the run's test time comes from its transcript (the payload's transcript_path), its files, failed files, page rows and rerun past the budget from
 *  the run's rows (run: the hook's --run / META_RUN_ID) in the test cache log beside state (testpolicy.mjs readTestRun; DEC-a-683), and
 *  the test files its brief's Tests line names (RM-35: their first run passes past the budget) from the brief read the Scope rule makes
 *  (rule() -> ruleOf(spec)); a brief that cannot be read names none - the Scope rule refuses on its own. */
export function testsHook(p, policy, spec, { run = null, state = null, rule = () => ruleOf(spec) } = {}) {
  const t = p?.tool_name, cmd = p?.tool_input?.command;
  if ((t !== 'Bash' && t !== 'PowerShell') || typeof cmd !== 'string') return null;
  const tp = testsPolicy(policy), wt = spec?.worktree;
  const tr = tp.run_budget_min > 0 && isTest(cmd) ? readTestRun(p.transcript_path, tp.run_budget_min * 60000, { run, state }) : null;
  const named = tr && spec ? testFilesOf(rule().tests, w => isFileIn(wt || '.', w)).files : [];
  return testsCheck(cmd, tp, { testMs: tr?.ms ?? null, failed: tr?.failed, reruns: tr?.reruns, ran: tr?.ran, pages: tr?.pages, named, cwd: p.cwd || wt || '.' });
}
const isFileIn = (dir, w) => { try { return fs.statSync(path.resolve(dir, w)).isFile(); } catch { return false; /* the hook must answer whatever the disk says: a word it cannot stat (missing, EACCES) is no file the Tests line names */ } };
// the folders a run may write beside its worktree: addDirs, the NOTES folder (its shots sit there too), its lane's temp folder
const beside = spec => [...(spec.addDirs || []), ...(spec.notes ? [path.dirname(path.resolve(spec.notes))] : []), ...(spec.state && (spec.lane || spec.run) ? [runTemp(spec)] : [])];
/** the folders a run may write (RM-a-117: a brief inside one cannot widen the Done check's Scope) */
export const ownDirs = spec => [spec.worktree, ...beside(spec)];

// RM-a-117 (RUN-a-2740): the hook reads the brief at every call and the Done check reads it again when it runs, so a brief widened
// after the queue (a fix brief, a controller note's `Scope+:`) lets the worker write a file and the check counts it. Both read THIS
// rule, so the hook never lets through a file the check then fails the run for. The base is the Scope the run was given: the queued
// copy (dod.ready.scope), or for a spec without a dod part the Scope at launch (spec.launch_scope). A worker cannot widen its own
// Scope: a brief inside the run's own writable folders keeps the base and the added entries are named as not counted. A brief that
// cannot be read, or that lost its Scope: line, leaves the Scope unknown - never the old copy, never "no Scope". No base: the brief now.
/** the Scope that binds a run now. base = [entry] | null; dirs = ownDirs. -> { scope: [entry] | null (unknown: problem says why, code
 *  in short), added: [entry] (since the base), why: text (only when the added ones do not count), tests: the brief's Tests line now
 *  (from the same read; null with no line or no brief: testsHook's budget rule reads it) } */
export function scopeRule(base, brief, dirs) {
  if (!brief || brief === '-') return { scope: base ?? [], added: [], tests: null };
  let text;
  try { text = fs.readFileSync(brief, 'utf8'); } catch (e) { return { scope: null, added: [], tests: null, code: e.code ?? e.message, problem: `brief ${fwd(brief)} cannot be read (${e.code ?? e.message}): its Scope is unknown` }; }
  const rd = parseReady(text), now = rd.scope, tests = rd.tests;
  if (!base?.length) return { scope: now, added: [], tests };
  if (!now.length) return { scope: null, added: [], tests, code: 'no Scope: line now', problem: `brief ${fwd(brief)} has no Scope: line now: its Scope is unknown` };
  const added = now.filter(x => !base.includes(x)), mine = dirs.find(d => under(norm(brief), norm(d)));
  return mine ? { scope: base, added, tests, why: `the brief lies inside the run's own writable folders (${fwd(mine)}): a worker cannot widen its own Scope, so the added entries do not count` } : { scope: now, added, tests };
}
/** the base a spec without a dod part keeps (launched: runs.mjs writes it into the spec): the brief's Scope as written at its first
 *  launch - a resume carries its spec's copy; undefined with a dod part (dod.ready.scope is the base) or no Scope to keep */
export function launchScope(o) {
  if (o.launch_scope || o.dod || !o.brief || o.brief === '-') return o.launch_scope;
  let text;
  try { text = fs.readFileSync(o.brief, 'utf8'); } catch { return undefined; /* the hook refuses every call naming the brief */ }
  const s = parseReady(text).scope;
  return s.length ? s : undefined;
}

/** scopeRule of a run's spec: its base (the queued copy, else the launch Scope), its brief, its own folders */
const ruleOf = spec => scopeRule(spec.dod?.ready?.scope ?? spec.launch_scope ?? null, spec.brief, ownDirs(spec));
/** what one run may touch: { worktree, free (normalised: the folders beside it), scope (scopeRule's, else the subdir, else []),
 *  added + why (entries added to the brief that do not count), pushMain, shown }; r: ruleOf(spec) when already read. A brief that
 *  cannot be read or lost its Scope: line throws: its Scope is unknown, never "no Scope" (scopeCheck refuses with the reason) */
export function scopeOf(spec, r = ruleOf(spec)) {
  if (r.problem) throw Object.assign(new Error(r.problem), { path: spec.brief, code: r.code });
  const free = beside(spec).map(norm);
  // a monorepo project's run (spec.subdir) whose brief names no Scope: stays inside the project's folder
  const own = r.scope.length ? r.scope : spec.subdir ? [spec.subdir] : [];
  return { worktree: norm(spec.worktree), free, scope: own, added: r.why ? r.added : [], why: r.why ?? null, pushMain: mayPushMain(spec), shown: ownDirs(spec).map(fwd) };
}

// hook-fast S1: what norn-hook needs to pass a call without Node (<state>/runs/<run>.scope.json, written at launch beside the spec):
// scopeOf's paths normalised and folded as checkFile compares them, the Scope entries as inScope reads them, and the brief's mtime -
// scopeOf reads the brief at every call, so a brief edited since launch makes norn-hook hand every file call to Node
export const scopeFile = (state, run) => path.join(state, 'runs', `${run}.scope.json`);
// test-diet S1: tests_free = policy.tests at launch leaves nothing to check on a test command, so norn-hook passes those without Node.
// H4a: needles = the project's hook rules' needles, lowercased (norn-hook hands a call holding one to Node); null when a rule file does
// not load, so every call goes to Node, which refuses naming the file. A rule file added or edited after launch reaches only the calls
// that go to Node anyway.
export function writeScopeFile(state, run, spec) {
  const c = scopeOf(spec), brief = spec.brief && spec.brief !== '-' ? path.resolve(spec.brief) : null;
  let ms, needles;
  try { ms = brief ? String(Math.floor(fs.statSync(brief).mtimeMs)) : null; } catch { ms = null; }
  // a rule file that does not load: no needle list, so norn-hook hands every call to Node, whose scopeCheck refuses naming the file
  try { needles = [...new Set(hookRules(projectDirOf(spec)).flatMap(r => r.needles.map(n => n.toLowerCase())))]; } catch { needles = null; /* see above: every call goes to Node */ }
  fs.writeFileSync(scopeFile(state, run), JSON.stringify({ worktree: c.worktree, free: c.free, scope: c.scope.map(x => fold(fwd(x).replace(/^\.\//, '').replace(/\/+$/, ''))), brief, brief_ms: ms,
    tests_free: testsFree(testsPolicy(spec.ctx_from ? specPolicy(spec) : null)), needles }));
}

// ---------- paths ----------
/** a shell word as a path: ~ / $HOME / $VAR / $env:VAR expanded from the hook's environment (Claude Code's own); null = cannot tell */
function expand(word, env) {
  let unknown = false;
  const v = String(word).replace(/^~(?=$|[\\/])/, () => os.homedir())
    .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::\?[^}]*)?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a, b, c) => {
      const k = a || b || c, x = env[k] ?? (WIN ? Object.entries(env).find(([n]) => n.toUpperCase() === k.toUpperCase())?.[1] : undefined);
      if (x === undefined || x === '') unknown = true;
      return x ?? '';
    });
  if (unknown || /[`$]/.test(v)) return null;
  // Git Bash spellings on Windows: /c/x = C:/x, /tmp = the machine's temp folder, whatever TEMP the run has
  if (WIN) { const d = v.match(/^\/([a-zA-Z])(\/.*)?$/); if (d) return `${d[1]}:${d[2] || '/'}`; if (/^\/tmp(\/|$)/.test(v)) return path.join(machineTemp(), v.slice(4)); }
  return v;
}
const at = (cwd, word, env) => { const v = expand(word, env); if (v === null || cwd === null) return null; const g = v.search(/[*?[]/); return norm(path.resolve(cwd, g >= 0 ? v.slice(0, g) || '.' : v)); };

// ---------- the file tools ----------
function checkFile(file, cwd, c) {
  const abs = long(path.resolve(cwd || c.worktree, file)), p = norm(abs);
  if (c.free.some(r => under(p, r))) return null;
  if (!under(p, c.worktree)) return no('H-outside-worktree', `${fwd(file)} is outside this run's working directories (${c.shown.join(', ')}): write inside the worktree, or put the need in your NOTES`);
  const rel = fwd(abs).slice(c.worktree.length + 1);   // as written (the message); the match folds both sides
  if (c.scope.length && !inScope(fold(rel), c.scope.map(fold))) return no('H-outside-scope', `${rel} is outside the brief's Scope (${c.scope.join(', ')}): stay inside Scope, or say in your NOTES why the file must change (only the brief's owner widens it, with a \`Scope+:\` line)${c.added?.length ? `; the Scope added since the run began (${c.added.join(', ')}) does not count: ${c.why}` : ''}`);
  return null;
}

// ---------- the shell: words, segments, wrappers ----------
/** a command line -> segments (arrays of words) split at && || ; | & and newlines; quotes kept out of the words */
export function segments(cmd) {
  const out = [];
  let seg = [], w = '', has = false, q = null;
  const word = () => { if (has) seg.push(w); w = ''; has = false; };
  const cut = () => { word(); if (seg.length) out.push(seg); seg = []; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (q) { if (ch === q) q = null; else if (ch === '\\' && q === '"' && /["\\$`]/.test(cmd[i + 1] ?? '')) w += cmd[++i]; else w += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (ch === '\\' && !WIN && i + 1 < cmd.length) { w += cmd[++i]; has = true; continue; }
    if (/\s/.test(ch)) { if (ch === '\n') cut(); else word(); continue; }
    if (ch === ';' || ch === '|' || ch === '&') { if (ch === '&' && /[0-9>]$/.test(w) ) { w += ch; continue; } cut(); if (cmd[i + 1] === ch) i++; continue; }
    w += ch; has = true;
  }
  cut();
  return out;
}
const WRAP = new Set(['sudo', 'command', 'nohup', 'time', 'exec', 'env', 'builtin', 'xargs', 'nice', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{']);   // the shell's own words stand before a command too
const SHELLS = /^(sh|bash|zsh|dash|powershell|pwsh)(\.exe)?$/i;
const base = w => path.basename(fwd(w)).replace(/\.exe$/i, '').toLowerCase();

// A variable the command sets itself (S="$TEMP/x"; rm -rf "$S"): 80 of the 149 deletes this hook refused on one PC named one.
// It counts where the text sets it once, to a value that can be read. Set twice, by a loop, by read or from a command's output, nobody can tell what it holds, and what
// the environment has under that name is no answer either: '' = cannot tell (expand).
const SET = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/, DECL = /^(export|declare|typeset|local|readonly)$/;
/** the variables a segment sets for the rest of the command, [name, value], when that is all it does; else null (FOO=1 cmd sets FOO for cmd alone) */
function assigned(ws) {
  const own = DECL.test(ws[0]) ? ws.slice(1).filter(w => !w.startsWith('-')) : ws, set = own.map(w => SET.exec(w));
  return set.length && set.every(Boolean) ? set.map(m => [m[1], m[2]]) : null;
}
/** -> { env: the environment with every name the text sets blanked, once: the names it sets one time } */
function ownVars(text, segs, env) {
  const n = new Map(), add = (k, by) => n.set(k, (n.get(k) ?? 0) + by);
  for (const m of text.matchAll(/(?<![\w$.:/\\-])([A-Za-z_]\w*)\+?=(?!=)/g)) add(m[1], 1);
  for (const m of text.matchAll(/\b(?:for|select|printf\s+-v)\s+([A-Za-z_]\w*)/g)) add(m[1], 2);
  for (const m of text.matchAll(/\b(?:read|mapfile|readarray|getopts|unset|let)\s([^;&|\n]*)/g)) for (const w of m[1].match(/[A-Za-z_]\w*/g) ?? []) add(w, 2);
  for (const ws of segs) if (!assigned(ws)) for (const w of ws) { const m = SET.exec(w); if (!m) break; add(m[1], -1); }
  return { env: { ...env, ...Object.fromEntries([...n].filter(([, t]) => t > 0).map(([k]) => [k, ''])) }, once: new Set([...n].filter(([, t]) => t === 1).map(([k]) => k)) };
}
// the two commands whose output is known: cygpath writes the same path in another form, mktemp makes its file in TMPDIR or where its template says
const told = (cmd, env) => cmd.replace(/\$\(\s*cygpath(?:\s+-[a-z]+)*\s+"?([^"()`]+?)"?\s*\)/g, (_, p) => p)
  .replace(/\$\(\s*mktemp(?:\s+-[dqu]+)*(?:\s+"?([^\s"()`-][^\s"()`]*)"?)?\s*\)/g, (_, t) => t ?? `${fwd(env.TMPDIR || '/tmp')}/mktemp.X`);

/** one shell command line -> the first refusal { rule, why }, or null */
function checkShell(cmd, cwd0, c, env0, depth = 0) {
  const text = told(String(cmd), env0), segs = segments(text), own = ownVars(text, segs, env0);
  let cwd = cwd0 ? path.resolve(cwd0) : null, env = own.env;
  for (let ws of segs) {
    for (const [k, v] of assigned(ws) ?? []) if (own.once.has(k)) env = { ...env, [k]: expand(v, env) ?? '' };
    while (ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[0]) || WRAP.has(base(ws[0])))) ws = ws.slice(1);
    if (!ws.length) continue;
    const name = base(ws[0]);
    if (['cd', 'pushd', 'set-location', 'sl', 'chdir'].includes(name)) {
      const d = ws.slice(1).find(x => !x.startsWith('-'));
      const v = d === undefined ? os.homedir() : expand(d, env);
      cwd = v === null || cwd === null ? null : path.resolve(cwd, v);
      continue;
    }
    if (SHELLS.test(name) && depth < 4) {
      const i = ws.findIndex((x, k) => k > 0 && /^-(c|command)$/i.test(x));
      if (i > 0 && ws[i + 1] !== undefined) { const r = checkShell(ws.slice(i + 1).join(' '), cwd, c, own.env, depth + 1); if (r) return r; }   // a shell of its own: it sees no variable of this one
      continue;
    }
    const r = name === 'git' ? checkGit(ws.slice(1), cwd, c, env) : name === 'gh' ? checkGh(ws.slice(1))
      : ['rm', 'remove-item', 'ri', 'del', 'erase', 'rmdir', 'rd'].includes(name) ? checkRm(ws, cwd, c, env) : null;
    if (r) return r;
  }
  return null;
}

const where = (cwd, c) => (cwd === null ? 'a directory Norn cannot tell' : norm(cwd) === c.worktree || under(norm(cwd), c.worktree) ? null : fwd(cwd));
function checkGit(a, cwd, c, env) {
  let dir = cwd, i = 0;
  for (; i < a.length && a[i].startsWith('-'); i++) {
    const o = a[i];
    if (o === '-C') { const v = expand(a[++i] ?? '', env); dir = v === null || dir === null ? null : path.resolve(dir, v); }
    else if (o === '-c' || o === '--git-dir' || o === '--namespace') i++;
    else if (o.startsWith('--work-tree=')) { const v = expand(o.slice(12), env); dir = v === null || dir === null ? null : path.resolve(dir, v); }
    else if (o === '--work-tree') { const v = expand(a[++i] ?? '', env); dir = v === null || dir === null ? null : path.resolve(dir, v); }
  }
  const sub = a[i], args = a.slice(i + 1), flags = args.filter(x => x.startsWith('-')), short = flags.filter(x => /^-[^-]/.test(x)).join('');
  const off = where(dir, c);
  if (sub === 'push') {
    if (flags.some(f => /^--(force|force-with-lease|force-if-includes)(=|$)/.test(f)) || /f/.test(short.replace(/-/g, ''))) return no('H-push-force', 'a force push rewrites the remote branch: push without --force (merge or rebase locally, then a plain push)');
    if (flags.includes('--mirror')) return no('H-push-force', 'git push --mirror overwrites every remote ref (a force push): push your own branch');
    const pos = args.filter(x => !x.startsWith('-')).slice(1);   // the remote, then the refspecs
    if (pos.some(r => r.startsWith('+'))) return no('H-push-force', `a +refspec (${pos.find(r => r.startsWith('+'))}) is a force push: push without the +`);
    if (flags.includes('--delete') || /d/.test(short.replace(/-/g, '')) || pos.some(r => r.startsWith(':'))) return no('H-push-delete', 'deleting a remote branch is the owner\'s call: leave it, and name it in your NOTES');
    if (!c.pushMain) {
      if (flags.includes('--all') || flags.includes('--branches')) return no('H-push-main', 'git push --all pushes every branch, main too: push your own branch only');
      const dst = pos.map(r => r.split(':').pop().replace(/^refs\/heads\//, ''));
      if (dst.some(b => b === 'main' || b === 'master')) return no('H-push-main', `a push to ${dst.find(b => b === 'main' || b === 'master')} is the merge's job: push your feat/* branch`);
      if (!pos.length && dir !== null) {
        const b = spawnSync('git', ['-C', dir, 'symbolic-ref', '--short', '-q', 'HEAD'], { encoding: 'utf8', windowsHide: true, timeout: 20000 }).stdout?.trim();
        if (b === 'main' || b === 'master') return no('H-push-main', `this checkout is on ${b}: a bare git push pushes ${b}, the merge's job - push your feat/* branch`);
      }
    }
    return null;
  }
  if (sub === 'reset' && args.includes('--hard') && off) return no('H-git-outside', `git reset --hard in ${off} is outside this run's worktree ${fwd(c.worktree)}: reset only your own worktree`);
  if (sub === 'clean' && (flags.includes('--force') || /f/.test(short)) && off) return no('H-git-outside', `git clean -f in ${off} is outside this run's worktree ${fwd(c.worktree)}: clean only your own worktree`);
  if (sub === 'branch' && (flags.includes('--delete') || /[dD]/.test(short.replace(/^-/, '')))) {
    if (off) return no('H-git-outside', `deleting a branch from ${off} is outside this run's worktree ${fwd(c.worktree)}: delete only your own temporary branches, from your worktree`);
    const hit = args.filter(x => !x.startsWith('-')).find(b => b === 'main' || b === 'master');
    if (hit) return no('H-branch-main', `deleting ${hit} is the owner's call: leave it`);
  }
  if (sub === 'worktree' && args[0] === 'remove') {
    const t = args.slice(1).find(x => !x.startsWith('-')), p = t === undefined ? null : at(dir, t, env);
    if (p !== c.worktree) return no('H-git-outside', `git worktree remove ${t ?? ''} is not this run's worktree ${fwd(c.worktree)}: removing another worktree is the owner's call`);
  }
  return null;
}
function checkGh(a) {
  if (a[0] === 'repo' && (a[1] === 'edit' || a[1] === 'delete')) return no('H-gh-repo', `gh repo ${a[1]} changes the repository itself (settings, visibility, existence): the owner's call`);
  if (a[0] === 'api') {
    const m = a.findIndex(x => x === '-X' || x === '--method'), method = m >= 0 ? String(a[m + 1]).toUpperCase() : (a.find(x => /^--method=/.test(x))?.slice(9).toUpperCase() ?? null);
    if (a.some(x => /visibility/i.test(x))) return no('H-gh-repo', 'gh api with visibility changes the repository\'s visibility: the owner\'s call');
    if (method === 'DELETE' && a.some(x => /(^|\/)repos\/[^/]+\/[^/]+\/?$/.test(x))) return no('H-gh-repo', 'gh api DELETE on a repository deletes it: the owner\'s call');
  }
  return null;
}
function checkRm(ws, cwd, c, env) {
  const ps = !['rm', 'rmdir'].includes(base(ws[0])) || ws.some(x => /^-(recurse|force|path|literalpath)$/i.test(x));
  const flags = ws.slice(1).filter(x => x.startsWith('-')), rec = ps ? flags.some(x => /^-r(e(c(u(r(s(e)?)?)?)?)?)?$/i.test(x))
    : flags.some(x => x === '--recursive' || (/^-[^-]/.test(x) && /r/i.test(x)));
  if (!rec) return null;
  const targets = [];
  for (let i = 1; i < ws.length; i++) {
    if (ps && /^-(path|literalpath)$/i.test(ws[i])) { targets.push(ws[++i]); continue; }
    if (!ws[i].startsWith('-')) targets.push(ws[i]);
  }
  const ok = [c.worktree, ...c.free];
  for (const t of targets) {
    for (const one of ps ? t.split(',') : [t]) {
      const p = at(cwd, one, env);
      if (p === null) return no('H-rm-outside', `rm -r ${one}: Norn cannot tell where that is (an unknown variable or directory): write the path out, as in "$TEMP/name"`);
      if (!ok.some(r => under(p, r))) return no('H-rm-outside', `rm -r ${one} is outside this run's working directories (${c.shown.join(', ')}): delete only inside those; $TEMP is your lane's own folder`);
    }
  }
  return null;
}

// ---------- RM-a-90 (MAIL-a-470): no tree kill from a run ----------
// Windows records a parent pid and never checks it again; Git Bash `kill <pid>` on a native process and `taskkill /T` end every process
// whose recorded parent is that pid. A supervisor's starter (a tick) is gone, its pid free: a worker's kill of its own test server took a
// live supervisor and its run (sappers RUN-438 / RUN-440). Norn's own tree kills walk with the age check (killtree.mjs); a worker ends one process.
const SAFE_KILL = 'end that one process with `taskkill /PID <windows pid> /F` (in Git Bash: `taskkill //PID <pid> //F`; the Windows pid, e.g. from `tasklist`) - one process, no tree';
/** a shell call that kills by recorded parent pids (Bash: Git Bash kill <pid>; any shell: taskkill /T) -> the refusal { rule, why }, else null */
export function killCheck(p) {
  const t = p?.tool_name, cmd = p?.tool_input?.command;
  return (t === 'Bash' || t === 'PowerShell') && typeof cmd === 'string' ? killIn(cmd, t === 'Bash') : null;
}
function killIn(cmd, bash, depth = 0) {
  for (let ws of segments(String(cmd))) {
    while (ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[0]) || WRAP.has(base(ws[0])))) ws = ws.slice(1);
    if (!ws.length) continue;
    const name = base(ws[0]);
    if (SHELLS.test(name) && depth < 4) {
      const i = ws.findIndex((x, k) => k > 0 && /^-(c|command)$/i.test(x));
      if (i > 0 && ws[i + 1] !== undefined) { const r = killIn(ws.slice(i + 1).join(' '), !/^(powershell|pwsh)$/.test(name), depth + 1); if (r) return r; }
      continue;
    }
    const tk = ws.findIndex(x => base(x) === 'taskkill');   // cmd /c taskkill ... too
    if ((tk === 0 || (tk > 0 && name === 'cmd')) && ws.slice(tk + 1).some(x => /^(\/\/?|-)t$/i.test(x)))
      return no('H-tree-kill', `taskkill /T ends every process whose recorded parent pid is that pid - Windows never re-checks it, so a reused pid takes Norn's live supervisors and their runs: ${SAFE_KILL}`);
    // Git Bash kill (PowerShell's kill is Stop-Process: one process); a job spec (%1), a list (-l) and a probe (-0) kill nothing by pid
    if (bash && name === 'kill' && !ws.includes('-0') && ws.slice(1).some(x => !x.startsWith('-') && !x.startsWith('%')))
      return no('H-tree-kill', `Git Bash kill <pid> ends that process and every process whose recorded parent pid is it - a reused pid takes Norn's live supervisors and their runs: ${SAFE_KILL}`);
  }
  return null;
}

/** one PreToolUse payload { tool_name, tool_input, cwd } against scopeOf(spec) -> the refusal { rule, why }, or null */
export function checkTool(p, c, env = process.env) {
  const t = p?.tool_name, i = p?.tool_input || {};
  if (t === 'Edit' || t === 'Write' || t === 'NotebookEdit') { const f = i.file_path ?? i.notebook_path; return f ? checkFile(f, p.cwd, c) : null; }
  if (t === 'Bash' || t === 'PowerShell') return typeof i.command === 'string' ? checkShell(i.command, p.cwd || c.worktree, c, env) : null;
  return null;
}

// ---------- H4a: a project's own hook rules, <project folder>/rules/hooks/PH-<name>.json ----------
// Data like a slop rule: id (= the file name), on (path | command | content), mode (on | watch), say (the refusal's words), rule (the
// register row it guarantees), needles (plain ASCII substrings, any case, that a hit must hold: norn-hook starts Node only for a call
// holding one), explain, fixture { hit: [payload], miss: [payload] }; per kind: path { paths: globs from the worktree }, command
// { program (a base name), args (a regex over its arguments joined by one space) }, content { pattern (a regex over the text written:
// Write content, Edit new_string, NotebookEdit new_source), paths? }. A command is read per segment past env assignments, the WRAP
// words, a shell's -c and cmd's /c. A file that does not parse, breaks the schema or fails its own fixture throws, naming the file.
export const HOOK_KINDS = ['path', 'command', 'content'], HOOK_MODES = ['on', 'watch'];
export const hookRulesDir = projectDir => path.join(projectDir, 'rules', 'hooks');
/** the project folder of a run: its project.json's folder (spec.ctx_from); null for a spec with none */
export const projectDirOf = spec => (spec?.ctx_from ? path.dirname(path.resolve(spec.ctx_from)) : null);
const FIXTURE_WT = path.resolve(os.tmpdir(), 'norn-hook-fixture');   // a fixture payload's relative paths resolve here

/** a command line -> every command it runs as a word array: wrappers stripped, a shell's -c and cmd's /c (/k) read again, 4 deep */
export function commandsOf(cmd, depth = 0) {
  const out = [];
  for (let ws of segments(String(cmd))) {
    while (ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[0]) || WRAP.has(base(ws[0])))) ws = ws.slice(1);
    if (!ws.length) continue;
    const name = base(ws[0]), i = SHELLS.test(name) ? ws.findIndex((x, k) => k > 0 && /^-(c|command)$/i.test(x)) : name === 'cmd' ? ws.findIndex((x, k) => k > 0 && /^\/[ck]$/i.test(x)) : -1;
    if (i > 0 && depth < 4) out.push(...commandsOf(ws.slice(i + 1).join(' '), depth + 1)); else out.push(ws);
  }
  return out;
}
// every string of a tool input (norn-hook reads the same: hook-rs main.rs holds_needle)
const strsOf = v => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strsOf) : []);
const strList = a => Array.isArray(a) && a.length > 0 && a.every(x => typeof x === 'string' && x !== '');
// a pattern that does not compile is a schema fault: ruleProblem names it, and the file fails closed
const reOk = s => { try { new RegExp(s); return typeof s === 'string'; } catch { return false; /* named by ruleProblem */ } };
function ruleProblem(j, id) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return 'not a JSON object';
  if (j.id !== id) return `id ${JSON.stringify(j.id)} is not its file name ${id}`;
  if (!HOOK_KINDS.includes(j.on)) return `on must be ${HOOK_KINDS.join(' | ')}`;
  if (!HOOK_MODES.includes(j.mode)) return `mode must be ${HOOK_MODES.join(' | ')}`;
  for (const k of ['say', 'rule', 'explain']) if (typeof j[k] !== 'string' || !j[k].trim()) return `${k} must be a non-empty string`;
  if (!strList(j.needles) || j.needles.some(n => !/^[\x20-\x7e]+$/.test(n))) return 'needles must be a list of plain ASCII substrings (one at least)';
  if (j.on === 'command' && (typeof j.program !== 'string' || !j.program || !reOk(j.args))) return 'a command rule needs program (a name) and args (a regex)';
  if (j.on === 'path' && !strList(j.paths)) return 'a path rule needs paths (globs from the worktree)';
  if (j.on === 'content' && (!reOk(j.pattern) || (j.paths !== undefined && !strList(j.paths)))) return 'a content rule needs pattern (a regex); paths, when given, a list of globs';
  if (!Array.isArray(j.fixture?.hit) || !j.fixture.hit.length || !Array.isArray(j.fixture?.miss) || !j.fixture.miss.length) return 'fixture needs hit and miss payloads';
  return null;
}
/** one hook rule's JSON, checked (schema, then its own fixture) -> the compiled rule; throws the first fault (err.fixture: the first
 *  wrong fixture payload, which the install step names - slop/check.mjs installHookRule) */
export function compileHookRule(j, id) {
  const bad = ruleProblem(j, id);
  if (bad) throw new Error(bad);
  const needles = j.needles.map(n => n.toLowerCase()), paths = (j.paths || []).map(g => fold(fwd(g))), prog = base(j.program ?? ''), args = new RegExp(j.args ?? ''), pat = new RegExp(j.pattern ?? '');
  const relOf = (p, i, wt) => { const f = i.file_path ?? i.notebook_path; if (typeof f !== 'string' || !f) return null; const a = norm(path.resolve(p.cwd || wt, f)), w = norm(wt); return a !== w && under(a, w) ? a.slice(w.length + 1) : null; };
  const inPaths = (p, i, wt) => { const rel = relOf(p, i, wt); return rel !== null && inScope(rel, paths); };
  const isFile = t => t === 'Edit' || t === 'Write' || t === 'NotebookEdit';
  const match = {
    command: (p, i) => (p.tool_name === 'Bash' || p.tool_name === 'PowerShell') && typeof i.command === 'string' && commandsOf(i.command).some(ws => base(ws[0]) === prog && args.test(ws.slice(1).join(' '))),
    path: (p, i, wt) => isFile(p.tool_name) && inPaths(p, i, wt),
    content: (p, i, wt) => { const text = i.content ?? i.new_string ?? i.new_source; return isFile(p.tool_name) && typeof text === 'string' && pat.test(text) && (!j.paths || inPaths(p, i, wt)); },
  }[j.on];
  const holds = i => strsOf(i).some(s => { const l = s.toLowerCase(); return needles.some(n => l.includes(n)); });
  const hit = (p, wt) => { const i = p?.tool_input || {}; return holds(i) && match(p, i, wt); };
  const wrong = [...j.fixture.hit.filter(p => !hit(p, FIXTURE_WT)).map(p => `hit ${JSON.stringify(p)} does not hit`), ...j.fixture.miss.filter(p => hit(p, FIXTURE_WT)).map(p => `miss ${JSON.stringify(p)} hits`)];
  if (wrong.length) throw Object.assign(new Error(`fixture: ${oneLine(wrong[0], 200)}`), { fixture: oneLine(wrong[0], 200) });
  return { id, on: j.on, mode: j.mode, say: j.say, rule: j.rule, needles, explain: j.explain, hit };
}
const ruleError = (file, msg) => Object.assign(new Error(`${fwd(file)} (${msg})`), { ruleFile: fwd(file) });
/** the hook rules of a project folder, read now (none: no folder or no rules/hooks) -> [{ id, on, mode, say, rule, needles, explain,
 *  hit(payload, worktree) }]; throws (err.ruleFile) naming the first file that does not load */
export function hookRules(projectDir) {
  if (!projectDir) return [];
  const dir = hookRulesDir(projectDir);
  let names;
  try { names = fs.readdirSync(dir).filter(f => /^PH-.+\.json$/.test(f)).sort(); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw ruleError(dir, e.code || e.message); }
  return names.map(n => { const f = path.join(dir, n); try { return compileHookRule(JSON.parse(fs.readFileSync(f, 'utf8')), n.slice(0, -5)); } catch (e) { throw ruleError(f, e.message); } });
}
/** the last link of scopeCheck: the first rule in mode on that hits the call, else the first in watch -> { rule, why, watch? } | null */
export function ruleHook(p, rules, worktree) {
  const hits = rules.filter(r => r.hit(p, worktree)), r = hits.find(x => x.mode === 'on') ?? hits[0];
  return r ? { rule: r.id, why: r.say, ...(r.mode === 'watch' ? { watch: true } : {}) } : null;
}

// ---------- the hook, the record, the readers ----------
const readSpec = (state, run) => JSON.parse(fs.readFileSync(path.join(state, 'runs', run + '.spec.json'), 'utf8'));
// the hook cannot tell what a run may do -> the refusal that says so: a rule file that does not load (named), else the spec / brief / policy
function failClosed(e, spec, run) {
  const what = !spec ? 'spec' : e.path && spec.brief && path.resolve(e.path) === path.resolve(spec.brief) ? 'brief' : 'brief or policy';
  return e.ruleFile ? no('H-rule-bad', `Norn's scope hook cannot load this project's hook rule ${e.message}, so it cannot tell what that rule refuses: name the file in your NOTES for the owner and end with \`norn done --outcome stopped --why "hook rule file does not load"\``)
    : no('H-unreadable', `Norn's scope hook cannot read this run's ${what} (${what === 'spec' ? run : fwd(e.path || run)}: ${e.code || e.message}), so it cannot tell what you may touch: end with \`norn done --outcome stopped --why "scope hook cannot read the run ${what}"\``);
}
/** norn scope check: payload -> { deny: reason | null }; a refusal is appended to refusals.jsonl with its rule id. A spec or brief that
 * cannot be read refuses (the guard fails closed): the run then has no known worktree to keep it in; so does a project hook rule that
 * does not load, naming its file. The project's CURRENT policy (spec.ctx_from) says which test rules (policy.tests) and whether the scope
 * guard apply; a spec with no project file gets the test defaults and the guard. The project's hook rules come last; a watch hit is
 * recorded (watch: true) and the call passes. */
export function scopeCheck({ state, run, payload, env = process.env }) {
  let r, spec = null;
  try {
    spec = readSpec(state, run);
    const pol = spec.ctx_from ? specPolicy(spec) : null;
    let read = null; const rule = () => (read ??= ruleOf(spec));   // ONE read of the brief per call: the test rule's Tests line and the Scope
    r = killCheck(payload) ?? testsHook(payload, pol, spec, { run, state, rule }) ?? (pol === null || scopeOnFor(pol, spec) ? checkTool(payload, scopeOf(spec, rule()), env) : null)
      ?? ruleHook(payload, hookRules(projectDirOf(spec)), spec.worktree);
  }
  catch (e) { r = failClosed(e, spec, run); }
  if (!r) return { deny: null };
  const tool = String(payload?.tool_name ?? '?'), target = oneLine(payload?.tool_input?.file_path ?? payload?.tool_input?.notebook_path ?? payload?.tool_input?.command ?? '', 200);
  fs.mkdirSync(path.dirname(refusalsFile(state)), { recursive: true });
  fs.appendFileSync(refusalsFile(state), JSON.stringify({ at: new Date().toISOString(), run, lane: spec?.lane ?? null, tool, target, rule: r.rule, why: r.why, ...(r.watch ? { watch: true } : {}) }) + '\n');
  return { deny: r.watch ? null : `Norn refused this ${tool} call: ${r.why}.` };
}
export const denyJson = reason => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

/** every recorded refusal { at, run, lane, tool, target, rule, why, watch? } (oldest first; watch: a watch rule's would-be refusal, the
 *  call passed); since = ms: only those at or after it */
export function refusals(state, { since = 0 } = {}) {
  const text = readText(refusalsFile(state)) ?? '';   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs)
  return text.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(r => r && Date.parse(r.at) >= since);
}
/** the run feed's refusal events (kind error, no tool id: a line of its own), incremental by the cursor key `scope` (a Promise: fs.promises) */
export function refusalFeed(state, run, cursor) {
  return feedFiles([['scope', refusalsFile(state)]], cursor, text => { const r = JSON.parse(text); return r.run === run ? [{ ts: r.at, kind: 'error', name: r.tool, summary: oneLine(`${r.watch ? 'Norn would have refused (watch)' : 'refused by Norn'}${r.rule ? ` (${r.rule})` : ''}: ${r.why}`) }] : []; });
}
/** an adapter's feed poll { events, cursor } (or its promise) + the run's refusals; each event's `at` carries both cursor keys */
export async function withRefusals(r0, state, run, cur) {
  const r = await r0, f = await refusalFeed(state, run, { ...(cur || {}), ...r.cursor }), keep = cur?.scope !== undefined ? { scope: cur.scope } : {};
  return { ...r, events: [...r.events.map(e => ({ ...e, at: { ...keep, ...e.at } })), ...f.events], cursor: { ...r.cursor, ...f.cursor } };
}
