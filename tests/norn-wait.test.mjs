// orphan-loops S1: `norn wait` (engine/lib/wake.mjs), the controller's one wake call. A mkTmp state per test, fake events written to the
// state files the tick keeps (runs / records / mail logs, branches.json, deliverables-pr.json); real fs.watch with short stat / check
// intervals, so each test ends in well under a second. Never a real git, gh or norn child.
// reads: engine/lib/wake.mjs, engine/lib/mail.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, readEvents, recordsFile, fold } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { wake, WAKE_KINDS } from '../engine/lib/wake.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const tmp = () => mkTmp('meta-wait-');
const rec = (s, e) => record(s, e);
const startRun = (s, lane = 'demo') => rec(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane } }).id;
const ask = (s, title = 'which?') => rec(s, { kind: 'question', ev: 'create', by: 'checkin', data: { title, lane: 'demo', options: [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }] } }).id;
const mailCtl = (s, run, subject = 'S') => record(s, { kind: 'mail', ev: 'create', by: 'worker', data: { from: run, to: 'role:controller', subject, body: 'hello' } }, { run });
const mails = s => fold(readEvents(recordsFile(s, 'mail'))).items;
const writeJson = (f, j) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(j)); fs.renameSync(t, f); };
const branches = (s, { main = 'a'.repeat(40), prs = [] } = {}) => writeJson(path.join(s, 'branches.json'), { at: new Date().toISOString(), main_sha: main, prs });
const pr = (n, state = 'open', sha = 'c'.repeat(40)) => ({ number: n, state, head: `norn/a/x${n}`, sha, url: `https://github.com/o/r/pull/${n}` });
// a waiter with fast clocks: parent alive, its own lease pid, stat fallback 40 ms, the minute check 60 ms
const fast = o => ({ pid: 1001, ppid: 7, alive: () => true, statMs: 40, checkMs: 60, timeoutMin: 0.05, capMin: 60, ...o });
const later = (ms, fn) => new Promise(res => setTimeout(() => res(fn()), ms));
const meta = (args, env = {}) => spawnSync(process.execPath, [META, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });

test('each kind wakes it, from the state file alone; an event of a kind not asked for does not', async () => {
  const s = tmp(), r = startRun(s), q = ask(s);
  branches(s, { prs: [pr(4)] });
  writeJson(path.join(s, 'deliverables-pr.json'), {});
  const cases = [
    ['runs', () => rec(s, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } }), /^run RUN-1 exited \(done\)/],
    ['questions', () => ask(s, 'new one'), /^question Q-2 opened: new one$/],
    ['owner', () => rec(s, { kind: 'question', ev: 'say', id: q, by: 'dashboard', data: { text: 'look at this', via: 'dashboard' } }), /^owner wrote in Q-1: look at this$/],
    ['prs', () => branches(s, { prs: [pr(4, 'merged'), pr(5)] }), /^pr #4 open -> merged \(norn\/a\/x4\)\npr #5 open \(norn\/a\/x5\)$/],
    ['main', () => branches(s, { main: 'b'.repeat(40), prs: [pr(4, 'merged'), pr(5)] }), /^main moved aaaaaaa -> bbbbbbb$/],
    ['mail', () => mailCtl(s, r, 'wake up'), /^MAIL-1 from RUN-1: wake up\nhello\n\(ack it: norn mail ack MAIL-1/],
  ];
  assert.deepEqual(cases.map(c => c[0]).sort(), [...WAKE_KINDS].sort(), 'every kind is covered');
  for (const [kind, fire, want] of cases) {
    const w = wake(s, fast({ kinds: [kind], timeoutMin: 0.1 }));
    await later(30, fire);
    const got = await w;
    assert.equal(got.why, 'events', kind);
    assert.match(got.lines.join('\n'), want, kind);
  }
  assert.equal(mails(s)['MAIL-1'].state, 'delivered', 'the mail is taken as norn mail check takes it');
  const w = wake(s, fast({ kinds: ['questions'], timeoutMin: 0.004 }));
  await later(20, () => rec(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'other' } }));
  assert.equal((await w).why, 'timeout', 'a run event does not wake a questions-only waiter');
});

// 22 December: 36 merges reached a waiting controller 16 min late at the median - the beat had latched them within 2 min, but the wait read the scan's list
test('a merge is told as the beat knows it: from GitHub\'s answer and the beat\'s main, not from the older branch scan; the scan that catches up says nothing new', async () => {
  const s = tmp(), url = 'https://github.com/o/r/pull/4', cache = state => writeJson(path.join(s, 'deliverables-pr.json'), { [url]: { state } }), beat = sha => writeJson(path.join(s, 'beat.json'), { sha });
  branches(s, { prs: [pr(4)] }); cache('OPEN'); beat('a'.repeat(40));
  const o = fast({ kinds: ['prs', 'main'], timeoutMin: 0.1 }), w = wake(s, o);
  await later(30, () => { cache('MERGED'); beat('b'.repeat(40)); });
  let lines = (await w).lines;
  if (lines.length < 2) lines = [...lines, ...(await wake(s, o)).lines];   // the two files are two writes: a waiter may return between them
  assert.deepEqual(lines, ['pr #4 open -> merged (norn/a/x4)', 'main moved aaaaaaa -> bbbbbbb']);
  branches(s, { main: 'b'.repeat(40), prs: [pr(4, 'merged')] });
  assert.equal((await wake(s, fast({ kinds: ['prs', 'main'], timeoutMin: 0 }))).why, 'timeout', 'told once');
});

test('queued mail and events since the last return are told at once: the next waiter starts at the cursor, nothing is lost between calls', async () => {
  const s = tmp(), r = startRun(s);
  let got = await wake(s, fast({ kinds: ['runs'], timeoutMin: 0 }));
  assert.equal(got.why, 'timeout', 'the first waiter starts at the end of the logs (no replay of history)');
  rec(s, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } });   // while nobody waits
  got = await wake(s, fast({ kinds: ['runs'] }));
  assert.equal(got.why, 'events'); assert.deepEqual(got.lines, ['run RUN-1 exited (done) lane demo']);
  assert.equal((await wake(s, fast({ kinds: ['runs'], timeoutMin: 0 }))).why, 'timeout', 'told once');
  mailCtl(s, r, 'queued');
  got = await wake(s, fast({ kinds: ['mail'], timeoutMin: 0 }));
  assert.equal(got.why, 'events'); assert.match(got.lines[0], /^MAIL-1 from RUN-1: queued/);
});

// 21 December: 32 of a controller's 61 lines were "run RUN-n exited (done)", and it asked four other commands what had moved
test('a run\'s line names its lane and stage at every event; a hand-off says as which run it goes on, or that it is not resumed', async () => {
  const s = tmp(), run = (ev, data, id, by = 'launcher') => rec(s, { kind: 'run', ev, by, id, data }).id, spec = { kind: 'fake', lane: 'gen', stage: 'S2' };
  const a = run('start', spec), told = async () => (await wake(s, fast({ kinds: ['runs'], timeoutMin: 0 }))).lines;
  await told();   // the cursor
  run('end', { exit: 0, outcome: 'handoff' }, a); const q = run('queue', { ...spec, resume_of: a }); run('resume', { next: q }, a);
  assert.deepEqual(await told(), [`run ${a} exited (handoff) lane gen S2, goes on as ${q}`, `run ${q} queued lane gen S2, resumes ${a}`]);
  const b = run('start', { ...spec, resume_of: a }); run('fill', { next: b }, q);
  assert.deepEqual(await told(), [`run ${b} running lane gen S2, resumes ${a}`, `run ${q} filled lane gen S2, resumes ${a}, goes on as ${b}`].map((l, i) => (i ? `run ${q} filled lane gen S2, goes on as ${b}` : l)));
  run('end', { exit: 0, outcome: 'handoff' }, b); run('resume', { refused: 'cap 4 reached' }, b);
  assert.deepEqual(await told(), [`run ${b} exited (handoff) lane gen S2`, `run ${b} is not resumed lane gen S2: cap 4 reached`]);
  const c = run('start', { kind: 'fake', lane: 'gen' }); run('kill', { why: 'x' }, c, 'controller');
  assert.deepEqual(await told(), [`run ${c} running lane gen`, `run ${c} killed lane gen`]);
});

test('the timeout: nothing asked for happens -> why timeout after timeoutMin; the cap ends it first whatever timeoutMin says', async () => {
  const s = tmp();
  let t0 = Date.now(), got = await wake(s, fast({ timeoutMin: 0.003 }));
  assert.deepEqual([got.why, got.min, got.capped], ['timeout', 0.003, false]);
  assert.ok(Date.now() - t0 >= 150, 'it waited');
  t0 = Date.now(); got = await wake(s, fast({ timeoutMin: 30, capMin: 0.003 }));
  assert.deepEqual([got.why, got.min, got.capped], ['timeout', 0.003, true]);
  assert.ok(Date.now() - t0 < 5000);
});

test('a second waiter replaces the first: the older one returns "replaced" with the new pid; the new one goes on and wakes', async () => {
  const s = tmp(), r = startRun(s);
  const a = wake(s, fast({ pid: 101, timeoutMin: 1 }));
  await later(30, () => {});
  const b = wake(s, fast({ pid: 202, timeoutMin: 1, kinds: ['runs'] }));
  const ga = await a;
  assert.deepEqual([ga.why, ga.by], ['replaced', 202]);
  rec(s, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const gb = await b;
  assert.equal(gb.why, 'events');
  assert.equal(fs.readdirSync(path.join(s, 'wake')).filter(f => f.endsWith('.lease.json')).length, 0, 'the last waiter took its lease down');
});

test('a waiter whose parent is gone exits, before any event', async () => {
  const s = tmp(), asked = [];
  let alive = true;
  const w = wake(s, fast({ timeoutMin: 1, ppid: 4242, alive: pid => { asked.push(pid); return alive; } }));
  await later(30, () => { alive = false; });
  const got = await w;
  assert.deepEqual([got.why, got.by], ['parent', 4242]);
  assert.ok(asked.every(p => p === 4242));
});

test('no child process is spawned while it waits (every kind asked, events fired)', async () => {
  const cp = createRequire(import.meta.url)('node:child_process'), names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'], saved = {}, calls = [];
  for (const n of names) { saved[n] = cp[n]; cp[n] = (...a) => { calls.push([n, a[0]]); throw new Error(`no child: ${n}`); }; }
  syncBuiltinESMExports();
  try {
    const s = tmp(), r = startRun(s);
    branches(s, { prs: [pr(1)] });
    const w = wake(s, fast({ timeoutMin: 0.1 }));
    await later(150, () => branches(s, { main: 'f'.repeat(40), prs: [pr(1)] }));   // past two minute checks first
    assert.equal((await w).why, 'events');
    const w2 = wake(s, fast({ timeoutMin: 0.1 }));
    await later(30, () => mailCtl(s, r));
    assert.equal((await w2).why, 'events');
  } finally { for (const n of names) cp[n] = saved[n]; syncBuiltinESMExports(); }
  assert.deepEqual(calls, []);
});

test('norn wait (CLI): mail printed and delivered, exit 0; the timeout line, exit 2; a run, a check-in and an unknown kind are refused', () => {
  const s = tmp(), r = startRun(s);
  mailCtl(s, r, 'wake up');
  const w = meta(['wait', '--state', s, '--for', 'mail', '--timeout-min', '5']);
  assert.equal(w.status, 0, w.stderr);
  assert.match(w.stdout, /^MAIL-1 from RUN-1: wake up\nhello\n\(ack it: norn mail ack MAIL-1/);
  assert.equal(mails(s)['MAIL-1'].state, 'delivered');
  const none = meta(['wait', '--state', s, '--timeout-min', '0']);
  assert.equal(none.status, 2, none.stderr); assert.equal(none.stdout.trim(), 'nothing happened in 0 min');
  const run = meta(['wait', '--state', s, '--timeout-min', '0'], { META_RUN_ID: r });
  assert.equal(run.status, 2); assert.match(run.stderr, /a run gets its mail from the hook/);
  const ci = meta(['wait', '--state', s, '--timeout-min', '0'], { META_ROLE: 'checkin' });
  assert.equal(ci.status, 2); assert.match(ci.stderr, /a check-in must not block/);
  const bad = meta(['wait', '--state', s, '--for', 'runs,weather', '--timeout-min', '0']), lines = bad.stderr.trim().split('\n');
  assert.equal(bad.status, 2); assert.match(lines[0], /^usage: norn wait/); assert.match(lines.at(-1), /^error: --for: unknown kind weather \(runs, prs, main, questions, owner, mail\)/);
  assert.equal(meta(['mail', 'wait', '--state', s]).status, 2, 'norn mail wait is gone: norn wait --for mail');
});
