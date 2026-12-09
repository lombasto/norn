// issue #123: the tick (tick.mjs claimsPass) releases an own work claim whose lane stays open after its work landed, or whose lane has
// had no run for longer than the claim lease - only with no live and no queued run on the lane. Landed is the lane's one answer
// (lanestate.mjs, RM-a-87 S3b): its state idle or finished on a landing of its newest run - here its commits on main by a scan read
// after its end, or a `norn runs landed` ruling.
// The release keeps the allow files that name the claim (RM-b-87 S1): the same pass deletes an allow of this home's lane once that lane is
// done or archived with no live run, in one commit with a released row. The digest's claims rows name the reason. Two synthetic homes a and b of project
// demo share one temp bare remote; clocks are injected, no test sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { claimsPass } from '../engine/lib/tick.mjs';
import { claimWork, allowPair, allowKey, readSync, writeSync } from '../engine/lib/claims.mjs';
import { record } from '../engine/lib/records.mjs';
import { tryDigest } from '../engine/lib/digest.mjs';
import { fedOf } from '../engine/lib/claimsref.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const S = 1000, H = 3600e3, T0 = Date.UTC(2026, 10, 21), POL = { lease_s: 3600, renew_s: 600, fence_s: 3000, stale_grace_s: 300 };
const at = ms => () => new Date(ms);
function rig() {
  const t = mkTmp('meta-claimrelease-'), remote = path.join(t, 'remote.git');
  spawnSync('git', ['init', '-q', '--bare', remote], { windowsHide: true });
  const show = key => { const r = spawnSync('git', ['show', `refs/heads/claims:${key}`], { env: { ...process.env, GIT_DIR: remote }, encoding: 'utf8', windowsHide: true }); return r.status ? null : JSON.parse(r.stdout); };
  const home = id => {
    const state = path.join(t, id, 'state', 'demo');
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'home.json'), JSON.stringify({ id, bare_home: 'a' }));
    const ledger = { dir: path.join(t, id, 'ledger.git'), remote, branch: `machine/host-${id}` };
    return { state, ledger, f: fedOf(ledger) };
  };
  const tip = () => spawnSync('git', ['rev-parse', '-q', '--verify', 'refs/heads/claims'], { env: { ...process.env, GIT_DIR: remote }, encoding: 'utf8', windowsHide: true }).stdout.trim();
  return { show, tip, a: home('a'), b: home('b') };
}
const rec = (state, ev, ms) => record(state, ev, { views: false, now: at(ms) });
const me = (lane, o = {}) => ({ project: 'demo', home: 'a', lane, branch: `norn/a/${lane}`, items: [], scope: ['**'], touched: [], ...o });
// home a: lane x open, one claim (scope **) confirmed now, one run started at T0 and (unless live) ended an hour later
function held(g, lane = 'x', { live = false } = {}) {
  rec(g.a.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: lane } }, T0);
  const c = claimWork(g.a.f, me(lane), { now: T0 });
  writeSync(g.a.state, 'own', { [c.key]: { project: 'demo', home: 'a', lane, nonce: c.claim.nonce, n: c.n, confirmed_ms: T0 } });
  const run = rec(g.a.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane } }, T0).id;
  if (!live) rec(g.a.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done' } }, T0 + 60 * S);
  return { key: c.key, run };
}
// branches.json as the scan writes it (branches.mjs scanRuns), read at ms: the run's commits are on main
const merged = (g, run, ms) => fs.writeFileSync(path.join(g.a.state, 'branches.json'), JSON.stringify({ at: new Date(ms).toISOString(), runs: { [run]: { own: 1, on_main: 'yes', how: 'on main', took: null, reachable: true } }, refs: [], worktrees: [] }));
const pass = (g, now) => claimsPass(g.a.state, { ledger: g.a.ledger, policy: { sync: POL }, now });
const theirs = (g, lane = 'y') => claimWork(g.b.f, { ...me(lane), home: 'b', branch: `norn/b/${lane}` });   // b's claim on the same files
const row = (g, key) => tryDigest(g.a.state, {}).sections.claims?.find(r => r.id === key && r.kind === 'released');

test('issue #123: an open lane whose work merged on main, no run live or queued: the pass releases its claim and the allow stays', () => {
  const g = rig(), { key, run } = held(g);
  const allow = allowKey('demo', 'a/x', 'b/y');
  assert.equal(allowPair(g.b.f, { project: 'demo', a: 'a/x', b: 'b/y', why: 'by hand' }).ok, true);
  assert.equal(theirs(g).won, true, 'the allow lets b\'s claim beside a\'s');
  assert.deepEqual(pass(g, T0 + 120 * S).released, [], 'not landed, not idle past the lease: kept');
  merged(g, run, T0 + 30 * S);
  assert.deepEqual(pass(g, T0 + 150 * S).released, [], 'a scan from before the run\'s end says nothing of it: kept');
  merged(g, run, T0 + 160 * S);
  assert.deepEqual(pass(g, T0 + 180 * S).released, [key]);
  assert.equal(g.show(key), null, 'the claim file is gone');
  assert.ok(g.show(allow), 'the allow file stays: the lane is open');
  assert.deepEqual(readSync(g.a.state, 'own'), {});
  assert.equal(row(g, key).why, `a/x: released - ${run} landed on main`);
  assert.equal(row(g, allow), undefined);
  assert.equal(claimWork(g.a.f, me('x'), { now: T0 + 200 * S }).won, true, 'the lane\'s next run is not held by b\'s claim');
});

test('RM-b-87: the lane archived: the next pass deletes the allow that names it and writes the event row', () => {
  const g = rig(), { key } = held(g), allow = allowKey('demo', 'a/x', 'b/y');
  assert.equal(allowPair(g.b.f, { project: 'demo', a: 'a/x', b: 'b/y' }).ok, true);
  assert.equal(theirs(g).won, true);
  assert.deepEqual(pass(g, T0 + 120 * S).released, []);
  assert.ok(g.show(allow), 'an open lane keeps its allow');
  // the run's branch is not checked against git here (no scan): the archive guard holds it, so the owner archives over it
  rec(g.a.state, { kind: 'lane', ev: 'archive', id: 'L:a/x', by: 'owner', data: { override: 'synthetic: the work is dropped' } }, T0 + 130 * S);
  const r = pass(g, T0 + 140 * S);
  assert.deepEqual([r.released, r.allows], [[key], [allow]]);
  assert.equal(g.show(allow), null, 'the allow is gone');
  assert.ok(g.show('work/demo/b/y.json'), 'b\'s claim stays');
  assert.equal(row(g, allow).why, 'allow ended: lane a/x is archived');
  const tip = g.tip();
  assert.deepEqual(pass(g, T0 + 150 * S).allows, [], 'swept once');
  assert.equal(g.tip(), tip);
});

test('RM-b-87: an allow that names only lanes of the other homes is never touched, even when a lane of this home has the same name', () => {
  const g = rig();
  rec(g.a.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'y' } }, T0);
  rec(g.a.state, { kind: 'lane', ev: 'archive', id: 'L:a/y', by: 'tick', data: {} }, T0);
  const allow = allowPair(g.b.f, { project: 'demo', a: 'b/y', b: 'c/y' }).key;
  assert.deepEqual(pass(g, T0 + 60 * S).allows, []);
  assert.ok(g.show(allow));
});

test('RM-b-87: a pass with nothing to sweep makes no commit', () => {
  const g = rig();
  for (const l of ['x', 'z']) rec(g.a.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: l } }, T0);
  rec(g.a.state, { kind: 'lane', ev: 'archive', id: 'L:a/z', by: 'tick', data: {} }, T0);
  const allow = allowPair(g.b.f, { project: 'demo', a: 'a/x', b: 'b/y' }).key, tip = g.tip();
  assert.deepEqual(pass(g, T0 + 60 * S).allows, [], 'lane x is open, archived z has no allow');
  assert.equal(g.tip(), tip, 'no commit');
  assert.ok(g.show(allow));
});

test('a `norn runs landed` ruling releases the claim the same way', () => {
  const g = rig(), { key, run } = held(g);
  rec(g.a.state, { kind: 'run', ev: 'landed', id: run, by: 'checkin', data: { why: 'DEC-9: landed as PR #6' } }, T0 + 90 * S);
  assert.deepEqual(pass(g, T0 + 120 * S).released, [key]);
  assert.equal(row(g, key).why, `a/x: released - ${run} landed on main (ruled: DEC-9: landed as PR #6)`);
});

test('a lane with no run for longer than the lease: released as idle past lease; at the lease it is kept', () => {
  const g = rig(), { key } = held(g), ended = T0 + 60 * S;
  assert.deepEqual(pass(g, ended + POL.lease_s * S).released, [], 'at the lease: kept (renewed)');
  assert.deepEqual(pass(g, ended + POL.lease_s * S + S).released, [key]);
  assert.equal(g.show(key), null);
  assert.match(row(g, key).why, /^a\/x: released - idle past lease \(no run for 60 min\)/);
});

test('a live or a queued run on the lane keeps its claim, landed or idle', () => {
  const g = rig(), { key, run } = held(g, 'x', { live: true });
  merged(g, run, T0 + 2 * H);
  assert.deepEqual(pass(g, T0 + 3 * H).released, [], 'a live run');
  rec(g.a.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done' } }, T0 + 3 * H);
  rec(g.a.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x' } }, T0 + 3 * H);
  assert.deepEqual(pass(g, T0 + 6 * H).released, [], 'a queued run');
  assert.ok(g.show(key), 'the claim stays on the ledger');
  assert.equal(row(g, key), undefined);
});
