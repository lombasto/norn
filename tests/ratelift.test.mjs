// rate-override S1 (RM-a-106, DEC-b-200): the owner's timed lift of the usage rate hold - the lift file beside PAUSED (ratelift.mjs), the
// verdict STATUS prints with it (status.mjs usageSection: the measured rate stays, RATE_OK and the reading's rateOK are 1 while it holds)
// and the verb `norn rate` / `norn rate lift [--min N] --why W` / `norn rate lift --end` (cmd/ops.mjs: a decision, then every project's
// STATUS and one fill, no tick between). The rows 2 to 4 of PLAN S1 are in tests/status.test.mjs.
// reads: engine/bin/cmd/ops.mjs, engine/lib/ratelift.mjs, engine/lib/status.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildStatus } from '../engine/lib/status.mjs';
import { setLift, liftFile, dropEnded } from '../engine/lib/ratelift.mjs';
import { queueRun } from '../engine/lib/runs.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const H = 3600000, sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
const isoMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z', hhmm = ms => isoMin(ms).slice(11);
// $2 per 1 %, cap 0.43 %/h; `usd` of Opus 5.5 cache reads ($0.2 / M) 30 min ago over the trailing 2 h: $10 = 2.5 %/h, over the cap
const budgetOf = (now, extra = {}) => ({ reset: '2026-11-04T08:00 local', calib_time_utc: new Date(now - 3 * H).toISOString().slice(0, 16) + 'Z', calib_pct: 10,
  usd_per_pct: 2, usage_rate_cap_pct_per_h: 0.43, max_claude_workers: 2, ...extra });
function fixture({ usd = 10, projects = ['a'], now = Date.now(), budget = {} } = {}) {
  const t = mkTmp('meta-ratelift-'), f = path.join(t, 'projects', 'C--w', 'w.jsonl'), at = now - 30 * 60000;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), requestId: 'r0', message: { id: 'm0', model: 'claude-opus-5-5', usage: { cache_read_input_tokens: usd * 5e6 } } }) + '\n');
  fs.utimesSync(f, new Date(at), new Date(at));
  const states = projects.map(p => path.join(t, 'state', p)); for (const s of states) fs.mkdirSync(s, { recursive: true });
  const B = budgetOf(now, budget), bf = path.join(t, 'local', 'budget.json');
  fs.mkdirSync(path.dirname(bf), { recursive: true }); fs.writeFileSync(bf, JSON.stringify(B));
  return { t, states, state: states[0], projectsDir: path.join(t, 'projects'), B, bf, now };
}
const status = (fx, state = fx.state, now = fx.now) => buildStatus({ state, project: path.basename(state), budget: fx.B, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) });
// the CLI away from this run's own role and run (a worker's env carries META_RUN_ID) and from the live machine
function cli(fx, args, extra = {}) {
  const env = { ...process.env, META_ROOT: fx.t, CLAUDE_CONFIG_DIR: fx.t, META_HB_MS: '150', META_NO_TICK: '1', META_FILL_SAMPLE: '{"free_gb":64,"cpu_pct":0}', ...extra };
  for (const k of ['META_RUN_ID', 'META_ROLE', 'META_STATE', 'META_PROJECT', 'META_RUN_STATE']) if (!(k in extra)) delete env[k];
  const x = spawnSync(process.execPath, [META, 'rate', ...args, '--state', fx.state, '--machine', path.join(fx.t, 'no-machine.json')], { env, encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { code: x.status, out: x.stdout, err: x.stderr };
}
const decisions = state => Object.values(loadState(state).items).filter(i => i.kind === 'decision' && i.data.lane === 'rate-lift');

test('(1) over the cap with a lift in force: RATE_OK=1, the rate line says lifted, one lift line names who, until, the rate then and the why', () => {
  const fx = fixture(), l = setLift(fx.state, { by: 'owner', why: 'owner: go on past the cap', rate: 2.5, cap: 0.43, now: new Date(fx.now - 10 * 60000) });
  assert.equal(l.until, new Date(fx.now + 110 * 60000).toISOString(), 'no --min: 120 min from the lift');
  const s = status(fx);
  assert.equal(s.rateOk, 1); assert.match(s.text, /^RATE_OK=1\r?$/m); assert.equal(s.reading.rateOK, true, 'the reading the guard and the fill read');
  assert.match(s.text, new RegExp(`^- trailing 2 h since .* = 2\\.50 %/h vs cap 0\\.43 -> over cap, lifted until ${hhmm(fx.now + 110 * 60000)} by owner -> Claude dispatch goes on\\r?$`, 'm'));
  const lines = s.text.split(/\r?\n/).filter(x => x.startsWith('- rate hold lifted:'));
  assert.equal(lines.length, 1, s.text);
  assert.match(lines[0], new RegExp(`^- rate hold lifted: by owner since ${isoMin(fx.now - 10 * 60000)} until ${isoMin(fx.now + 110 * 60000)} \\(rate then 2\\.50 %/h vs cap 0\\.43; owner: go on past the cap\\); ends by itself; the weekly stop still holds$`));
});

test('(5) norn rate lift starts a held Claude run with no tick between, in two projects of one state root', async () => {
  const fx = fixture({ projects: ['a', 'b'] });
  const q = (state, n) => queueRun({ state, locksDir: path.join(fx.t, 'state', 'locks'), executor: 'fake', lane: `l${n}`, worktree: (fs.mkdirSync(path.join(fx.t, `wt${n}`)), path.join(fx.t, `wt${n}`)), notes: path.join(fx.t, `N${n}.md`),
    brief: (fs.writeFileSync(path.join(fx.t, `b${n}.md`), 'mode: done\n'), path.join(fx.t, `b${n}.md`)), budget: fx.B, budget_file: fx.bf, hbMs: 150, staleMs: 3000, policy: { auto_resume_max: 0 }, tick: null }).run;
  const ra = q(fx.states[0], 1), rb = q(fx.states[1], 2);
  const before = cli(fx, []);
  assert.equal(before.code, 0, before.err); assert.match(before.out, /2\.50 %\/h vs cap 0\.43 -> OVER CAP/); assert.match(before.out, /lift: none/);
  assert.deepEqual([...fillQueue(fx.states[0]), ...fillQueue(fx.states[1])], [], 'held: the rate is over the cap');
  const r = cli(fx, ['lift', '--why', 'owner: run the queue']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^LIFTED: the rate hold until \S+ by owner/m);
  for (const [s, id] of [[fx.states[0], ra], [fx.states[1], rb]]) {
    const text = fs.readFileSync(path.join(s, 'STATUS.md'), 'utf8');
    assert.match(text, /^RATE_OK=1\r?$/m, `${path.basename(s)}'s STATUS rewritten at once`);
    assert.ok(text.includes(`(norn usage --state "${s}" `), 'no project is registered here: norn usage refuses the folder\'s name as one');
    const next = (await waitFor(() => loadState(s).items[id].fill)).next;
    await waitFor(() => settled(loadState(s).items[next]));
  }
});

test('(6) --as checkin and a call inside a run are refused (exit 3); --min 5, --min 600 and no --why are refused; a controller with --why quoting the owner is allowed', () => {
  const fx = fixture();
  const refused = [[['lift', '--why', 'w', '--as', 'checkin'], {}, 3, /a checkin does not lift the rate hold/],
    [['lift', '--why', 'w'], { META_RUN_ID: 'RUN-9' }, 3, /inside a run \(RUN-9\)/],
    [['lift', '--why', 'w', '--as', 'worker'], {}, 3, /a worker does not lift/],
    [['lift', '--why', 'w', '--min', '5'], {}, 2, /--min must be a whole number of minutes 15-240 \(got 5\)/],
    [['lift', '--why', 'w', '--min', '600'], {}, 2, /--min must be a whole number of minutes 15-240 \(got 600\)/],
    [['lift'], {}, 2, /--why is required/]];
  for (const [a, env, code, re] of refused) {
    const r = cli(fx, a, env);
    assert.equal(r.code, code, `${a.join(' ')}: ${r.out}${r.err}`); assert.match(r.err, re);
    assert.equal(fs.existsSync(liftFile(fx.state)), false, `${a.join(' ')} wrote no lift`);
  }
  assert.deepEqual(decisions(fx.state), []);
  const ok = cli(fx, ['lift', '--as', 'controller', '--min', '30', '--why', 'owner said: "lift it for half an hour"']);
  assert.equal(ok.code, 0, ok.err); assert.match(ok.out, /by controller/);
  assert.equal(JSON.parse(fs.readFileSync(liftFile(fx.state), 'utf8')).by, 'controller');
});

test('(7) the decision record carries by, until, rate, cap, why', () => {
  const fx = fixture(), t0 = Date.now();
  const r = cli(fx, ['lift', '--min', '60', '--why', 'owner: burst over']);
  assert.equal(r.code, 0, r.err);
  const [d] = decisions(fx.state), l = d.data.rate_lift;
  assert.equal(d.by, 'owner'); assert.equal(d.data.why, 'owner: burst over');
  assert.deepEqual([l.by, l.rate, l.cap, l.why], ['owner', 2.5, 0.43, 'owner: burst over']);
  const until = Date.parse(l.until); assert.ok(until >= t0 + 60 * 60000 - 1000 && until <= Date.now() + 60 * 60000, l.until);
  assert.match(d.data.choice, new RegExp(`lifted until ${l.until.slice(11, 16)}Z`));
});

test('(8) norn rate lift --end gives RATE_OK=0 at once', () => {
  const fx = fixture();
  assert.equal(cli(fx, ['lift', '--why', 'owner: go']).code, 0);
  assert.match(fs.readFileSync(path.join(fx.state, 'STATUS.md'), 'utf8'), /^RATE_OK=1\r?$/m);
  const r = cli(fx, ['lift', '--end']);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /^ENDED: the rate hold lift of owner/m);
  assert.equal(fs.existsSync(liftFile(fx.state)), false);
  assert.match(fs.readFileSync(path.join(fx.state, 'STATUS.md'), 'utf8'), /^RATE_OK=0\r?$/m);
  assert.equal(decisions(fx.state).length, 2, 'the lift and its end');
  assert.match(cli(fx, ['lift', '--end']).out, /no rate hold lift in force/);
});

test('(9) API billing: the verb says there is no rate hold to lift and writes nothing', () => {
  const fx = fixture({ budget: { billing: 'api' } });
  const r = cli(fx, ['lift', '--why', 'owner: go']);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /API billing: there is no rate hold to lift/);
  assert.equal(fs.existsSync(liftFile(fx.state)), false); assert.deepEqual(decisions(fx.state), []);
  assert.equal(fs.existsSync(path.join(fx.state, 'STATUS.md')), false);
});

test('the tick\'s dropEnded: a live lift file is kept, an ended one and a file that is no lift are deleted, none = null', () => {
  const fx = fixture(), f = liftFile(fx.state);
  assert.equal(dropEnded(fx.state, fx.now), null, 'no file: nothing to do');
  setLift(fx.state, { by: 'owner', why: 'owner: go', now: new Date(fx.now - 10 * 60000) });
  assert.equal(dropEnded(fx.state, fx.now), null); assert.equal(fs.existsSync(f), true, 'in force: kept');
  const ended = dropEnded(fx.state, fx.now + 111 * 60000);
  assert.equal(ended.by, 'owner'); assert.equal(fs.existsSync(f), false, 'past until: deleted');
  fs.writeFileSync(f, 'not a lift');
  assert.deepEqual(Object.keys(dropEnded(fx.state, fx.now)), ['file']); assert.equal(fs.existsSync(f), false, 'no until (by hand): deleted');
});
