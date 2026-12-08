// META-CIWATCH: the project's CI, read through gh (project.json `ci: {repo, workflow?, branch?}`, the WASTE-CI-SIGNAL key).
// One cache file per state dir (<state>/ci-main.json) serves the STATUS line (status.mjs ciMainLine), the gate fact (ciProbe) and
// the digest row (digest.mjs sec. 6): each call makes AT MOST ONE gh call - the run list once per CI_TTL_MS, or (inside the TTL)
// for the current red run, once per red run, its job list (the jobs API) and then, unless the jobs cleared it, its failed log - plus,
// once per cache file, the repo's workflow list when `ci.workflow` is not set (workflowOf: a monorepo's workflow is named after its
// project, not ci.yml). gh absent / logged out / timed out never throws: the last runs stay, with `error` (gh's own first stderr line in it).
// RED = the newest run that concluded failure (or timed_out / startup_failure) with no success created after it: level-triggered,
// it stays red while later runs are in progress or cancelled and leaves only when a LATER run on main is green. A GAP run is green:
// GitHub calls a run failure when a macOS leg got no runner, whatever ci.yml's `suite` gate says, and run list has no job field, so
// the jobs read marks a red run whose `suite` passed and whose every other bad job is a not-run macOS leg (`gap` on the cached run,
// the STATUS line names it); it clears an older red as a success does (RM-5, decision of 8 Dec).
// ciJunit: each completed run of main or a pull request whose `norn-junit` artifact holds a pytest junit xml becomes case-log rows
// marked `ci` (testcache.mjs appendCases), a bounded number per call; `norn tests ci-sync` runs it, the tick starts that.
// legVerdicts: per matrix leg of one run, ok / not-run (GitHub gave it no runner) / red; ci.yml's `suite` gate and the jobs read use it.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { boundedSync } from './bounded.mjs';
import { readJunit } from './junit.mjs';
import { fwd } from './config.mjs';
import { appendCases } from './testcache.mjs';

export const CI_TTL_MS = 10 * 60000;
const FIELDS = 'databaseId,conclusion,status,headSha,createdAt';
const LIST_N = 10;
const RED = ['failure', 'timed_out', 'startup_failure'];
const GATE_JOB = 'suite', MAC_LEG = /^(.+) \((macos[^)]*)\)$/, NO_RUNNER = 'GitHub gave no runner';
// proc-hygiene: gh starts git; its timeout kills the tree (an orphaned 'git config --get-regexp ...gh-resolved' was gh's)
const ghCli = (args, { timeout = 20000 } = {}) => { const r = boundedSync('gh', args, { timeout, maxBuffer: 64 * 2 ** 20 }); if (r.error) throw r.error;
  const why = String(r.stderr ?? '').split(/\r?\n/).map(l => l.trim()).find(Boolean);
  if (r.status !== 0) throw new Error(`gh exited ${r.status}${why ? `: ${why}` : ''}`); return r.stdout; };
export const ciCacheFile = state => path.join(state, 'ci-main.json');

const newest = runs => [...runs].filter(r => r && Date.parse(r.createdAt)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
/** the red run of a run list (any order), or null; a gap run counts as a success */
export function redRun(runs = []) {
  for (const r of newest(runs)) {
    if (r.conclusion === 'success' || r.gap) return null;
    if (RED.includes(r.conclusion)) return r;
  }
  return null;
}
/** the gap run that is main's verdict (the newest run that concluded success, red or with a gap has the gap), or null */
const gapRun = runs => { for (const r of newest(runs)) { if (r.gap) return r; if (r.conclusion === 'success' || RED.includes(r.conclusion)) return null; } return null; };

/** each matrix leg of a run from its job list (the jobs API: name, status, conclusion, steps, runner_name) and the legs' name pattern
 *  (`rust (*)`, * = a matrix value) -> [{ leg, value, verdict, id, conclusion }]. `not-run`: cancelled with no step and no runner, the
 *  shape GitHub leaves when no runner took the job (macOS capacity, 8 Dec: "not acquired by Runner of type hosted"); `ok`: success;
 *  anything else, or no record of the leg, is `red` - a leg that ran and was cancelled, timed out or failed is a real red (RM-5) */
export function legVerdicts(jobs = [], pattern = '', values = []) {
  return values.map(value => {
    const leg = pattern.split('*').join(value), j = (jobs || []).find(x => x && x.name === leg);
    const verdict = !j ? 'red' : j.status === 'completed' && j.conclusion === 'success' ? 'ok'
      : j.status === 'completed' && j.conclusion === 'cancelled' && !(j.steps || []).length && !j.runner_name ? 'not-run' : 'red';
    return { leg, value, verdict, id: j?.id ?? null, conclusion: j ? j.conclusion ?? j.status : null };
  });
}

/** a red run's job list (the jobs API) -> its gap { legs, why } when the `suite` gate passed and every other job that is not success is
 *  a not-run macOS leg, else null: a failed shard, a red or not-run Windows / ubuntu leg, no `suite` (another workflow) stay red */
function notRunGap(jobs = []) {
  const all = (jobs || []).filter(Boolean), bad = all.filter(j => j.name !== GATE_JOB && j.conclusion !== 'success');
  if (all.find(j => j.name === GATE_JOB)?.conclusion !== 'success' || !bad.length) return null;
  const v = bad.map(j => { const m = String(j.name).match(MAC_LEG); return m ? legVerdicts([j], `${m[1]} (*)`, [m[2]])[0] : null; });
  return v.every(l => l?.verdict === 'not-run') ? { legs: v.map(l => l.leg), why: NO_RUNNER } : null;
}

/** failing test names from `gh run view --log-failed`: ci-suite's `NEW RED: <file> :: <name>` lines, else node's `✖ failing tests:` list */
export function failedTests(log = '') {
  const lines = String(log).split(/\r?\n/).map(l => l.split('\t').pop().replace(/^\d[\d\-T:.]*Z ?/, ''));
  const uniq = xs => [...new Set(xs)];
  const red = uniq(lines.map(l => l.match(/^NEW RED: (.+?)\s*$/)?.[1]).filter(Boolean));
  if (red.length) return red;
  const out = [];
  let on = false;
  for (const l of lines) {
    if (/^✖ failing tests:/.test(l)) { on = true; continue; }
    const m = on && l.match(/^✖ (.+?) \([\d.]+m?s\)\s*$/);
    if (m) out.push(m[1]);
  }
  return uniq(out);
}

/** the workflow of a project whose `ci.workflow` is unset, from the repo's workflow list [{ name, path, state }] and the project's
 *  names (hints: its folder in a monorepo, its name): an active one whose file is <hint>.yml / .yaml or whose name is a hint, else
 *  ci.yml, else the only active one -> its file name | null (none fits: the caller says which there are) */
export function pickWorkflow(list = [], hints = []) {
  const on = list.filter(w => w && w.path && w.state !== 'disabled_manually' && w.state !== 'disabled_inactivity'), base = w => w.path.split('/').pop();
  for (const h of hints.filter(Boolean)) { const w = on.find(x => base(x) === `${h}.yml` || base(x) === `${h}.yaml` || x.name === h); if (w) return base(w); }
  return on.find(w => base(w) === 'ci.yml') ? 'ci.yml' : on.length === 1 ? base(on[0]) : null;
}
/** the hints of pickWorkflow: the last part of the project's folder in its repo, its name */
const hintsOf = ({ subdir, name } = {}) => [subdir ? String(subdir).split(/[\\/]/).filter(Boolean).pop() : null, name];
/** cache c's workflow for repo: ci.workflow, else the one resolved before for the same repo (c.wf), else one `gh workflow list` (kept
 *  in c.wf, saved by the caller). Throws when gh fails or no workflow fits */
function workflowOf(c, { repo, workflow, subdir, name, gh }) {
  if (workflow) return workflow;
  if (c.wf?.repo === repo && c.wf.file) return c.wf.file;
  const list = JSON.parse(gh(['workflow', 'list', '--repo', repo, '--all', '--json', 'name,path,state']));
  const file = pickWorkflow(list, hintsOf({ subdir, name }));
  if (!file) throw new Error(`no workflow of ${repo} is named ci.yml or after the project (${list.map(w => String(w.path).split('/').pop()).join(', ') || 'none'}): set ci.workflow in project.json`);
  c.wf = { repo, file };
  return file;
}

/**
 * { repo, workflow (unset: workflowOf), branch, subdir, name (the project's, for workflowOf), cacheFile, now (Date), gh (args -> stdout; default the gh CLI) } ->
 * { runs (newest first as gh lists them; a gap run carries `gap`), latest, workflow, red: null | { ...run, seen (ISO: when this cache first read it
 * red), failing: [names] | null }, gap: null | { run, sha, legs, why } (main's verdict is a gap run) }
 */
export function ciMain({ repo, workflow, branch = 'main', subdir, name, cacheFile, now = new Date(), gh } = {}) {
  gh = gh || ghCli;
  const t = now.getTime();
  let c = null;
  try { c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { c = null; }
  if (!c || !Array.isArray(c.runs)) c = { ts: -Infinity, runs: [], seen: {}, failed: {}, jobs: {} };
  const fresh = x => t - x.ts >= 0 && t - x.ts < CI_TTL_MS;
  const save = () => { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(c)); } catch { /* still answers */ } };
  if (!(t - c.ts >= 0 && t - c.ts < CI_TTL_MS)) {
    c.ts = t;
    try {   // gh down: the last runs and their facts stay (a red main stays red, its first-seen time stays) and the answer carries the error
      const wf = workflowOf(c, { repo, workflow, subdir, name, gh });
      const listed = JSON.parse(gh(['run', 'list', '--repo', repo, '--workflow', wf, '--branch', branch, '-L', String(LIST_N), '--json', FIELDS]));
      // the jobs reads of listed runs stay (one per red run, ever): a gap run is marked again on every list
      const jobs = Object.fromEntries(listed.filter(x => c.jobs?.[x.databaseId]).map(x => [x.databaseId, c.jobs[x.databaseId]]));
      const runs = listed.map(x => (jobs[x.databaseId]?.gap ? { ...x, gap: jobs[x.databaseId].gap } : x)), r = redRun(runs);
      // keep only the current red run's facts (a new red run starts its own; a green drops them)
      c = { ts: t, ...(c.wf ? { wf: c.wf } : {}), runs, seen: r ? { [r.databaseId]: c.seen?.[r.databaseId] || now.toISOString() } : {}, failed: r && c.failed?.[r.databaseId] ? { [r.databaseId]: c.failed[r.databaseId] } : {}, jobs };
    } catch (e) { c.error = e.message; if (/workflow .* not found/i.test(e.message)) delete c.wf; }   // a renamed workflow: resolved again next time
    save();
  } else {
    const r = redRun(c.runs), j = r && c.jobs?.[r.databaseId], f = r && c.failed?.[r.databaseId];
    if (r && r.databaseId && (!j || (j.error && !fresh(j)))) {   // the jobs first: a run they clear needs no failed log
      let gap = null, error = null;
      try { gap = notRunGap(JSON.parse(gh(['api', `repos/${repo}/actions/runs/${r.databaseId}/jobs?per_page=100`])).jobs); } catch (e) { error = `jobs of run ${r.databaseId}: ${e.message}`; }
      c.jobs = { ...c.jobs, [r.databaseId]: { ts: t, gap, ...(error ? { error } : {}) } };
      if (gap) c = { ...c, runs: c.runs.map(x => (x.databaseId === r.databaseId ? { ...x, gap } : x)), seen: {}, failed: {} };
      save();
    } else if (r && r.databaseId && (!f || (f.names === null && !fresh(f)))) {
      let names = null;
      try { names = failedTests(gh(['run', 'view', String(r.databaseId), '--repo', repo, '--log-failed'])); } catch { names = null; }
      c.failed = { [r.databaseId]: { ts: t, names } };
      save();
    }
  }
  const r = redRun(c.runs), g = gapRun(c.runs), error = [c.error, r && c.jobs?.[r.databaseId]?.error].filter(Boolean).join('; ');
  return { runs: c.runs, latest: c.runs[0] || null, workflow: workflow || c.wf?.file || null, ...(error ? { error } : {}),
    red: r ? { ...r, seen: c.seen?.[r.databaseId] || null, failing: c.failed?.[r.databaseId]?.names ?? null } : null,
    gap: g ? { run: g.databaseId, sha: g.headSha ?? null, ...g.gap } : null };
}

/** project p (with `ci` and `state`) -> its ciMain answer; p.ci.gh injects gh (tests) */
export const projectCi = (p, now = new Date()) => (p?.ci?.repo && p.state ? ciMain({ subdir: p.subdir, name: p.name, ...p.ci, cacheFile: ciCacheFile(p.state), now }) : null);

/** the gate probe: `ci:red:<run id>` once the red run was first read at or before `at` (what a check-in started then could see) */
export function ciProbe(p, { now } = {}) {
  return ({ at }) => {
    let c = null;
    try { c = projectCi(p, now || new Date()); } catch { c = null; }
    const r = c?.red;
    return r && r.seen && Date.parse(r.seen) <= at ? [`ci:red:${r.databaseId}`] : [];
  };
}

// ---------- the CI runs' junit -> the machine case log ----------
// One convention (docs/TESTING.md "Test times from CI"): the workflow uploads an artifact named `norn-junit` holding a pytest junit
// xml written with `-o junit_family=xunit1` (each case carries `file`). Each completed run of main or of a pull request is read once,
// newest first, at most JUNIT_PER_CALL per call (a first sync of a long history spreads over ticks); a run without the artifact (never
// uploaded, or deleted by GitHub after its retention time) is remembered and skipped. The rows carry `ci` (testcache.mjs appendCases):
// the runner is another machine, so its times are never one median with this machine's (testscli.mjs testsPart keeps them apart).
export const JUNIT_ARTIFACT = 'norn-junit', JUNIT_PER_CALL = 3, JUNIT_LIST_N = 30;
const RUN_FIELDS = 'databaseId,headSha,headBranch,event,status,conclusion,createdAt,updatedAt';
const NO_ARTIFACT = /no valid artifacts|no artifact/i;
/** the sync's memory: <state>/tests/ci-junit.json { at, error (the last sync's gh error) | null, wf, runs: { <run id>: { at, how: read | empty | none, rows, sha, branch, event, ran } } } */
export const junitMemoFile = state => path.join(state, 'tests', 'ci-junit.json');
const xmlsIn = dir => { let out = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); out = e.isDirectory() ? [...out, ...xmlsIn(f)] : e.name.endsWith('.xml') ? [...out, f] : out; } return out.sort(); };
/** junit rows of a run -> the same rows keyed from the project folder: pytest run at the monorepo's top writes `<subdir>/tests/...` */
export const fromProject = (rows, subdir) => { const pre = subdir ? `${fwd(subdir).replace(/^\/+|\/+$/g, '')}/` : null;
  return !pre || pre === '/' ? rows : rows.map(r => (r.file.startsWith(pre) ? { ...r, file: r.file.slice(pre.length), id: r.id.slice(pre.length) } : r)); };

/**
 * one sync of the CI junit: { repo, workflow, branch, subdir, name (workflowOf), state (the project state dir: the memory file, the rows'
 * state), cacheDir (the machine case log's folder), gh (args, { timeout } -> stdout), max, now (Date) } ->
 * { workflow, read: [{ run, rows }], none: [run ids], waiting (completed runs still unread past this call's max), error? }. Never throws.
 */
export function ciJunit({ repo, workflow, branch = 'main', subdir, name, state, cacheDir, gh, max = JUNIT_PER_CALL, now = new Date() } = {}) {
  gh = gh || ghCli;
  const memoF = junitMemoFile(state), out = { workflow: null, read: [], none: [], waiting: 0 };
  let m = null;
  try { m = JSON.parse(fs.readFileSync(memoF, 'utf8')); } catch { m = null; }
  if (!m || typeof m.runs !== 'object' || !m.runs) m = { runs: {} };
  const save = () => { try { fs.mkdirSync(path.dirname(memoF), { recursive: true }); const t = `${memoF}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify({ ...m, at: now.toISOString(), error: out.error ?? null })); fs.renameSync(t, memoF); } catch { /* the next sync reads the runs again */ } };
  let list;
  try {
    out.workflow = workflowOf(m, { repo, workflow, subdir, name, gh });
    list = JSON.parse(gh(['run', 'list', '--repo', repo, '--workflow', out.workflow, '-L', String(JUNIT_LIST_N), '--json', RUN_FIELDS]));
  } catch (e) { out.error = e.message; save(); return out; }
  const listed = new Set(list.map(r => String(r.databaseId)));
  for (const id of Object.keys(m.runs)) if (!listed.has(id)) delete m.runs[id];   // out of the list window: it cannot come back
  const todo = list.filter(r => r.status === 'completed' && (r.headBranch === branch || r.event === 'pull_request') && !m.runs[r.databaseId]);
  for (const r of todo.slice(0, max)) {
    const id = String(r.databaseId), mark = { sha: r.headSha ?? null, branch: r.headBranch ?? null, event: r.event ?? null, ran: r.updatedAt || r.createdAt || null };
    let tmp = null;
    try {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-ci-junit-'));
      try { gh(['run', 'download', id, '--repo', repo, '--name', JUNIT_ARTIFACT, '--dir', tmp], { timeout: 120000 }); }
      catch (e) { if (!NO_ARTIFACT.test(e.message)) throw e; m.runs[id] = { at: now.toISOString(), how: 'none', ...mark }; out.none.push(Number(id)); continue; }
      const rows = fromProject(xmlsIn(tmp).flatMap(f => readJunit(fs.readFileSync(f, 'utf8'))), subdir);
      appendCases(cacheDir, rows, { at: mark.ran ?? now.toISOString(), run: null, state: path.basename(path.resolve(state)), ci: { run: Number(id), sha: mark.sha, branch: mark.branch, event: mark.event } });
      m.runs[id] = { at: now.toISOString(), how: rows.length ? 'read' : 'empty', rows: rows.length, ...mark };
      out.read.push({ run: Number(id), rows: rows.length });
    } catch (e) { out.error = `run ${id}: ${e.message}`; break; }   // gh down or the disk: this run again next time
    finally { if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a temp folder: the OS cleans it */ } }
  }
  out.waiting = todo.filter(r => !m.runs[r.databaseId]).length;
  save();
  return out;
}
