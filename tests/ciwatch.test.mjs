// META-CIWATCH: a red CI run on the project's main is a gate fact (wakes the check-in once per red run) and a level-triggered
// digest row (run, sha, failing tests) that leaves only when a LATER run on main is green. A project without ci.workflow (a monorepo's
// workflow is named after its project) gets it from the repo's workflow list. ciJunit: a CI run's norn-junit artifact becomes case-log
// rows marked ci, a bounded number per call. Injected gh, temp state only; the junit is tests/fixtures/pytest-junit's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { checkinGate, noteCheckin } from '../engine/lib/gate.mjs';
import { gateProbes } from '../engine/lib/tick.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { ciMain, ciProbe, projectCi, redRun, failedTests, pickWorkflow, ciJunit, fromProject, junitMemoFile, legVerdicts, CI_TTL_MS } from '../engine/lib/ciwatch.mjs';
import { ciMainLine } from '../engine/lib/status.mjs';
import { caseLog } from '../engine/lib/testcache.mjs';
import { readJunit } from '../engine/lib/junit.mjs';
import { mkTmp, SYSTEM_TMP } from './helpers/tmp.mjs';

const tmp = p => mkTmp(p);
const T0 = Date.parse('2026-11-09T18:00:00Z');
const min = m => new Date(T0 + m * 60000);
const run = (id, conclusion, created, sha = `${id}abcdef0123456789`) => ({ databaseId: id, conclusion, status: conclusion ? 'completed' : 'in_progress', headSha: sha, createdAt: created });
const LOG = [
  'suite (self-hosted, Windows, X64)\tsuite (fails only on a red not in tests/KNOWN-REDS.txt)\t2026-11-09T17:56:51.4959267Z ✖ failing tests:',
  'suite (self-hosted, Windows, X64)\tsuite\t2026-11-09T17:56:51.4960022Z ✖ CLI: norn run --after/--inputs queues (met now -> started at once) (1764.7464ms)',
  'suite (self-hosted, Windows, X64)\tsuite\t2026-11-09T17:56:51.49Z NEW RED: tests/queue-after.test.mjs :: CLI: norn run --after/--inputs queues (met now -> started at once)',
  'suite (self-hosted, Linux, X64)\tsuite\t2026-11-09T17:56:52.10Z NEW RED: tests/gate.test.mjs :: tick: a minor wake runs the reduced prompt',
  'suite (self-hosted, Linux, X64)\tsuite\t2026-11-09T17:56:52.11Z ci-suite: 0 listed red(s), 1 new',
].join('\n');

// a run's job list as the jobs API answers it: a real red (a failed shard, suite failure) unless a test says otherwise
const [MAC, SMOKE_MAC] = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'ci', 'macos-not-acquired.json'), 'utf8')).jobs;
const job = (name, conclusion, o = {}) => ({ name, status: 'completed', conclusion, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success', number: 1 }], runner_name: 'GitHub Actions 1000012636', ...o });
const legs = (mac = MAC) => [job('rust (windows-latest)', 'success'), job('rust (ubuntu-latest)', 'success'), mac];
const shards = (bad = '') => ['1/4 (windows-latest)', '2/4 (windows-latest)', '1/2 (ubuntu-latest)'].map(s => job(`shard ${s}`, s === bad ? 'failure' : 'success'));
const RED_JOBS = [...legs(job('rust (macos-latest)', 'success')), ...shards('2/4 (windows-latest)'), job('suite', 'failure')];
const GAP_JOBS = [...legs(), ...shards(), job('suite', 'success')];   // ci 48162003447's shape with suite passing under the new gate
// a fake gh: `runs` is the list it answers (newest first, as gh does); `jobs` (run id -> job list, or throws) the jobs API; every call
// is counted by verb (the jobs API as `api <id>`)
function fakeGh(runs, { log = LOG, jobs = () => RED_JOBS } = {}) {
  const g = args => {
    const api = args[0] === 'api' && args[1].match(/^repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/jobs\?per_page=100$/);
    g.calls.push(api ? `api ${api[1]}` : args.slice(0, 2).join(' '));
    if (api) return JSON.stringify({ total_count: 9, jobs: g.jobs(Number(api[1])) });
    if (args[0] === 'run' && args[1] === 'list') return JSON.stringify(g.runs);
    if (args[0] === 'run' && args[1] === 'view') { assert.ok(args.includes('--log-failed')); return log; }
    if (args[0] === 'workflow' && args[1] === 'list') return JSON.stringify([{ name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }]);
    throw new Error('unexpected gh ' + args.join(' '));
  };
  g.runs = runs; g.jobs = jobs; g.calls = [];
  return g;
}

test('redRun: the newest failure with no success after it; in-progress / cancelled runs neither clear nor raise it', () => {
  assert.equal(redRun([]), null);
  assert.equal(redRun([run(3, 'success', '2026-11-09T18:06:00Z'), run(2, 'failure', '2026-11-09T17:43:00Z')]), null, 'a later green clears it');
  assert.equal(redRun([run(3, '', '2026-11-09T18:06:00Z'), run(4, 'cancelled', '2026-11-09T18:01:00Z'), run(2, 'failure', '2026-11-09T17:43:00Z')]).databaseId, 2);
  assert.equal(redRun([run(5, 'failure', '2026-11-09T18:10:00Z'), run(2, 'failure', '2026-11-09T17:43:00Z')]).databaseId, 5, 'the newest red');
  assert.equal(redRun([run(2, 'failure', '2026-11-09T17:43:00Z'), run(3, 'success', '2026-11-09T18:06:00Z')]), null, 'order by createdAt, not list position');
});

test('failedTests: the ci-suite NEW RED lines (file :: name), else the node runner\'s failing-test list; deduped, prefixes stripped', () => {
  assert.deepEqual(failedTests(LOG), ['tests/queue-after.test.mjs :: CLI: norn run --after/--inputs queues (met now -> started at once)',
    'tests/gate.test.mjs :: tick: a minor wake runs the reduced prompt']);
  const plain = 'x\ty\t2026Z ✖ failing tests:\nx\ty\t2026Z \nx\ty\t2026Z test at tests/a.test.mjs:9:1\nx\ty\t2026Z ✖ a thing breaks (12.5ms)\nx\ty\t2026Z ✖ a thing breaks (12.5ms)\n';
  assert.deepEqual(failedTests(plain), ['a thing breaks']);
  assert.deepEqual(failedTests('no failures here'), []);
});

test('ciMain: one gh call per call at most - the list once per 10 min, the jobs then the failed log once per red run; gh absent = no red, never a throw', () => {
  const t = tmp('meta-ciw-'), cacheFile = path.join(t, 'ci-main.json');
  const gh = fakeGh([run(42667438887, 'failure', '2026-11-09T17:43:00Z'), run(42663820965, 'success', '2026-11-09T17:00:00Z')]);
  const o = { repo: 'example/norn', workflow: 'ci.yml', cacheFile, gh };
  let c = ciMain({ ...o, now: min(0) });
  assert.deepEqual(gh.calls, ['run list']);
  assert.equal(c.red.databaseId, 42667438887); assert.equal(c.red.seen, min(0).toISOString(), 'first seen = when Norn first read it red');
  assert.equal(c.red.failing, null, 'names not read yet');
  c = ciMain({ ...o, now: min(1) });
  assert.deepEqual(gh.calls, ['run list', 'api 42667438887'], 'the jobs first: a real red'); assert.equal(c.red.failing, null);
  c = ciMain({ ...o, now: min(2) });
  assert.deepEqual(gh.calls.slice(2), ['run view'], 'then the failed log, once');
  assert.equal(c.red.failing.length, 2); assert.equal(c.red.seen, min(0).toISOString());
  for (const m of [3, 5, 9]) ciMain({ ...o, now: min(m) });
  assert.equal(gh.calls.length, 3, 'cached: no call inside 10 min');
  gh.runs = [run(42668000000, '', '2026-11-09T18:05:00Z'), ...gh.runs];
  c = ciMain({ ...o, now: new Date(T0 + CI_TTL_MS) });
  assert.deepEqual(gh.calls.slice(3), ['run list']); assert.equal(c.red.databaseId, 42667438887, 'in progress after the red: still red');
  assert.equal(c.red.failing.length, 2, 'names kept for the same red run'); assert.equal(c.latest.databaseId, 42668000000);
  gh.runs[0] = run(42668000000, 'success', '2026-11-09T18:05:00Z');
  c = ciMain({ ...o, now: new Date(T0 + 2 * CI_TTL_MS) });
  assert.equal(c.red, null, 'a later green clears it');
  // gh absent / logged out: nothing red, nothing thrown, retried only after the TTL
  let n = 0;
  const broken = () => { n++; throw new Error('gh: not logged in'); };
  const b = { repo: 'o/r', gh: broken, cacheFile: path.join(t, 'broken.json') };
  assert.equal(ciMain({ ...b, now: min(0) }).red, null);
  assert.equal(ciMain({ ...b, now: min(3) }).red, null);
  assert.equal(n, 1);
  // a failed log read leaves the names unknown and is retried after the TTL, not on every call
  const g2 = fakeGh([run(7, 'failure', '2026-11-09T17:43:00Z')]);
  const b2 = { repo: 'o/r', cacheFile: path.join(t, 'g2.json') };
  ciMain({ ...b2, gh: g2, now: min(0) }); ciMain({ ...b2, gh: g2, now: min(1) });
  assert.equal(ciMain({ ...b2, gh: broken, now: min(2) }).red.failing, null);
  ciMain({ ...b2, gh: broken, now: min(3) });
  assert.equal(n, 2, 'one failed log read inside the TTL');
});

test('ciMain (L-14): gh fails after a red - the red is kept with its first-seen time and the answer carries the error; gh back = no error', () => {
  const cacheFile = path.join(tmp('meta-ciwk-'), 'ci-main.json');
  const gh = fakeGh([run(9, 'failure', '2026-11-09T17:43:00Z')]);
  assert.equal(ciMain({ repo: 'o/r', cacheFile, gh, now: min(0) }).red.databaseId, 9);
  const down = () => { throw new Error('gh: HTTP 502'); };
  const c = ciMain({ repo: 'o/r', cacheFile, gh: down, now: new Date(T0 + CI_TTL_MS) });
  assert.equal(c.red?.databaseId, 9, 'a red main stays red while gh is down');
  assert.equal(c.red.seen, min(0).toISOString(), 'first seen kept: the gate fact does not move');
  assert.match(c.error, /HTTP 502/);
  const up = ciMain({ repo: 'o/r', cacheFile, gh, now: new Date(T0 + 2 * CI_TTL_MS) });
  assert.equal(up.error, undefined); assert.equal(up.red.seen, min(0).toISOString());
});

test('gate fact: a red main run wakes the check-in once (ci:red:<run>, MAJOR); the same red does not re-wake; green leaving is no news; a new red wakes', () => {
  const state = path.join(tmp('meta-ciwg-'), 'state', 'demo');
  const gh = fakeGh([run(100, 'success', '2026-11-09T17:00:00Z')]);
  const p = { name: 'demo', state, ci: { repo: 'o/r', gh } };
  const B = { max_claude_workers: 2 }, LIVE = { band: 1, rate_ok: 1, rate_band: 0, quiet: false };
  const baseline = m => {
    const c = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'fake', lane: 'checkin' } }, { now: () => min(m), run: null });
    noteCheckin(state, { run: c.id, start: min(m).toISOString(), live: LIVE, budget: B });
    record(state, { kind: 'run', ev: 'end', id: c.id, by: 'launcher', data: { outcome: 'done', exit: 0 } }, { now: () => min(m + 1), run: null });
  };
  const gate = m => checkinGate({ state, budget: B, live: LIVE, now: min(m), probes: [ciProbe(p, { now: min(m) })] });
  baseline(0);
  assert.equal(gate(5).run, false, 'green main: no fact');
  gh.runs = [run(101, 'failure', '2026-11-09T18:08:00Z'), ...gh.runs];
  const g = gate(16);   // the 10-min cache (read at 5) expired: the tick reads the red run
  assert.equal(g.run, true); assert.equal(g.cls, 'major'); assert.deepEqual(g.changes, ['+ci:red:101']);
  baseline(17);
  assert.equal(gate(20).run, false, 'the check-in that started after it saw it: no second wake for the same red run');
  gh.runs = [run(102, 'success', '2026-11-09T18:20:00Z'), ...gh.runs];
  assert.equal(gate(30).run, false, 'green again: the row leaves, no wake');
  gh.runs = [run(103, 'failure', '2026-11-09T18:30:00Z'), ...gh.runs];
  assert.deepEqual(gate(41).changes, ['+ci:red:103'], 'a new red run wakes again');
  // the tick wires it: a project with `ci` gets the probe, one without does not
  assert.ok(gateProbes(p, {}).some(f => (f({ at: min(42).getTime(), running: [], runs: [], items: [] }) || []).includes('ci:red:103')));
  assert.ok(!gateProbes({ name: 'x', state }, {}).some(f => (f({ at: min(42).getTime(), running: [], runs: [], items: [] }) || []).some(x => x.startsWith('ci:'))));
  // gh absent: no fact, no throw
  const off = { name: 'demo', state: path.join(tmp('meta-ciwo-'), 'state', 'demo'), ci: { repo: 'o/r', gh: () => { throw new Error('ENOENT gh'); } } };
  assert.deepEqual(ciProbe(off, { now: min(0) })({ at: min(0).getTime() }), []);
});

test('digest: a CI-red row (run, sha, failing tests) while main is red; it leaves only when a later run on main is green', () => {
  const state = path.join(tmp('meta-ciwd-'), 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  const gh = fakeGh([run(42667438887, 'failure', '2026-11-09T17:43:00Z', 'e48344a0123456789')]);
  const p = { name: 'demo', state, ci: { repo: 'example/norn', gh } };
  const opt = m => ({ now: T0 + m * 60000, dlv: [], evalAfter: () => ({ met: false, gone: false }), ready: [] });
  let d = digest(state, p, opt(0));
  assert.deepEqual(d.sections.ci.map(r => [r.id, r.run, r.sha, r.failing]), [['CI-42667438887', 42667438887, 'e48344a0123456789', null]]);
  assert.equal(d.counts.ci, 1);
  digest(state, p, opt(1));   // second read: the jobs (a real red)
  d = digest(state, p, opt(2));   // third read: the failing tests
  assert.deepEqual(d.sections.ci[0].failing, failedTests(LOG));
  const md = renderDigest(d);
  assert.match(md, /CI red on main \(1\)/);
  assert.match(md, /CI-42667438887 example\/norn run 42667438887 e48344a01 failure created 2026-11-09T17:43:00Z/);
  assert.match(md, /tests\/queue-after\.test\.mjs :: CLI: norn run/);
  assert.match(md, /fix task \(never a re-run\): fix it on lane ci-fix stage CI-42667438887 round 1 - META rec add lane --name ci-fix/, 'the ONE ci-fix lane (lifecycle.mjs ciFixPlan)');
  gh.runs = [run(42668000000, '', '2026-11-09T18:05:00Z'), ...gh.runs];
  assert.equal(digest(state, p, opt(11)).sections.ci.length, 1, 'still red while the next run is in progress');
  gh.runs[0] = run(42668000000, 'success', '2026-11-09T18:05:00Z');
  assert.deepEqual(digest(state, p, opt(22)).sections.ci, [], 'a later green run: the row leaves');
  assert.deepEqual(digest(state, { name: 'noci', state }, opt(0)).sections.ci, [], 'no ci key: no section rows');
});

test('CHECKIN 2d: a synced check-in looks at the other homes before it queues a ci-fix round (DEC-a-673)', () => {
  const ck = fs.readFileSync(new URL('../engine/prompts/CHECKIN.md', import.meta.url), 'utf8').split(/\r?\n/);
  const at = ck.findIndex(l => l.startsWith('## 2d.')); assert.ok(at >= 0, 'section 2d exists');
  const end = ck.findIndex((l, i) => i > at && l.startsWith('## '));
  const d = ck.slice(at, end < 0 ? undefined : end).join('\n');
  for (const s of ['runs --homes', 'claim list', 'role:controller@', 'META stop', 'DEC-a-673']) assert.ok(d.includes(s), `2d names ${s}`);
});

// ci-junit-tests: a monorepo project's workflow is named after the project, not ci.yml. Before the fix the call asked for ci.yml and gh
// answered 404 (STATUS: "CI main: unknown", ci-main.json error "gh exited 1"); now the workflow comes from the repo's workflow list
function monoGh(runs) {
  const g = args => {
    g.calls.push(args.slice(0, 2).join(' '));
    if (args[0] === 'workflow' && args[1] === 'list') return JSON.stringify([{ name: 'web', path: '.github/workflows/web.yml', state: 'active' }, { name: 'kiln', path: '.github/workflows/kiln.yml', state: 'active' }]);
    if (args[0] === 'run' && args[1] === 'list') {
      const wf = args[args.indexOf('--workflow') + 1];
      if (wf !== 'kiln.yml') throw new Error(`gh exited 1: HTTP 404: workflow ${wf} not found on the default branch`);
      return JSON.stringify(runs);
    }
    throw new Error('unexpected gh ' + args.join(' '));
  };
  g.calls = [];
  return g;
}
test('a monorepo project without ci.workflow: the workflow named after its folder is read (the 404 on ci.yml is gone); resolved once', () => {
  const state = path.join(tmp('meta-ciwm-'), 'state', 'kiln-p'), gh = monoGh([run(5, 'success', '2026-11-09T17:50:00Z')]);
  const p = { name: 'kiln-p', subdir: 'kiln', state, ci: { repo: 'o/mono', branch: 'main', gh } };
  const c = projectCi(p, min(0));
  assert.equal(c.error, undefined); assert.equal(c.workflow, 'kiln.yml'); assert.equal(c.latest.databaseId, 5);
  assert.deepEqual(gh.calls, ['workflow list', 'run list']);
  projectCi(p, new Date(T0 + CI_TTL_MS));
  assert.deepEqual(gh.calls.slice(2), ['run list'], 'the workflow is kept in ci-main.json: no second workflow list');
  // the STATUS line (it knows the project's name, not its folder) reads the same cache
  assert.match(ciMainLine({ ...p.ci, name: p.name, cacheFile: path.join(state, 'ci-main.json'), now: new Date(T0 + CI_TTL_MS + 60000) }), /^CI main: success 5abcdef0/);
  // the old call, reproduced: ci.yml asked of a repo that has none -> the error names gh's own reason
  const old = ciMain({ repo: 'o/mono', workflow: 'ci.yml', cacheFile: path.join(state, 'old.json'), gh: monoGh([]), now: min(0) });
  assert.match(old.error, /gh exited 1: HTTP 404: workflow ci\.yml not found/);
  // nothing fits: the error says to set ci.workflow, and lists what there is
  const none = ciMain({ repo: 'o/mono', name: 'other', cacheFile: path.join(state, 'none.json'), gh: monoGh([]), now: min(0) });
  assert.match(none.error, /no workflow of o\/mono is named ci\.yml or after the project \(web\.yml, kiln\.yml\): set ci\.workflow/);
});

test('pickWorkflow: a hint (file or name) first, else ci.yml, else the only active one, else null; disabled ones do not count', () => {
  const wf = (file, name = file.replace(/\.ya?ml$/, ''), state = 'active') => ({ name, path: `.github/workflows/${file}`, state });
  assert.equal(pickWorkflow([wf('ci.yml'), wf('kiln.yml')], ['kiln', 'kiln-p']), 'kiln.yml');
  assert.equal(pickWorkflow([wf('ci.yml'), wf('build.yaml', 'kiln-p')], ['kiln', 'kiln-p']), 'build.yaml', 'by its name');
  assert.equal(pickWorkflow([wf('ci.yml'), wf('pr.yml')], ['norn']), 'ci.yml');
  assert.equal(pickWorkflow([wf('only.yml')], ['x']), 'only.yml');
  assert.equal(pickWorkflow([wf('a.yml'), wf('b.yml')], ['x']), null);
  assert.equal(pickWorkflow([wf('x.yml', 'x', 'disabled_manually'), wf('b.yml')], ['x']), 'b.yml');
});

// ---------- ciJunit: the CI runs' junit -> the case log ----------
const JUNIT = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'pytest-junit', 'junit.xml'), 'utf8');
const ciRun = (id, o = {}) => ({ databaseId: id, headSha: `${id}cafe`, headBranch: o.branch ?? 'main', event: o.event ?? 'push', status: o.status ?? 'completed', conclusion: o.status ? '' : 'success',
  createdAt: `2026-11-09T1${id % 10}:00:00Z`, updatedAt: `2026-11-09T1${id % 10}:20:00Z` });
// a fake gh for the sync: run list answers `runs` (newest first); run download writes the fixture junit for the ids in `arts`, else
// gh's own "no valid artifacts" error; down = gh failing on a download
function junitGh(runs, arts, { xml = JUNIT } = {}) {
  const g = args => {
    g.calls.push(args.slice(0, 3).join(' '));
    if (args[0] === 'workflow') return JSON.stringify([{ name: 'kiln', path: '.github/workflows/kiln.yml', state: 'active' }]);
    if (args[0] === 'run' && args[1] === 'list') { assert.ok(!args.includes('--branch'), 'main and pull requests: no branch filter'); return JSON.stringify(g.runs); }
    if (args[0] === 'run' && args[1] === 'download') {
      if (g.down) throw new Error('gh exited 1: HTTP 502');
      assert.equal(args[args.indexOf('--name') + 1], 'norn-junit');
      const dir = args[args.indexOf('--dir') + 1]; g.dirs.push(dir);
      assert.ok(path.resolve(dir).startsWith(path.resolve(SYSTEM_TMP)), 'downloaded under the OS temp folder, never a repo');
      if (!arts.includes(Number(args[2]))) throw new Error('gh exited 1: no valid artifacts found to download');
      fs.writeFileSync(path.join(dir, 'junit.xml'), xml); return '';
    }
    throw new Error('unexpected gh ' + args.join(' '));
  };
  Object.assign(g, { runs, calls: [], dirs: [], down: false });
  return g;
}
test('ciJunit: a CI run\'s norn-junit artifact -> case-log rows marked ci (run, sha, branch, event), at the run\'s end; the temp folder goes', () => {
  const d = tmp('meta-cij-'), state = path.join(d, 'state', 'kiln-p'), cacheDir = path.join(d, 'state', 'testcache');
  const gh = junitGh([ciRun(42, { event: 'pull_request', branch: 'fix-x' })], [42]);
  const r = ciJunit({ repo: 'o/mono', name: 'kiln-p', state, cacheDir, gh, now: min(0) });
  assert.deepEqual([r.workflow, r.read, r.none, r.waiting, r.error], ['kiln.yml', [{ run: 42, rows: 3 }], [], 0, undefined]);
  const rows = caseLog(cacheDir);
  assert.deepEqual(rows.map(x => [x.id, x.ok]), [['tests/test_a.py::test_plain', true], ['tests/test_a.py::TestCalc::test_method', true], ['tests/test_a.py::test_param', false]]);
  assert.deepEqual(rows[0], { at: '2026-11-09T12:20:00Z', run: null, state: 'kiln-p', file: 'tests/test_a.py', id: 'tests/test_a.py::test_plain', ms: 1, ok: true,
    ci: { run: 42, sha: '42cafe', branch: 'fix-x', event: 'pull_request' } });
  assert.ok(gh.dirs.length === 1 && !fs.existsSync(gh.dirs[0]), 'the download folder is removed');
  assert.equal(JSON.parse(fs.readFileSync(junitMemoFile(state), 'utf8')).runs[42].how, 'read');
});

test('ciJunit: newest first, at most 3 per call; only completed runs of main or a pull request; a run without the artifact is remembered, gh down is retried', () => {
  const d = tmp('meta-cijb-'), state = path.join(d, 'state', 'kiln-p'), cacheDir = path.join(d, 'state', 'testcache');
  const gh = junitGh([ciRun(9, { status: 'in_progress' }), ciRun(8), ciRun(7, { branch: 'feature' }), ciRun(6, { event: 'pull_request', branch: 'fix-y' }), ciRun(5), ciRun(4), ciRun(3)], [8, 6, 4, 3]);
  const o = { repo: 'o/mono', name: 'kiln-p', state, cacheDir, gh };
  let r = ciJunit({ ...o, now: min(0) });
  assert.deepEqual([r.read.map(x => x.run), r.none, r.waiting], [[8, 6], [5], 2], 'newest first: 8, 6 read, 5 has no artifact; 9 is running, 7 is another branch');
  assert.equal(gh.calls.filter(c => c.startsWith('run download')).length, 3, 'three downloads in one call');
  gh.down = true;
  r = ciJunit({ ...o, now: min(10) });
  assert.match(r.error, /^run 4: gh exited 1: HTTP 502/); assert.equal(r.waiting, 2, 'not remembered: read again next time');
  assert.equal(JSON.parse(fs.readFileSync(junitMemoFile(state), 'utf8')).error, r.error, 'the memory says why (the Tests tab\'s empty line reads it)');
  gh.down = false;
  r = ciJunit({ ...o, now: min(20) });
  assert.deepEqual([r.read.map(x => x.run), r.none, r.waiting, r.error], [[4, 3], [], 0, undefined]);
  const before = gh.calls.length;
  r = ciJunit({ ...o, now: min(30) });
  assert.deepEqual([r.read, r.none, r.waiting], [[], [], 0]);
  assert.deepEqual(gh.calls.slice(before), ['run list --repo'], 'every run read or remembered: no download');
  assert.deepEqual([...new Set(caseLog(cacheDir).map(x => x.ci.run))], [8, 6, 4, 3], 'each read run once');
  // a run that falls out of the listed window is dropped from the memory (it cannot come back)
  gh.runs = gh.runs.slice(0, 4);
  ciJunit({ ...o, now: min(40) });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(junitMemoFile(state), 'utf8')).runs).sort(), ['6', '8']);
});

test('fromProject: a junit written from the monorepo top (<folder>/tests/...) is keyed from the project folder, as cases.json is', () => {
  const rows = readJunit(JUNIT.split('file="tests/').join('file="kiln/tests/').split('classname="tests.').join('classname="kiln.tests.'));
  assert.equal(rows[0].id, 'kiln/tests/test_a.py::test_plain');
  assert.deepEqual(fromProject(rows, 'kiln').map(r => [r.file, r.id]).slice(0, 2), [['tests/test_a.py', 'tests/test_a.py::test_plain'], ['tests/test_a.py', 'tests/test_a.py::TestCalc::test_method']]);
  assert.deepEqual(fromProject(rows, null), rows, 'no folder: as written');
  assert.equal(fromProject(readJunit(JUNIT), 'kiln')[0].id, 'tests/test_a.py::test_plain', 'pytest run in the project folder: unchanged');
});

// RM-5 macos-not-run: a matrix leg GitHub never gave a runner (8 Dec: 18 macOS jobs, `cancelled`, 0 steps, runner name empty, after
// 15 min; annotation "not acquired by Runner of type hosted") is `not-run`, told apart from a leg that ran and ended badly (`red`).
// The two records are the jobs API's, trimmed (tests/fixtures/ci/macos-not-acquired.json).
test('legVerdicts: a cancelled leg with no step and no runner is not-run; any other end that is not success, or no record, is red', () => {
  const [rust, smoke] = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'ci', 'macos-not-acquired.json'), 'utf8')).jobs;
  const OS = ['windows-latest', 'ubuntu-latest', 'macos-latest'];
  const step = (n, conclusion = 'success') => ({ name: n, status: 'completed', conclusion, number: 1 });
  const job = (name, conclusion, steps = [step('Set up job')], runner_name = 'GitHub Actions 1000012636') => ({ name, status: 'completed', conclusion, steps, runner_name });
  const ran = os => job(`rust (${os})`, 'success');
  const v = (jobs, pattern = 'rust (*)') => legVerdicts(jobs, pattern, OS).map(l => [l.leg, l.verdict]);
  assert.deepEqual(v([ran('windows-latest'), ran('ubuntu-latest'), ran('macos-latest'), job('suite', 'failure'), job('shard 1/4 (windows-latest)', 'failure')]),
    [['rust (windows-latest)', 'ok'], ['rust (ubuntu-latest)', 'ok'], ['rust (macos-latest)', 'ok']], 'every leg green; jobs outside the pattern are not legs');
  assert.deepEqual(v([ran('windows-latest'), ran('ubuntu-latest'), rust]), [['rust (windows-latest)', 'ok'], ['rust (ubuntu-latest)', 'ok'], ['rust (macos-latest)', 'not-run']], 'ci 48162003447');
  assert.deepEqual(v([job('smoke (windows-latest)', 'success'), job('smoke (ubuntu-latest)', 'success'), smoke], 'smoke (*)').pop(), ['smoke (macos-latest)', 'not-run'], 'smoke 48162020328');
  assert.equal(legVerdicts([rust], 'rust (*)', OS).pop().id, 147816736049, 'the job id: its annotations name why');
  for (const [m, why] of [[job('rust (macos-latest)', 'cancelled', [step('Set up job'), step('Run actions/checkout@v4', 'cancelled')]), 'cancelled after a step ran'],
    [job('rust (macos-latest)', 'cancelled', []), 'cancelled with a runner, before its first step'],
    [job('rust (macos-latest)', 'failure', [step('Set up job'), step('cargo test', 'failure')]), 'a failed step'],
    [{ ...rust, conclusion: 'failure' }, 'failure with no step: not the not-acquired shape'],
    [{ ...rust, status: 'in_progress', conclusion: null }, 'still running'],
    [{ ...rust, conclusion: 'timed_out' }, 'timed out']])
    assert.deepEqual(v([ran('windows-latest'), ran('ubuntu-latest'), m]).pop(), ['rust (macos-latest)', 'red'], why);
  assert.deepEqual(v([ran('windows-latest'), rust]), [['rust (windows-latest)', 'ok'], ['rust (ubuntu-latest)', 'red'], ['rust (macos-latest)', 'not-run']], 'a leg with no record is red');
  assert.deepEqual(v([]).map(l => l[1]), ['red', 'red', 'red'], 'no job list: every leg red');
});

// RM-5 macos-not-run round 2: GitHub calls a run `failure` when its only bad job is a macOS leg it gave no runner, whatever `suite` says,
// and `gh run list` has no job field. The watch follows the gate: once per red run it reads the run's jobs; `suite` success and every
// other non-success job a not-run macOS leg (legVerdicts) = green with a gap, which clears an older red (decision of 8 Dec, option A).
const at = id => `2026-11-09T17:${String(id).padStart(2, '0')}:00Z`;
test('ciMain: a run whose only bad jobs are a not-run macOS leg and suite passed is green with a gap, named by run; the jobs read once', () => {
  const t = tmp('meta-ciwn-');
  // a. the run alone: red on the list read, green with the gap after its jobs read; no failed log for it
  const gh = fakeGh([run(7, 'failure', at(7), 'e48344a0123456789')], { jobs: () => GAP_JOBS }), o = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(t, 'a.json'), gh };
  assert.equal(ciMain({ ...o, now: min(0) }).red.databaseId, 7, 'the list alone cannot tell');
  let c = ciMain({ ...o, now: min(1) });
  assert.equal(c.red, null);
  assert.deepEqual(c.gap, { run: 7, sha: 'e48344a0123456789', legs: ['rust (macos-latest)'], why: 'GitHub gave no runner' });
  for (const m of [2, 5, 9]) c = ciMain({ ...o, now: min(m) });
  assert.deepEqual(gh.calls, ['run list', 'api 7'], 'a cleared run needs no failed log');
  // f. the jobs read is cached beside the failed log: after the TTL the list is read again, the jobs never
  for (const m of [10, 11, 21, 22]) c = ciMain({ ...o, now: min(m) });
  assert.deepEqual(gh.calls.slice(2), ['run list', 'run list'], 'no second jobs call on the same run'); assert.equal(c.red, null); assert.equal(c.gap.run, 7);
  // b. an older real red, then such a run: the red is cleared, the old red's jobs are never read
  const gb = fakeGh([run(8, 'failure', at(8)), run(6, 'failure', at(6))], { jobs: id => (id === 8 ? GAP_JOBS : RED_JOBS) }), ob = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(t, 'b.json'), gh: gb };
  assert.equal(ciMain({ ...ob, now: min(0) }).red.databaseId, 8);
  for (const m of [1, 2, 3]) c = ciMain({ ...ob, now: min(m) });
  assert.equal(c.red, null); assert.equal(c.gap.run, 8); assert.deepEqual(gb.calls, ['run list', 'api 8']);
  // a later real red is red again, and the gap is no longer the verdict
  gb.runs = [run(9, 'failure', at(9)), ...gb.runs];
  ciMain({ ...ob, now: min(10) }); c = ciMain({ ...ob, now: min(11) });
  assert.equal(c.red.databaseId, 9); assert.equal(c.gap, null); assert.deepEqual(gb.calls.slice(2), ['run list', 'api 9']);
});

test('ciMain: suite passed but GitHub reports failure for two not-run macOS jobs: green with both gaps named', () => {
  const gh = fakeGh([run(7, 'failure', at(7))], { jobs: () => [...GAP_JOBS, SMOKE_MAC] });
  const o = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(tmp('meta-ciw-'), 'ci.json'), gh };
  ciMain({ ...o, now: min(0) });
  const c = ciMain({ ...o, now: min(1) });
  assert.equal(c.red, null);
  assert.deepEqual(c.gap, { run: 7, sha: '7abcdef0123456789', legs: ['rust (macos-latest)', 'smoke (macos-latest)'], why: 'GitHub gave no runner' });
});

test('ciMain: suite red, a failed shard, a not-run Windows or ubuntu leg beside the not-run macOS leg - red as today, then its failed log', () => {
  const t = tmp('meta-ciwr-');
  const cases = [['c. suite failure', [...legs(), ...shards(), job('suite', 'failure')]],
    ['c. a failed shard, suite success', [...legs(), ...shards('1/2 (ubuntu-latest)'), job('suite', 'success')]],
    ['c. no suite job', [...legs(), ...shards()]],
    ['d. a not-run Windows leg', [{ ...MAC, name: 'rust (windows-latest)' }, job('rust (ubuntu-latest)', 'success'), MAC, ...shards(), job('suite', 'success')]],
    ['d. a not-run ubuntu leg', [job('rust (windows-latest)', 'success'), { ...MAC, name: 'rust (ubuntu-latest)' }, MAC, ...shards(), job('suite', 'success')]],
    ['a macOS leg that ran and was cancelled', [...legs(job('rust (macos-latest)', 'cancelled')), ...shards(), job('suite', 'success')]]];
  for (const [why, jobs] of cases) {
    const gh = fakeGh([run(7, 'failure', at(7))], { jobs: () => jobs }), o = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(t, `${why.replace(/\W+/g, '-')}.json`), gh };
    for (const m of [0, 1, 2, 3]) ciMain({ ...o, now: min(m) });
    const c = ciMain({ ...o, now: min(4) });
    assert.equal(c.red?.databaseId, 7, why); assert.equal(c.gap, null, why); assert.equal(c.red.failing.length, 2, why);
    assert.deepEqual(gh.calls, ['run list', 'api 7', 'run view'], why);
  }
});

test('ciMain: the jobs call fails or times out - red as today with error, never a throw; tried again only after the TTL', () => {
  const t = tmp('meta-ciwe-');
  for (const msg of ['gh exited 1: HTTP 502', 'spawnSync gh ETIMEDOUT']) {
    let fail = true;
    const gh = fakeGh([run(7, 'failure', at(7))], { jobs: () => { if (fail) throw new Error(msg); return GAP_JOBS; } }), o = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(t, `${msg.length}.json`), gh };
    ciMain({ ...o, now: min(0) });
    let c = ciMain({ ...o, now: min(1) });
    assert.equal(c.red.databaseId, 7); assert.ok(c.error.includes(msg), c.error); assert.match(c.error, /jobs of run 7/);
    for (const m of [2, 3, 9]) ciMain({ ...o, now: min(m) });
    assert.deepEqual(gh.calls, ['run list', 'api 7', 'run view'], 'one failed jobs read inside the TTL, then the failed log');
    fail = false;
    ciMain({ ...o, now: min(10) });
    c = ciMain({ ...o, now: min(11) });
    assert.deepEqual(gh.calls.slice(3), ['run list', 'api 7']); assert.equal(c.red, null); assert.equal(c.error, undefined); assert.equal(c.gap.run, 7);
  }
});

test('ciMain f: no jobs call for a success or cancelled run, nor for a red run a later green has cleared', () => {
  const gh = fakeGh([run(9, 'success', at(9)), run(8, 'cancelled', at(8)), run(6, 'failure', at(6))], { jobs: () => { throw new Error('no jobs call expected'); } });
  const o = { repo: 'o/r', workflow: 'ci.yml', cacheFile: path.join(tmp('meta-ciwf-'), 'ci-main.json'), gh };
  for (const m of [0, 1, 2, 10, 11]) ciMain({ ...o, now: min(m) });
  gh.runs = [run(10, 'cancelled', at(10)), ...gh.runs];
  for (const m of [20, 21]) ciMain({ ...o, now: min(m) });
  assert.deepEqual(gh.calls, ['run list', 'run list', 'run list']);
});

test('the gate fact and the digest row read the same cache: green for a run whose only gap is a not-run macOS leg', () => {
  const state = path.join(tmp('meta-ciwgn-'), 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  const gh = fakeGh([run(7, 'failure', at(7)), run(6, 'failure', at(6))], { jobs: () => GAP_JOBS });
  const p = { name: 'demo', state, ci: { repo: 'o/r', workflow: 'ci.yml', gh } };
  assert.deepEqual(ciProbe(p, { now: min(0) })({ at: min(0).getTime() }), ['ci:red:7'], 'the list read alone');
  assert.deepEqual(ciProbe(p, { now: min(1) })({ at: min(1).getTime() }), [], 'the jobs read: no gate fact');
  const opt = m => ({ now: T0 + m * 60000, dlv: [], evalAfter: () => ({ met: false, gone: false }), ready: [] });
  assert.deepEqual(digest(state, p, opt(2)).sections.ci, [], 'no CI-red row, the older red included');
  assert.deepEqual(gh.calls, ['run list', 'api 7']);
});
