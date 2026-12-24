// work-order W4 (PLAN-work-order 5.2 item 3): the beat - a light pass every minute beside the tick. It asks origin for main's sha
// (one git ls-remote); only when main moved since the last beat does it fetch main, latch the merged PRs (fresh: past the PR cache)
// and fill once, so a run waiting on `dlv:..:merged` starts within a minute of the merge, not at the next tick. Paused (everything):
// nothing. It never takes the tick lock, so a long tick does not hold it. `norn sched` installs it beside the tick; `norn doctor`
// checks it. Temp dirs only; a bare repo stands in for GitHub's origin, a fake gh for GitHub, the fake executor for claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startRun } from '../engine/lib/runs.mjs';
import { fillAll, fillQueue } from '../engine/lib/fill.mjs';
import { record, loadState, fold, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { beat } from '../engine/lib/beat.mjs';
import { s5Cmd, S5_USAGE } from '../engine/bin/cmd/ops.mjs';
import { SETTINGS } from '../engine/lib/policy.mjs';
import { ADAPTERS, adapterFor, beatName, schedName, schedJobs, schedApply, beatSchedLines } from '../engine/lib/sched/index.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, msg) => { fs.writeFileSync(path.join(repo, file), msg + '\n'); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
const fwd = p => p.replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 60000) {   // the settle of a started fake run: 20 s was short on a loaded machine (7 s for five git commands)
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
const URL7 = 'https://github.com/o/r/pull/7';

// origin (bare) + the project's clone + a second clone that merges to main; a DONE deliverable with an open PR; a queued run after it
function sandbox() {
  const t = mkTmp('meta-beat-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  const origin = path.join(t, 'origin.git'), root = path.join(t, 'root'), other = path.join(t, 'other');
  g(t, 'init', '-q', '--bare', '-b', 'main', origin);
  g(t, 'clone', '-q', origin, root); g(root, 'config', 'commit.gpgsign', 'false'); g(root, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  commit(root, 'README.md', 'init'); g(root, 'push', '-q', 'origin', 'main');
  g(root, 'checkout', '-q', '-b', 'feat/x'); const tip = commit(root, 'x.md', 'feat(x): x'); g(root, 'checkout', '-q', 'main');
  g(t, 'clone', '-q', origin, other); g(other, 'config', 'commit.gpgsign', 'false');
  const merge = () => { g(other, 'pull', '-q', 'origin', 'main'); commit(other, `m${Date.now()}.md`, 'merge of PR 7'); g(other, 'push', '-q', 'origin', 'main'); };
  const done = new Date(Date.now() - 10 * 60e3).toISOString();
  const dlv = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(root), branch: 'feat/x', delivers: 'x', done_utc: done, tip, lane: 'x' } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id: dlv, by: 'launcher', data: { url: URL7, number: 7, repo: 'o/r', head: 'feat/x', base: 'main' } }, { views: false });
  const brief = path.join(t, 'b.md'); fs.writeFileSync(brief, 'mode: done\n');
  const wt = path.join(t, 'wt'); fs.mkdirSync(wt);
  const q = startRun({ state, locksDir: locks, executor: 'fake', lane: 'next', worktree: wt, notes: path.join(t, 'NOTES.md'), hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 4 }, tick: null, brief, after: parseAfter(`dlv:${dlv}:merged`), inputs: [] }).run;
  // the spies: the beat's own git (ls-remote / fetch), GitHub, the fill
  const s = { t, state, root, dlv, q, merge, says: 'OPEN', calls: [], gh: 0, fills: 0 };
  const real = makeGit();
  s.git = (repo, args) => { s.calls.push(args[0]); return real(repo, args, { allowFail: true }); };
  s.ghFn = () => { s.gh++; return { code: 0, out: JSON.stringify({ state: s.says, headRefOid: tip, mergedAt: s.says === 'MERGED' ? new Date().toISOString() : null, mergeCommit: null }), err: '' }; };
  s.fill = st => { s.fills++; return fillAll(st); };
  s.project = { name: 'demo', root, state };
  s.beat = () => beat([s.project], { git: s.git, gh: s.ghFn, fill: s.fill });
  s.item = id => loadState(state).items[id];
  s.merged = () => fold(readEvents(recordsFile(state, 'deliverable'))).items[dlv].history.some(h => h.ev === 'merged');
  s.reset = () => { s.calls = []; s.gh = 0; s.fills = 0; };
  return s;
}

test('main unchanged: one ls-remote, no fetch, no gh call, no fill; main moved: one fetch, the open PR asked past its cache, latched, one fill, the run after it starts', async () => {
  const s = sandbox();
  assert.deepEqual(fillQueue(s.state), [], 'not merged: the run waits');
  const first = s.beat();   // the first beat has no sha to compare: it reads main as moved (one pass) and keeps the sha
  assert.equal(first.rows[0].act, 'moved'); assert.equal(s.merged(), false, 'GitHub says OPEN: nothing latched');
  s.reset();
  const r = s.beat();
  assert.deepEqual(r.rows.map(x => x.act), ['unchanged']);
  assert.deepEqual(s.calls, ['ls-remote'], 'main unchanged: no fetch');
  assert.equal(s.gh, 0, 'no gh call'); assert.equal(s.fills, 0, 'no fill');
  assert.equal(s.item(s.q).state, 'queued');
  // the PR merges on GitHub: main moves; the PR cache still holds OPEN from a minute ago (inside its 10 min)
  s.merge(); s.says = 'MERGED'; s.reset();
  const before = g(s.root, 'rev-parse', 'refs/remotes/origin/main');
  const m = s.beat();
  assert.equal(m.rows[0].act, 'moved');
  assert.deepEqual(s.calls, ['ls-remote', 'fetch'], 'one fetch');
  assert.notEqual(g(s.root, 'rev-parse', 'refs/remotes/origin/main'), before, 'origin/main fetched');
  assert.equal(s.gh, 1, 'the open PR asked although its cache entry is fresh');
  assert.ok(s.merged(), 'the merge latched'); assert.deepEqual(m.rows[0].latched, [s.dlv]);
  // the merge's own notice: 652 of the 761 "landed" notices of both projects came before the merge, when the PR opened, and none at it (1 to 22 December)
  assert.deepEqual(m.rows[0].notices, [{ title: 'PR #7 merged: lane x', body: `${s.dlv} is on main: ${URL7}` }]);
  assert.deepEqual(first.rows[0].notices, [], 'an open PR: no notice of a merge');
  assert.equal(s.fills, 1, 'one fill');
  const next = s.item(s.q).fill?.next;
  assert.ok(next, 'the run waiting on dlv:..:merged started');
  assert.match(fs.readFileSync(path.join(s.state, 'tick.log'), 'utf8'), new RegExp(`beat demo: main [0-9a-f]{9}\\.\\.[0-9a-f]{9}: latched ${s.dlv}; queue: ${s.q} -> STARTED ${next}`));
  await waitFor(() => settled(s.item(next)));
});

// the tick starts its scan before it merges, so branches.json learned of every merge a tick late (15 min at the median, 22 December)
test('main moved: the branch scan starts too, once; main where it was: no scan', () => {
  const s = sandbox(), scans = [], spawnFn = (cmd, args) => { scans.push(args.join(' ')); return { unref() {}, on() {} }; };
  s.project.file = path.join(s.t, 'project.json');
  const run = () => beat([s.project], { git: s.git, gh: s.ghFn, fill: s.fill, spawnFn });
  assert.equal(run().rows[0].act, 'moved'); assert.equal(scans.length, 1); assert.match(scans[0], /branches --refresh --project /);
  assert.equal(run().rows[0].act, 'unchanged'); assert.equal(scans.length, 1);
});

// it asked origin for `main` whatever project.json said: a project with another main or remote never saw a merge before its next tick
test('main and the remote are the ones project.json names', () => {
  const state = path.join(mkTmp('meta-beatmain-'), 'state', 'demo'), asked = [];
  fs.mkdirSync(state, { recursive: true });
  const git = (repo, args) => { asked.push(args.join(' ')); return args[0] === 'ls-remote' ? `${'a'.repeat(40)}\trefs/heads/trunk\n` : ''; };
  const r = beat([{ name: 'demo', root: 'C:/r', state, deliverables: { main: 'trunk', remote: 'up' } }], { git, gh: () => ({ code: 1, out: '', err: '' }), fill: () => [] });
  assert.equal(r.rows[0].act, 'moved', r.rows[0].why);
  assert.deepEqual(asked, ['ls-remote up refs/heads/trunk', 'fetch --quiet up +refs/heads/trunk:refs/remotes/up/trunk']);
});

test('paused (everything): nothing - no ls-remote, no gh call, no fill', () => {
  const s = sandbox();
  s.beat(); s.merge(); s.says = 'MERGED'; s.reset();
  fs.writeFileSync(path.join(s.state, 'PAUSED'), JSON.stringify({ mode: 'all', by: 'owner', why: 'test' }));
  const r = s.beat();
  assert.deepEqual(r.rows.map(x => x.act), ['paused']);
  assert.deepEqual(s.calls, []); assert.equal(s.gh, 0); assert.equal(s.fills, 0);
  assert.equal(s.item(s.q).state, 'queued'); assert.equal(s.merged(), false);
});

test('a beat while a tick holds its lock still latches and fills; the lock is untouched', async () => {
  const s = sandbox();
  s.beat(); s.merge(); s.says = 'MERGED'; s.reset();
  const lockF = path.join(s.state, 'tick.lock'), lockText = JSON.stringify({ pid: process.pid, host: os.hostname(), ts: new Date().toISOString(), start: 0, reason: 'schedule' });
  fs.writeFileSync(lockF, lockText);
  const r = s.beat();
  assert.equal(r.rows[0].act, 'moved'); assert.equal(s.fills, 1);
  const next = s.item(s.q).fill?.next;
  assert.ok(next, 'started under a held tick lock');
  assert.equal(fs.readFileSync(lockF, 'utf8'), lockText);
  await waitFor(() => settled(s.item(next)));
  fs.unlinkSync(lockF);
});

test('norn sched: the beat is a second task beside the tick, its cadence from the one value beat_min (0 = no beat task); doctor checks it', () => {
  const meta = '/srv/norn', base = { node: '/n/node', meta, home: '/h' };
  const jobs = schedJobs({ scheduler: { name: 'norn-tick-1', interval_min: 15 } }, base, { beat_min: 1 });
  assert.deepEqual(jobs.map(j => [j.job, j.name, j.interval_min]), [['tick', 'norn-tick-1', 15], ['beat', beatName(meta), 1]]);
  assert.match(beatName(meta), /^norn-beat-[0-9a-f]{8}$/); assert.equal(beatName(meta).slice(-8), schedName(meta).slice(-8), 'the install hash of the tick');
  assert.deepEqual(schedJobs({ scheduler: { name: 'norn-tick-1', interval_min: 15 } }, base, {}).map(j => j.interval_min), [15, 1], 'unset: every minute (MACHINE_DEFAULTS)');
  assert.deepEqual(schedJobs({ scheduler: { name: 'norn-tick-1', interval_min: 15 } }, base, { beat_min: 0 }).map(j => [j.job, j.interval_min]), [['tick', 15], ['beat', 0]], 'beat_min 0: the beat job at 0 min');
  // install at 0 min removes the beat's task (a task once installed), else says off; the tick is never touched by it
  const tasks = new Set([jobs[1].name]), fio = { run: (cmd, args) => { const n = args[args.indexOf('/TN') + 1]; if (args[0] === '/Delete') tasks.delete(n); return { status: args[0] === '/Query' && !tasks.has(n) ? 1 : 0, stdout: '' }; }, rm: () => {}, write: () => {} };
  const off = { ...jobs[1], interval_min: 0, user: 'H\\o' };
  assert.deepEqual(schedApply('install', adapterFor('windows-task'), off, 'windows-task', fio), [`scheduler windows-task '${off.name}' removed (every 0 min: off)`]);
  assert.deepEqual(schedApply('install', adapterFor('windows-task'), off, 'windows-task', fio), [`scheduler windows-task '${off.name}': off (every 0 min)`]);
  for (const kind of Object.keys(ADAPTERS)) {
    const o = { ...jobs[1], ...(kind === 'windows-task' ? { user: 'H\\o' } : {}) }, p = adapterFor(kind).plan(o), text = p.files.map(f => f.content).join('\n');
    assert.match(text, /norn\.mjs['"]* beat\b|<string>beat<\/string>|"beat"/, `${kind}: runs norn beat`);
    assert.doesNotMatch(text, /tick --reason schedule|<string>tick<\/string>|"tick"/, `${kind}: not the tick`);
    assert.ok(p.files.every(f => f.path.includes(o.name)) || kind === 'cron', `${kind}: its own files`);
  }
  assert.match(adapterFor('cron').plan(jobs[1]).files[0].content, /^\*\/1 \* \* \* \* /);
  assert.match(adapterFor('windows-task').plan({ ...jobs[1], user: 'H\\o' }).files.find(f => f.path.endsWith('.task.xml')).content, /<Interval>PT1M<\/Interval>/);
  // doctor: the tick installed and the beat not = a warning with the fix; both = ok; beat_min 0 = a note; no tick task = nothing to say
  const io = tasks => ({ run: (cmd, args) => ({ status: tasks.includes(args[args.indexOf('/TN') + 1]) ? 0 : 1, stdout: '' }) });
  const machine = { scheduler: { kind: 'windows-task', name: 'norn-tick-1', interval_min: 15 }, node: '/n/node', home: '/h' };
  assert.deepEqual(beatSchedLines({ machine, meta, budget: {}, io: io(['norn-tick-1']) }), [`warn scheduler: the beat task '${beatName(meta)}' is not installed: a merge waits for the next tick - run: norn sched install`]);
  assert.deepEqual(beatSchedLines({ machine, meta, budget: {}, io: io(['norn-tick-1', beatName(meta)]) }), [`ok scheduler: beat '${beatName(meta)}' every 1 min`]);
  assert.deepEqual(beatSchedLines({ machine, meta, budget: { beat_min: 0 }, io: io(['norn-tick-1']) }), ['note scheduler: no beat (beat_min 0): a merge waits for the next tick']);
  assert.deepEqual(beatSchedLines({ machine, meta, budget: {}, io: io([]) }), []);
});

// an install of its own (temp root) whose OS scheduler is a fake: every command that names `refuses` fails. sched(...args) -> the lines norn sched prints
function schedInstall({ kind = 'windows-task', ledger, refuses = null } = {}) {
  const root = mkTmp('meta-beat-sched-'), mf = path.join(root, 'local', 'machine.json'), beatTask = beatName(fwd(root)), lines = [];
  fs.mkdirSync(path.dirname(mf));
  fs.writeFileSync(mf, JSON.stringify({ schema: 1, home: fwd(root), node: '/n/node', claude: { exe: '/n/claude', config_dir: '/h/c', projects_dir: '/h/c/p' }, codex: null, git: { exe: '/n/git' },
    scheduler: { kind, name: 'norn-tick-1', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' }, projects: [{ name: 'x', config: '${norn}/local/x.json' }], ...(ledger ? { ledger } : {}) }));
  fs.writeFileSync(path.join(root, 'local', 'budget.json'), JSON.stringify({ max_claude_workers: 1, max_codex: 1, weekly_stop_pct: 50, usage_rate_cap_pct_per_h: 1 }));
  const bad = refuses === 'beat' ? beatTask : refuses === 'tick' ? 'norn-tick-1' : null;
  const io = { run: (cmd, args, input = '') => ({ status: bad && [...args, input].join(' ').includes(bad) ? 1 : 0, stdout: '', stderr: 'refused' }), write: () => {}, rm: () => {}, exists: () => false, read: () => null };
  return { beatTask, lines, interval: () => JSON.parse(fs.readFileSync(mf, 'utf8')).scheduler.interval_min,
    sched: (...args) => { lines.length = 0; s5Cmd(['sched', ...args], { META_ROOT: root }, s => lines.push(s), s => lines.push(s), { io }); return lines; } };
}

// Settings, the check-in times and the next plain install read the tick's interval from machine.json: it is the one the installed tick runs at
test('norn sched install --every: the beat\'s step fails after the tick\'s: machine.json holds the interval of the tick that is installed; a tick that fails leaves the old one', () => {
  for (const kind of Object.keys(ADAPTERS)) for (const [refuses, min] of [['beat', 30], ['tick', 15]]) {
    const s = schedInstall({ kind, refuses });
    assert.throws(() => s.sched('install', '--every', '30'), /refused/, kind);
    assert.deepEqual(s.lines, refuses === 'beat' ? [`scheduler ${kind} 'norn-tick-1' installed (every 30 min)`] : [], kind);
    assert.equal(s.interval(), min, `${kind}: the ${refuses}'s step failed`);
  }
});

// a home with no open dashboard polls the ledger with its tick alone: the other homes told a healthy one as silent once its tick came every 30 min
test('a tick over 20 min on a machine with a synced project: norn sched install says the limit every home needs, and so do the setting and --every', () => {
  const installed = (s, min) => [`scheduler windows-task 'norn-tick-1' installed (every ${min} min)`, `scheduler windows-task '${s.beatTask}' installed (every 1 min)`];
  const note = (min, lim) => `note: a tick every ${min} min: set policy.sync.heartbeat_min (Settings: Tell me: a home silent after) to ${lim} or more on every home of a synced project, or a healthy home with no open dashboard is told as silent between two of its ticks`;
  const s = schedInstall({ ledger: { remote: 'https://example.com/ledger.git', home_id: 'b' } });
  assert.deepEqual(s.sched('install', '--every', '30'), [...installed(s, 30), note(30, 40)]);
  assert.deepEqual(s.sched('install'), [...installed(s, 30), note(30, 40)], 'a plain install keeps the interval, and the limit it needs');
  assert.deepEqual(s.sched('install', '--every', '120'), [...installed(s, 120), note(120, 130)]);
  assert.deepEqual(s.sched('install', '--every', '20'), installed(s, 20), 'the default limit, 30 min, is enough');
  assert.ok(!s.sched('remove').some(l => /heartbeat/.test(l)));
  const solo = schedInstall(); assert.deepEqual(solo.sched('install', '--every', '30'), installed(solo, 30), 'no synced project: no home to tell');
  const row = SETTINGS.find(x => x.key === 'policy.sync.heartbeat_min');
  assert.match(row.help, /polls with its tick, every 15 min unless norn sched install --every set another interval there/);
  assert.match(row.help, /keep this at least 10 min above the longest tick interval of any home, on every home/);
  assert.match(row.cost, /Under a home's tick interval \+ 10 min \(25 with a tick every 15 min\) that home reads as silent between two of its ticks/);
  assert.match(S5_USAGE.sched, /over 20 on a machine with a synced project: every home needs policy\.sync\.heartbeat_min at least 10 min above it/);
});
