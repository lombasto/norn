// claim-orphan (RM-b-87 S6, home b 2 Dec): the tick's claims pass (tick.mjs claimsPass) reads the own file, releases, then writes it back.
// A run's dispatch (runs.mjs claimDoor) that claims the same lane in between writes a NEW nonce to the own file; the write-back must keep
// it (only the entry under the nonce the pass released leaves), or this home forgets a live claim: never renewed, never released.
// Second: a reused lane between two runs (its newest run came after the runs its landed proof cites) keeps its claim.
// A temp bare remote; the dispatch is slipped in by the remote's post-receive hook, which runs while the pass's release push is open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { claimsPass } from '../engine/lib/tick.mjs';
import { claimWork, readSync, writeSync } from '../engine/lib/claims.mjs';
import { record } from '../engine/lib/records.mjs';
import { fedOf } from '../engine/lib/claimsref.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const S = 1000, T0 = Date.UTC(2026, 11, 2), POL = { lease_s: 3600, renew_s: 600, fence_s: 3000, stale_grace_s: 300 };
const at = ms => () => new Date(ms);
function rig() {
  const t = mkTmp('meta-claimorphan-'), remote = path.join(t, 'remote.git'), state = path.join(t, 'a', 'state', 'demo');
  spawnSync('git', ['init', '-q', '--bare', remote], { windowsHide: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a' }));
  const ledger = { dir: path.join(t, 'a', 'ledger.git'), remote, branch: 'machine/host-a' };
  const show = key => { const r = spawnSync('git', ['show', `refs/heads/claims:${key}`], { env: { ...process.env, GIT_DIR: remote }, encoding: 'utf8', windowsHide: true }); return r.status ? null : JSON.parse(r.stdout); };
  return { t, remote, state, ledger, f: fedOf(ledger), show };
}
const rec = (state, ev, ms) => record(state, ev, { views: false, now: at(ms) });
const me = lane => ({ project: 'demo', home: 'a', lane, branch: `norn/a/${lane}`, items: [], scope: ['**'], touched: [] });
function held(g, lane = 'x') {
  rec(g.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: lane } }, T0);
  const c = claimWork(g.f, me(lane), { now: T0 });
  writeSync(g.state, 'own', { [c.key]: { project: 'demo', home: 'a', lane, nonce: c.claim.nonce, n: c.n, confirmed_ms: T0 } });
  return { key: c.key, nonce: c.claim.nonce };
}
const ran = (g, lane, ms, outcome = 'done') => {
  const id = rec(g.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane } }, ms).id;
  rec(g.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome } }, ms + 60 * S);
  return id;
};
const merged = (g, lane, run) => fs.writeFileSync(path.join(g.state, 'lane-paths.json'), JSON.stringify({ paths: { [lane]: { state: 'merged', branch: `norn/a/${lane}`, run } } }));
const pass = (g, now) => claimsPass(g.state, { ledger: g.ledger, policy: { sync: POL }, now });
// the remote's post-receive hook, once: a dispatch's own-file write (claimDoor's updateSync) for key under nonce, mid-pass
function dispatchMidPass(g, key, nonce) {
  const own = path.join(g.state, 'sync', 'claims-own.json').replace(/\\/g, '/'), once = path.join(g.t, 'dispatched').replace(/\\/g, '/'), js = path.join(g.t, 'dispatch.mjs');
  fs.writeFileSync(js, `import fs from 'node:fs';
if (!fs.existsSync(${JSON.stringify(once)})) { fs.writeFileSync(${JSON.stringify(once)}, '');
  const m = JSON.parse(fs.readFileSync(${JSON.stringify(own)}, 'utf8'));
  m[${JSON.stringify(key)}] = { project: 'demo', home: 'a', lane: 'x', nonce: ${JSON.stringify(nonce)}, n: 1, confirmed_ms: ${T0} };
  fs.writeFileSync(${JSON.stringify(own)}, JSON.stringify(m)); }
`);
  const hooks = path.join(g.remote, 'hooks');
  fs.writeFileSync(path.join(hooks, 'post-receive'), `#!/bin/sh\n"${process.execPath.replace(/\\/g, '/')}" "${js.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
  spawnSync('git', ['config', 'core.hooksPath', hooks.replace(/\\/g, '/')], { env: { ...process.env, GIT_DIR: g.remote }, windowsHide: true });
  return once;
}

test('a dispatch that claims the lane while the pass releases it: its own entry (a new nonce) survives the write-back', () => {
  const g = rig(), { key, nonce } = held(g), run = ran(g, 'x', T0);
  merged(g, 'x', run);
  const once = dispatchMidPass(g, key, 'dispatch-nonce');
  assert.deepEqual(pass(g, T0 + 180 * S).released, [key]);
  assert.ok(fs.existsSync(once), 'the hook ran during the release push');
  assert.notEqual(nonce, 'dispatch-nonce');
  assert.equal(readSync(g.state, 'own')[key]?.nonce, 'dispatch-nonce', 'the dispatch\'s claim is remembered, so the next pass renews or releases it');
});

test('the entry the pass released, under the nonce it released, still leaves the own file', () => {
  const g = rig(), { key } = held(g), run = ran(g, 'x', T0);
  merged(g, 'x', run);
  assert.deepEqual(pass(g, T0 + 180 * S).released, [key]);
  assert.deepEqual(readSync(g.state, 'own'), {});
  assert.equal(g.show(key), null);
});

test('a reused lane between two runs: its newest run came after the landed one, so the claim stays; a ruling on that run releases it', () => {
  const g = rig(), { key } = held(g), old = ran(g, 'x', T0);
  merged(g, 'x', old);
  const next = ran(g, 'x', T0 + 120 * S, 'stopped');
  assert.deepEqual(pass(g, T0 + 300 * S).released, [], 'new work after the landed run: kept');
  assert.ok(g.show(key), 'the claim stays on the ledger');
  rec(g.state, { kind: 'run', ev: 'landed', id: next, by: 'checkin', data: { why: 'DEC-9: landed as PR #7' } }, T0 + 400 * S);
  assert.deepEqual(pass(g, T0 + 500 * S).released, [key]);
});
