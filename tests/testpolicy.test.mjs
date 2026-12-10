// test-diet S1: policy.tests (engine/lib/testpolicy.mjs) - its defaults, the scope hook's test rule (testsCheck), the run's test time
// from its transcript (testMsOf) and which test files a run runs (pickRun). Pure but for one temp test file (the browser check's read).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { classify } from '../engine/lib/testcmd.mjs';
import { pickTests } from '../engine/lib/cisuite.mjs';
import { testsPolicy, testsFree, policyWords, fullSuiteDeny, testsCheck, testMsOf, testRunOf, readTestRun, testFilesOf, pickRun, pickInRepo, listedIn } from '../engine/lib/testpolicy.mjs';
import { cacheDirOf, logFile } from '../engine/lib/testcache.mjs';

const DEF = { mode: 'light', run_budget_min: 3, browser: 'ci', full_suite: 'deny' };
const FREE = { mode: 'changed', run_budget_min: 0, browser: 'allow', full_suite: 'allow' };
// a refusal is { rule, why } (H4a): most cases read its words
const whyOf = (...a) => testsCheck(...a)?.why ?? null;

test('testsPolicy: the defaults fill a missing policy, a bad value gets its default, a good one stays; testsFree only when nothing is checked', () => {
  assert.deepEqual(testsPolicy(undefined), DEF);
  assert.deepEqual(testsPolicy({ tests: {} }), DEF);
  assert.deepEqual(testsPolicy({ tests: { mode: 'heavy', run_budget_min: -1, browser: 'yes', full_suite: 1 } }), DEF);
  assert.deepEqual(testsPolicy({ tests: { mode: 'off', run_budget_min: '0', browser: 'allow', full_suite: 'allow' } }), { mode: 'off', run_budget_min: 0, browser: 'allow', full_suite: 'allow' });
  assert.equal(testsPolicy({ tests: { run_budget_min: 'x' } }).run_budget_min, 3);
  assert.equal(testsFree(FREE), true);
  for (const k of Object.keys(DEF)) assert.equal(testsFree({ ...FREE, [k]: DEF[k] }), false, k);
  assert.equal(policyWords(DEF), 'policy.tests: mode light, budget 3 min, browser ci, full suite deny');
  assert.match(policyWords(FREE), /budget none/);
});

test('fullSuiteDeny: names norn tests run --changed for node, the pytest command for pytest, the rulings and CI', () => {
  const node = fullSuiteDeny(classify('node engine/bin/ci-suite.mjs'));
  assert.match(node, /`norn tests run --changed`/);
  assert.match(node, /`norn tests run tests\/<file>\.test\.mjs`/);
  assert.match(node, /Q-28/);
  assert.match(node, /runs in CI/);
  assert.match(node, /resumed run/);
  assert.match(fullSuiteDeny(classify('pytest tests')), /python -m pytest <tests\/test_x\.py>/);
});

test('testsCheck: the full suite, mode off, the budget, a browser file and a direct node run are refused with the command that works; the rest passes', () => {
  const read = f => /page\.test/.test(f) ? "import { skipWhy } from './helpers/cdp.mjs';" : 'plain';
  const chk = (cmd, t = DEF, o = {}) => whyOf(cmd, t, { read, ...o }), rule = (cmd, t = DEF, o = {}) => testsCheck(cmd, t, { read, ...o })?.rule ?? null;
  // H4a: each refusal names its scope.mjs HOOK_RULES id
  assert.deepEqual([rule('node engine/bin/ci-suite.mjs'), rule('norn tests run --changed', { ...DEF, mode: 'off' }), rule('norn tests run tests/a.test.mjs', DEF, { testMs: 180000 }),
    rule('node --test tests/page.test.mjs'), rule('node --test tests/a.test.mjs'), rule('git status')], ['H-full-suite', 'H-tests-off', 'H-tests-budget', 'H-tests-browser', 'H-tests-direct', null]);
  // not a test command: never refused, whatever the policy
  for (const t of [DEF, { ...DEF, mode: 'off' }]) assert.equal(chk('git status', t, { testMs: 1e9 }), null);
  // the full suite: refused under deny (every mode), allowed under allow (then the other rules apply)
  assert.match(chk('node engine/bin/ci-suite.mjs'), /^a full test suite \(ci-suite\).*full_suite = deny/);
  assert.match(chk('node engine/bin/ci-suite.mjs', { ...DEF, full_suite: 'allow' }), /norn tests run --changed/);
  assert.equal(chk('node engine/bin/ci-suite.mjs', FREE), null);
  // mode off: every test command, `norn tests run` too
  for (const c of ['norn tests run --changed', 'node --test tests/a.test.mjs', 'python -m pytest tests/test_x.py'])
    assert.match(chk(c, { ...DEF, mode: 'off' }), /policy\.tests\.mode = off/, c);
  // the budget: refused at or past it (min -> ms), passed under it, unknown time (null) = no check, 0 = no budget
  assert.match(chk('norn tests run tests/a.test.mjs', DEF, { testMs: 180000 }), /spent 3\.0 min in tests, past its budget \(policy\.tests\.run_budget_min = 3\): stop testing and finish/);
  assert.equal(chk('norn tests run tests/a.test.mjs', DEF, { testMs: 179999 }), null);
  assert.equal(chk('norn tests run tests/a.test.mjs', DEF, { testMs: null }), null);
  assert.equal(chk('norn tests run tests/a.test.mjs', { ...DEF, run_budget_min: 0 }, { testMs: 1e9 }), null);
  assert.match(chk('python -m pytest tests/test_x.py', DEF, { testMs: 1e6 }), /past its budget/, 'the budget counts every runner');
  // a browser file run straight by node: refused under browser ci, naming the file and the norn command; allow -> the norn redirect
  assert.match(chk('node --test tests/page.test.mjs tests/a.test.mjs'), /^tests\/page\.test\.mjs holds browser \(page\) tests.*`norn tests run tests\/page\.test\.mjs`/);
  assert.match(chk('node --test tests/page.test.mjs', { ...DEF, browser: 'allow' }), /^in a run node tests go through Norn: `norn tests run tests\/page\.test\.mjs`/);
  // a direct node --test / ci-suite --changed: sent to norn tests run (the cache, the browser skip)
  assert.match(chk('META_ROOT=/tmp/r node --test tests/a.test.mjs'), /`norn tests run tests\/a\.test\.mjs`.*policy\.tests: mode light/);
  assert.match(chk('node engine/bin/ci-suite.mjs --changed origin/main'), /`norn tests run --changed` \(policy\.tests\.mode = light/);
  assert.match(chk('node engine/bin/ci-suite.mjs --changed origin/main', { ...DEF, mode: 'changed' }), /policy\.tests\.mode = changed/);
  // the norn runner itself and other runners pass under budget; a free policy passes them all
  for (const c of ['norn tests run --changed', 'norn tests run tests/a.test.mjs', 'python -m pytest tests/test_x.py']) assert.equal(chk(c), null, c);
  for (const c of ['node --test tests/page.test.mjs', 'node engine/bin/ci-suite.mjs --changed origin/main']) assert.equal(chk(c, FREE, { testMs: 1e9 }), null, c);
});

test('testsCheck (DEC-a-651 Q4): past the budget ONE rerun of files that failed earlier passes; a second one, or a file that did not fail, is refused; under budget nothing changes', () => {
  const past = { testMs: 200000, failed: ['tests/slop.test.mjs'], ran: ['tests/slop.test.mjs'] };
  assert.equal(whyOf('norn tests run tests/slop.test.mjs', DEF, { ...past, reruns: 0 }), null, 'the rerun of the failed file');
  assert.match(whyOf('norn tests run tests/slop.test.mjs', DEF, { ...past, reruns: 1 }), /past its budget.*one rerun of a file that failed earlier in this run is spent/);
  assert.match(whyOf('norn tests run tests/a.test.mjs', DEF, past), /past its budget.*ONE more command passes: `norn tests run tests\/slop\.test\.mjs` \(the one rerun of the files that failed earlier in this run\)/);
  assert.match(whyOf('norn tests run tests/slop.test.mjs tests/a.test.mjs', DEF, past), /past its budget/, 'every file must have failed');
  assert.match(whyOf('norn tests run --changed', DEF, past), /past its budget/, 'no named files: no rerun');
  assert.doesNotMatch(whyOf('norn tests run tests/a.test.mjs', DEF, { testMs: 200000 }), /rerun/, 'nothing failed: the plain deny');
  assert.equal(whyOf('norn tests run tests/a.test.mjs', DEF, { testMs: 1000, failed: [], reruns: 5 }), null, 'under budget: as before');
  assert.match(whyOf('node engine/bin/ci-suite.mjs', DEF, { ...past, failed: [] }), /full test suite/, 'the full-suite rule is untouched');
});

test('testsCheck (RM-35, owner Q-28): past the budget each test file the brief\'s Tests line names runs once (its first run) beside the one rerun of failed files; the rest is refused, naming the one command that passes', () => {
  const past = { testMs: 200000, named: ['tests/d.test.mjs', 'tests/e.test.mjs', 'tests/slop.test.mjs'], ran: ['tests/e.test.mjs', 'tests/slop.test.mjs'], failed: ['tests/slop.test.mjs'], reruns: 0 };
  assert.equal(whyOf('norn tests run tests/d.test.mjs', DEF, past), null, 'a named file not yet run passes');
  assert.match(whyOf('norn tests run tests/e.test.mjs', DEF, past), /past its budget/, 'a named file with a row is refused');
  assert.equal(whyOf('norn tests run tests/slop.test.mjs tests/d.test.mjs 2>&1 | tail -5', DEF, past), null, 'a failed file and a named unrun file in one command pass');
  assert.match(whyOf('norn tests run tests/d.test.mjs tests/x.test.mjs', DEF, past), /past its budget.*ONE more command passes: `norn tests run tests\/slop\.test\.mjs tests\/d\.test\.mjs` \(the one rerun of the files that failed earlier in this run, and the first run of the files the brief's Tests line names\)/,
    'a file the Tests line does not name is refused, and the deny text lists the one command that passes');
  assert.match(whyOf('norn tests run --changed', DEF, past), /past its budget/, '--changed is refused');
  const spent = { ...past, reruns: 1 };
  assert.match(whyOf('norn tests run tests/slop.test.mjs', DEF, spent), /past its budget.*one rerun of a file that failed earlier in this run is spent.*ONE more command passes: `norn tests run tests\/d\.test\.mjs` \(the first run/, 'a second rerun is refused');
  assert.equal(whyOf('norn tests run tests/d.test.mjs', DEF, spent), null, 'the first run of a named file spends no rerun');
  assert.match(whyOf('node --test tests/d.test.mjs', DEF, past), /past its budget/, 'only `norn tests run`');
  assert.match(whyOf('norn tests run tests/x.test.mjs', DEF, { ...spent, named: ['tests/e.test.mjs'], pages: ['tests/p.test.mjs'] }), /is spent\. GitHub CI/, 'nothing left: no command offered');
  assert.equal(whyOf('norn tests run tests/x.test.mjs', DEF, { ...past, testMs: 1000 }), null, 'under budget: as before');
  assert.equal(whyOf('norn tests run tests/x.test.mjs', { ...DEF, run_budget_min: 0 }, { ...past, testMs: 1e9 }), null, 'no budget: as before');
});

test('testsCheck (RM-35 page-row): past the budget a `--page` command with one file passes while the run has no page row; with a page row, with two files, or without `--page` it is refused, and the deny text names the `--page` command once', () => {
  const past = { testMs: 200000, ran: ['tests/a.test.mjs'], failed: [], reruns: 0, named: [], pages: [] };
  assert.equal(whyOf('norn tests run --page tests/page.test.mjs', DEF, past), null, 'the one page command passes');
  assert.equal(whyOf('norn tests run --page tests/page.test.mjs', DEF, { ...past, reruns: 1 }), null, 'a spent rerun does not spend it');
  for (const [cmd, o, why] of [['norn tests run --page tests/page.test.mjs', { ...past, pages: ['tests/page.test.mjs'] }, 'a page row of this run'],
    ['norn tests run --page tests/page.test.mjs tests/b.test.mjs', past, 'two files'], ['norn tests run tests/page.test.mjs', past, 'no --page'], ['norn tests run --page --changed', past, 'no file']])
    assert.match(whyOf(cmd, DEF, o), /past its budget/, why);
  const deny = whyOf('norn tests run tests/x.test.mjs', DEF, past);
  assert.equal(deny.split('--page').length, 2, `the deny names --page once: ${deny}`);
  assert.match(whyOf('norn tests run tests/x.test.mjs', DEF, { ...past, failed: ['tests/a.test.mjs'] }), /ONE more command passes: `norn tests run tests\/a\.test\.mjs`/, 'the one command does not grow a second');
  assert.doesNotMatch(whyOf('norn tests run tests/x.test.mjs', DEF, { ...past, pages: ['tests/page.test.mjs'] }), /--page/, 'spent: not named');
  assert.match(whyOf('node --test tests/page.test.mjs', DEF, { read: () => "import './helpers/cdp.mjs';" }), /`norn tests run --page tests\/page\.test\.mjs`/, 'the browser deny names it');
});

test('testFilesOf: the node test files of a Tests line: backticked commands, bare paths (the Done check\'s light set and the hook past the budget read it)', () => {
  const ex = new Set(['tests/a.test.mjs', 'tests/b.test.mjs', 'docs/x.md']), exists = w => ex.has(w);
  assert.deepEqual(testFilesOf('ONE command: `norn tests run tests/a.test.mjs tests/c.test.mjs`, then `node --test tests/b.test.mjs` and `python -m pytest tests/test_y.py`', exists),
    { files: ['tests/a.test.mjs', 'tests/c.test.mjs', 'tests/b.test.mjs'], cmds: ['python -m pytest tests/test_y.py'], other: [] }, 'backticked: every node runner\'s files, as written; the rest a command');
  assert.deepEqual(testFilesOf('tests/a.test.mjs, tests\\b.test.mjs + docs/x.md tests/gone.test.mjs; the budget, plainly.', exists),
    { files: ['tests/a.test.mjs', 'tests/b.test.mjs'], cmds: [], other: ['docs/x.md'] }, 'bare: the paths that exist, node test files apart');
  for (const t of [null, undefined, '', 'the budget, plainly']) assert.deepEqual(testFilesOf(t, exists), { files: [], cmds: [], other: [] });
});

test('testRunOf (DEC-a-683): the failed files and the rerun past the budget come from this run\'s test cache log rows, never the output (a pipe may cut the result lines)', () => {
  const use = (id, ts, command) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const res = (id, ts, content, err = false) => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: err }] } });
  const t = s => `2026-11-20T10:${s}Z`, B = 180000, row = (at, file, ok, run = 'RUN-7') => ({ at: t(at), run, file, key: 'k', how: 'ran', ok, ms: 1000 });
  // RUN-b-955: the FAIL line came before the failure details, `| tail -30` cut it; the log rows were written whatever the pipe kept
  const lines = [use('a', t('00:00'), 'norn tests run tests/x.test.mjs tests/b.test.mjs 2>&1 | tail -30'), res('a', t('03:10'), '    at TestContext.<anonymous>\ntests run: 2 file(s): 2 ran, 0 reused, 1 red', true)];
  const rows = [row('01:00', 'tests/x.test.mjs', false), row('03:05', 'tests/b.test.mjs', true)];
  const of = (rs, run = 'RUN-7') => testRunOf(lines.join('\n'), B, { run, rows: rs }), chk = (cmd, o) => whyOf(cmd, DEF, { testMs: o.ms, failed: o.failed, reruns: o.reruns, ran: o.ran });
  assert.deepEqual(of(rows), { ms: 190000, failed: ['tests/x.test.mjs'], ran: ['tests/b.test.mjs', 'tests/x.test.mjs'], reruns: 0, pages: [] }, 'the rows the budget-crossing command wrote itself are no rerun');
  assert.equal(chk('norn tests run tests/x.test.mjs', of(rows)), null, 'the one rerun of the failed file passes');
  assert.match(chk('norn tests run tests/b.test.mjs', of(rows)), /ONE more command passes: `norn tests run tests\/x\.test\.mjs`/);
  // the rerun, piped too: one command writing two rows after the budget was spent is ONE rerun; the next test command is refused
  const more = [...rows, row('04:50', 'tests/x.test.mjs', true), row('04:55', 'tests/x.test.mjs', true)];
  lines.push(use('x', t('04:00'), 'norn tests run tests/x.test.mjs | grep -E "tests run"'), res('x', t('05:00'), 'tests run: 1 file(s): 1 ran, 0 reused'));
  assert.deepEqual(of(more), { ms: 250000, failed: ['tests/x.test.mjs'], ran: ['tests/b.test.mjs', 'tests/x.test.mjs'], reruns: 1, pages: [] });
  // RM-35: a first run written past the budget is no rerun; a later row of the same file is
  const first = [...rows, row('04:50', 'tests/d.test.mjs', false)];
  assert.deepEqual(of(first), { ms: 250000, failed: ['tests/d.test.mjs', 'tests/x.test.mjs'], ran: ['tests/b.test.mjs', 'tests/d.test.mjs', 'tests/x.test.mjs'], reruns: 0, pages: [] }, 'ran holds this run\'s file names; a first run past the budget leaves reruns 0');
  assert.equal(of([...first, row('04:58', 'tests/d.test.mjs', true)]).reruns, 1, 'a later row of the same file makes it 1');
  assert.match(chk('norn tests run tests/x.test.mjs', of(more)), /past its budget.*one rerun of a file that failed earlier in this run is spent/);
  // rows of another run are not this run's; no run id (a session that is no run) reads none
  assert.deepEqual(of(more.map(r => ({ ...r, run: 'RUN-8' }))), { ms: 250000, failed: [], ran: [], reruns: 0, pages: [] });
  assert.deepEqual(of(more, null), { ms: 250000, failed: [], ran: [], reruns: 0, pages: [] });
  assert.equal(testRunOf(lines.join('\n'), Infinity, { run: 'RUN-7', rows: more }).reruns, 0, 'no budget: no rerun counted');
  // no log, or no failed row: the plain refusal, as before
  for (const rs of [[], rows.filter(r => r.ok)]) {
    const o = of(rs), why = chk('norn tests run tests/x.test.mjs', o);
    assert.deepEqual(o.failed, []);
    assert.match(why, /past its budget/);
    assert.doesNotMatch(why, /rerun/);
  }
  // one source: a FAIL result line in the output with no log row is not a failed file
  assert.deepEqual(testRunOf(res('z', t('06:00'), 'FAIL tests/x.test.mjs 1.0 s'), B, { run: 'RUN-7', rows: [] }).failed, []);
  assert.equal(testMsOf(lines.join('\n')), 250000);
});

test('testRunOf (RM-35 page-row): a page row written after the budget was spent is in `pages` and `ran` and not in `reruns`; a failed page row is in `failed`', () => {
  const use = (id, ts, command) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const res = (id, ts, content) => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  const t = s => `2026-11-20T10:${s}Z`, row = (at, file, ok, page) => ({ at: t(at), run: 'RUN-7', file, key: 'k', how: 'ran', ok, ms: 1000, ...(page ? { page: true } : {}) });
  const text = [use('a', t('00:00'), 'norn tests run tests/page.test.mjs'), res('a', t('03:10'), 'tests run: 1 file(s)')].join('\n');
  const rows = [row('01:00', 'tests/page.test.mjs', true), row('04:00', 'tests/page.test.mjs', false, true)];
  assert.deepEqual(testRunOf(text, 180000, { run: 'RUN-7', rows }), { ms: 190000, failed: ['tests/page.test.mjs'], ran: ['tests/page.test.mjs'], reruns: 0, pages: ['tests/page.test.mjs'] });
  assert.equal(testRunOf(text, 180000, { run: 'RUN-7', rows: [...rows, row('04:30', 'tests/page.test.mjs', true)] }).reruns, 1, 'a later plain row of the red page file is the one rerun');
  assert.deepEqual(testRunOf(text, 180000, { run: 'RUN-7', rows: rows.slice(0, 1) }).pages, [], 'no page row');
});

test('readTestRun: the transcript file plus the test cache log of the run state dir (where testcache.mjs writes it), this run\'s rows only; an unreadable transcript is null', () => {
  const d = mkTmp('meta-tp-run-'), tr = path.join(d, 'transcript.jsonl'), state = path.join(d, 'state', 'norn'), dir = cacheDirOf(state), t = s => `2026-11-20T10:${s}Z`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(tr, [JSON.stringify({ type: 'assistant', timestamp: t('00:00'), message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'norn tests run tests/x.test.mjs | tail -3' } }] } }),
    JSON.stringify({ type: 'user', timestamp: t('03:10'), message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'cut' }] } })].join('\n'));
  fs.writeFileSync(logFile(dir), [{ at: t('01:00'), run: 'RUN-7', file: 'tests/x.test.mjs', ok: false }, { at: t('01:00'), run: 'RUN-8', file: 'tests/y.test.mjs', ok: false }].map(r => JSON.stringify(r) + '\n').join(''));
  fs.appendFileSync(logFile(dir), 'not json\n');
  assert.deepEqual(readTestRun(tr, 180000, { run: 'RUN-7', state }), { ms: 190000, failed: ['tests/x.test.mjs'], ran: ['tests/x.test.mjs'], reruns: 0, pages: [] });
  assert.deepEqual(readTestRun(tr, 180000, { run: 'RUN-7', state: path.join(d, 'none', 'norn') }), { ms: 190000, failed: [], ran: [], reruns: 0, pages: [] }, 'no log: nothing failed');
  assert.deepEqual(readTestRun(tr, 180000, { run: null, state }).failed, [], 'no run id: no rows');
  assert.equal(readTestRun(path.join(d, 'missing.jsonl'), 180000, { run: 'RUN-7', state }), null);
});

test('testsCheck: the browser check reads the named file relative to cwd (its default read)', () => {
  const d = mkTmp('meta-tp-');
  fs.mkdirSync(path.join(d, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(d, 'tests', 'p.test.mjs'), "import { cdp } from './helpers/cdp.mjs';\n");
  fs.writeFileSync(path.join(d, 'tests', 'q.test.mjs'), "import test from 'node:test';\n");
  assert.match(whyOf('node --test tests/p.test.mjs', DEF, { cwd: d }), /holds browser/);
  assert.match(whyOf('node --test tests/q.test.mjs', DEF, { cwd: d }), /^in a run node tests go through Norn/);
  assert.match(whyOf('node --test tests/missing.test.mjs', DEF, { cwd: d }), /^in a run node tests go through Norn/, 'an unreadable file is not a browser test');
});

test('testMsOf: the union of the finished test calls of a transcript (overlaps once, open and non-test calls not at all)', () => {
  const use = (id, ts, command) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const res = (id, ts) => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const t = s => `2026-11-20T10:${s}Z`;
  const two = [use('a', t('00:00'), 'norn tests run tests/a.test.mjs'), res('a', t('01:00')), use('g', t('01:00'), 'git status'), res('g', t('05:00')),
    use('b', t('02:00'), 'node --test tests/b.test.mjs'), res('b', t('02:30'))].join('\n');
  assert.equal(testMsOf(two), 90000);
  const overlap = [use('a', t('00:00'), 'norn tests run tests/a.test.mjs'), use('b', t('00:30'), 'node --test tests/b.test.mjs'), res('a', t('01:00')), res('b', t('01:30')),
    use('c', t('03:00'), 'norn tests run --changed'), 'not json'].join('\n');
  assert.equal(testMsOf(overlap), 90000, 'a and b overlap: 0:00-1:30; c never finished');
  assert.equal(testMsOf(''), 0);
  assert.equal(testMsOf(null), 0);
});

test('pickRun: light = the changed tests plus ONE direct test per changed module (own, else named after it, else an importer, fastest first); changed = the ci-suite pick', () => {
  const src = {
    'tests/alpha.test.mjs': "import { a } from '../engine/lib/alpha.mjs';",
    'tests/beta-x.test.mjs': "import { b } from '../engine/lib/beta.mjs';",
    'tests/beta-y.test.mjs': "import { b } from '../engine/lib/beta.mjs';",
    'tests/uses-gamma.test.mjs': "import { g } from '../engine/lib/gamma.mjs';",
    'tests/also-gamma.test.mjs': "import { g } from '../engine/lib/gamma.mjs'; import { a } from '../engine/lib/alpha.mjs';",
    'tests/other.test.mjs': "import test from 'node:test';",
  };
  const tests = Object.keys(src), read = f => src[f] ?? null;
  const light = (changed, o = {}) => pickRun({ mode: 'light', changed, tests, read, ...o });
  assert.deepEqual(light(['engine/lib/alpha.mjs']), { run: ['tests/alpha.test.mjs'], none: [], left: [] }, 'its own test, not the other importer');
  assert.deepEqual(light(['engine/lib/beta.mjs']).run, ['tests/beta-x.test.mjs'], 'one named after it');
  assert.deepEqual(light(['engine/lib/beta.mjs'], { ms: { 'tests/beta-x.test.mjs': 9000, 'tests/beta-y.test.mjs': 100 } }).run, ['tests/beta-y.test.mjs'], 'the fastest');
  assert.deepEqual(light(['engine/lib/gamma.mjs']).run, ['tests/also-gamma.test.mjs'], 'a direct importer (by name when no times)');
  assert.deepEqual(light(['engine/lib/gamma.mjs'], { ms: { 'tests/uses-gamma.test.mjs': 5 } }).run, ['tests/uses-gamma.test.mjs']);
  assert.deepEqual(light(['engine/lib/gamma.mjs'], { per: 2 }).run, ['tests/also-gamma.test.mjs', 'tests/uses-gamma.test.mjs']);
  const r = light(['engine/lib/delta.mjs', 'tests/other.test.mjs', 'docs/TESTING.md', 'engine\\lib\\alpha.mjs']);
  assert.deepEqual(r, { run: ['tests/alpha.test.mjs', 'tests/other.test.mjs'], none: ['engine/lib/delta.mjs'], left: [] }, 'a changed test runs; a module no test reaches is named; a doc is no module');
  assert.deepEqual(light(['engine/lib/gamma.mjs'], { impact: { sources: { 'engine/lib/gamma.mjs': ['tests/uses-gamma.test.mjs'] } } }).run, ['tests/uses-gamma.test.mjs'], 'the impact map confirms importers');
  const ch = pickRun({ mode: 'changed', changed: ['engine/lib/gamma.mjs'], tests, read });
  assert.deepEqual([...ch.run].sort(), ['tests/also-gamma.test.mjs', 'tests/uses-gamma.test.mjs']);
  assert.deepEqual(ch.none, []);
});

// W9A (PLAN-W9 3.2): a test that imports a loader directly covers the modules its `// loads:` header names, at the same one level
test('pickRun: light and changed pick the test that imports a loader for a change of a module its // loads: header matches', () => {
  const src = {
    'engine/dash/server.mjs': "// the dashboard\n// loads: engine/dash/routes/*.mjs\nimport fs from 'node:fs';",
    'tests/dash.test.mjs': "import { createDashboard } from '../engine/dash/server.mjs';",
    'tests/other.test.mjs': "import test from 'node:test';",
  };
  const tests = ['tests/dash.test.mjs', 'tests/other.test.mjs'], read = f => src[f] ?? null;
  for (const mode of ['light', 'changed']) assert.deepEqual(pickRun({ mode, changed: ['engine/dash/routes/lanes.mjs'], tests, read }), { run: ['tests/dash.test.mjs'], none: [], left: [] }, mode);
  assert.deepEqual(pickRun({ mode: 'light', changed: ['engine/dash/lanes.mjs'], tests, read }).none, ['engine/dash/lanes.mjs'], 'a file the glob does not match');
});

// task-NORN-TEST-READS (DEC-a-648): a test's `// reads:` header picks it when a file it declares changed, in both modes
test('pickRun: a test whose // reads: header matches a changed file runs (light: besides the per pick; changed: a close pick); a header-only file is not in none', () => {
  const src = {
    'tests/alpha.test.mjs': "import { a } from '../engine/lib/alpha.mjs';",
    'tests/ci.test.mjs': "// the workflows\n// reads: .github/workflows/*.yml\nimport test from 'node:test';",
    'tests/lint.test.mjs': "// reads: **\nimport test from 'node:test';",
    'tests/late.test.mjs': "import test from 'node:test';\n// reads: .github/workflows/*.yml",
  };
  const tests = Object.keys(src), read = f => src[f] ?? null;
  assert.deepEqual(pickRun({ mode: 'light', changed: ['.github/workflows/pr.yml'], tests, read }), { run: ['tests/ci.test.mjs', 'tests/lint.test.mjs'], none: [], left: [] }, 'not the test whose reads line is past its first code line');
  assert.deepEqual(pickRun({ mode: 'light', changed: ['engine/lib/alpha.mjs'], tests, read }).run, ['tests/alpha.test.mjs', 'tests/lint.test.mjs'], 'the per pick and every header that matches');
  assert.deepEqual(pickRun({ mode: 'changed', changed: ['.github/workflows/pr.yml'], tests, read }), { run: ['tests/ci.test.mjs', 'tests/lint.test.mjs'], none: [], left: [] });
});

// NORN-IMPACT-READS: cisuite pickTests - a test the impact map's recorded reads name for a changed doc ranks with the importers, under the cap
test('pickTests: impact.json recorded readers of a changed doc are picked under the importers cap; no impact map, no recorded pick', () => {
  const tests = Array.from({ length: 22 }, (_, i) => `tests/r${String(i).padStart(2, '0')}.test.mjs`), read = () => "import test from 'node:test';\n";
  const impact = { sources: {}, recorded: { 'docs/p.md': Object.fromEntries(tests.map(t => [t, { basis: 'recorded', key: 'k', at: 'now' }])) } };
  assert.deepEqual(pickTests(['docs/p.md'], tests, read, Infinity, impact).run, tests);
  assert.deepEqual(pickTests(['docs/p.md'], tests, read, 20).run, [], 'no impact map: no recorded pick');
  const ch = pickTests(['docs/p.md'], tests, read, 20, impact);
  assert.deepEqual([ch.run.length, ch.left], [20, ['tests/r20.test.mjs', 'tests/r21.test.mjs']]);
});

// DEC-a-677 (RM-26): the lane picks use impact.json's recorded readers of a changed non-code file; no impact map, the pick as before
test('pickRun: light and changed pick the recorded readers of a changed doc (only tests that exist); impact null picks as before', () => {
  const src = { 'tests/a.test.mjs': "import test from 'node:test';\n", 'tests/b.test.mjs': "import test from 'node:test';\n", 'tests/lint.test.mjs': "// reads: **\nimport test from 'node:test';\n" };
  const tests = Object.keys(src), read = f => src[f] ?? null, rec = { basis: 'recorded', key: 'k', at: 'now' };
  const impact = { sources: {}, recorded: { 'engine/prompts/CHECKIN.md': { 'tests/a.test.mjs': rec, 'tests/gone.test.mjs': rec } } };
  for (const mode of ['light', 'changed']) {
    assert.deepEqual(pickRun({ mode, changed: ['engine/prompts/CHECKIN.md'], tests, read, impact }), { run: ['tests/a.test.mjs', 'tests/lint.test.mjs'], none: [], left: [] }, mode);
    assert.deepEqual(pickRun({ mode, changed: ['engine/prompts/CHECKIN.md'], tests, read }), { run: ['tests/lint.test.mjs'], none: [], left: [] }, `${mode}: impact null`);
  }
});

// pick-lists S1 (RM-b-73): a test whose `// lists:` header matches an added, removed or renamed path runs in both modes; an edit does not pick it
test('pickRun: a // lists: test runs for a listed (added, removed, renamed) path in light and changed mode, not for an edit of the same path', () => {
  const src = { 'tests/rows.test.mjs': "// lists: engine/lib/**\nimport test from 'node:test';", 'tests/other.test.mjs': "import test from 'node:test';" };
  const tests = Object.keys(src), read = f => src[f] ?? null;
  for (const mode of ['light', 'changed']) {
    assert.deepEqual(pickRun({ mode, changed: ['engine/lib/new.mjs'], listed: ['engine/lib/new.mjs'], tests, read }).run, ['tests/rows.test.mjs'], mode);
    assert.deepEqual(pickRun({ mode, changed: ['engine/lib/new.mjs'], tests, read }).run, [], `${mode}: an edit`);
  }
});

// controller note (9 Dec): a run that adds a file under engine/lib or engine/dash and runs `norn tests run --changed` is given
// tests/codemapgraph.test.mjs (every engine/lib and engine/dash file in one code-areas.json row) - the miss of PRs #748 and #756
test('pickRun over the repo\'s own tests: an added engine/lib or engine/dash module picks tests/codemapgraph.test.mjs; an edit of one does not', () => {
  const REPO = path.join(import.meta.dirname, '..'), read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return null; /* a module the pick names that is not on disk: read as one with no imports */ } };
  const tests = fs.readdirSync(path.join(REPO, 'tests')).filter(f => f.endsWith('.test.mjs')).map(f => `tests/${f}`);
  for (const f of ['engine/lib/zz-new.mjs', 'engine/dash/zz-new.mjs']) for (const mode of ['light', 'changed']) assert.ok(pickRun({ mode, changed: [f], listed: [f], tests, read }).run.includes('tests/codemapgraph.test.mjs'), `${mode} ${f}`);
  assert.ok(!pickRun({ mode: 'light', changed: ['engine/lib/savings.mjs'], tests, read }).run.includes('tests/codemapgraph.test.mjs'), 'an edit');
});

test('listedIn / pickInRepo: against a base, the committed add, the delete, the untracked file and both sides of a rename; no base, what HEAD does not hold or the tree lost', () => {
  const t = mkTmp('meta-tp-listed-'), g = (...a) => { const r = spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const w = (f, x) => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), x); };
  w('engine/lib/a.mjs', ''); w('engine/lib/b.mjs', ''); w('engine/lib/c.mjs', ''); w('tests/rows.test.mjs', "// lists: engine/lib/*.mjs\nimport test from 'node:test';\n");
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'lane'); w('engine/lib/a.mjs', 'x'); w('engine/lib/new.mjs', ''); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'add');
  assert.deepEqual(listedIn(t, ['engine/lib/a.mjs', 'engine/lib/new.mjs'], 'main'), ['engine/lib/new.mjs'], 'the committed add, not the edit');
  assert.deepEqual(pickInRepo(t, null, 'light', ['engine/lib/a.mjs', 'engine/lib/new.mjs'], 'main').run, ['tests/rows.test.mjs']);
  assert.deepEqual(listedIn(t, ['engine/lib/a.mjs', 'engine/lib/new.mjs']), [], 'no base: a committed add is in HEAD, so not seen');
  g('mv', 'engine/lib/b.mjs', 'engine/lib/b2.mjs'); fs.rmSync(path.join(t, 'engine/lib/c.mjs')); w('engine/lib/u.mjs', '');
  assert.deepEqual(listedIn(t, [], 'main').sort(), ['engine/lib/b.mjs', 'engine/lib/b2.mjs', 'engine/lib/c.mjs', 'engine/lib/new.mjs', 'engine/lib/u.mjs']);
  assert.deepEqual(listedIn(t, ['engine/lib/a.mjs', 'engine/lib/b2.mjs', 'engine/lib/c.mjs', 'engine/lib/u.mjs']).sort(), ['engine/lib/b2.mjs', 'engine/lib/c.mjs', 'engine/lib/u.mjs'], 'staged, removed, untracked');
  assert.deepEqual(pickInRepo(t, null, 'light', ['engine/lib/a.mjs']).run, [], 'an edit only');
  assert.deepEqual(listedIn(mkTmp('meta-tp-nogit-'), ['x/gone.mjs'], 'main'), ['x/gone.mjs'], 'no git: the removed paths');
});
