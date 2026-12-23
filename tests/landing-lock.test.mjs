// A merge slot is not permission to remove another landing's worktree.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { landPass } from '../engine/lib/landing.mjs';
import { acquireLock, lockPath, normWt, refreshLock, releaseLock, releaseLockAsync } from '../engine/lib/wtlock.mjs';
import { mergeWtPath, slotKey } from '../engine/lib/mergewt.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
function fixture() {
  const repo = mkTmp('landing-lock-'), locksDir = path.join(repo, 'locks'), stateDir = path.join(repo, 'state');
  const row = { lane: 'a', branch: 'feat/a', tip: 'a'.repeat(40), gate: 'stage', id: 'DLV-1' };
  const wt = mergeWtPath(stateDir, row.lane, row.tip), removals = [];
  const git = (_, all) => {
    const args = all[0] === '-c' ? all.slice(2) : all;
    if (args[0] === 'rev-parse') return args.at(-1).endsWith('/feat/a') ? row.tip : 'b'.repeat(40);
    if (args[0] === 'for-each-ref') return `refs/remotes/origin/main\t${'b'.repeat(40)}`;
    if (args[0] === 'merge') return { code: 0 };
    if (args[0] === 'worktree' && args[1] === 'remove') removals.push(args.at(-1));
    if (args[0] === 'worktree' && args[1] === 'add') fs.mkdirSync(wt);
  };
  const pass = gateRunner => landPass({ stateDir, project: { root: repo }, locksDir, rows: [row], cfg: { repo, remote: 'origin', main: 'main' }, git, gateRunner });
  return { wt, locksDir, removals, pass, slot: lockPath(locksDir, slotKey(repo, 0)) };
}

// judged by its text alone a lock a full disk left empty or half written was held "by (being written) pid ?" for good: its worktree, or a merge slot, was lost
test('a lock that does not parse is refused while it may still be being written, falls to the next taker after the stale limit, and is written again by its own run', () => {
  const { wt, locksDir } = fixture(), file = lockPath(locksDir, wt), aged = s => fs.utimesSync(file, new Date(Date.now() - s * 1000), new Date(Date.now() - s * 1000));
  fs.mkdirSync(locksDir, { recursive: true });
  for (const text of ['', '{"run":"RUN-1","pi', '{"run":"RUN-1"}']) {
    fs.writeFileSync(file, text);
    assert.throws(() => acquireLock(locksDir, wt, { run: 'RUN-2' }), /is held by /, 'fresh');
    aged(300);
    const h = acquireLock(locksDir, wt, { run: 'RUN-2' });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).run, 'RUN-2', JSON.stringify(text)); h.release();
  }
  fs.writeFileSync(file, '{"ru');
  assert.equal(refreshLock(file, 'RUN-1'), false, 'it may be another taker\'s, being written now');
  aged(20);
  assert.equal(refreshLock(file, 'RUN-1', { pid: 7 }), true, 'nobody writes a lock for 20 s: it is its run\'s own');
  assert.deepEqual((({ run, pid }) => [run, pid])(JSON.parse(fs.readFileSync(file, 'utf8'))), ['RUN-1', 7]);
  assert.throws(() => acquireLock(locksDir, wt, { run: 'RUN-2' }), /is held by RUN-1/, 'a live run keeps its worktree');
  fs.unlinkSync(file);
  assert.equal(refreshLock(file, 'RUN-1'), false); assert.equal(fs.existsSync(file), false, 'a lock that is gone is not made again');
});

test('both releases respect a lock handed to another run on the same normalized tree', async () => {
  const { wt, locksDir } = fixture();
  assert.equal(normWt(wt + path.sep), normWt(wt));
  for (const release of [releaseLock, releaseLockAsync]) {
    const h = acquireLock(locksDir, wt, { run: 'first' });
    assert.equal(h.refresh({ run: 'second' }), true);
    await release(h.file, 'first');
    assert.equal(JSON.parse(fs.readFileSync(h.file)).run, 'second');
    await release(h.file, 'second');
    assert.equal(fs.existsSync(h.file), false);
  }
});

test('busy landing releases only its slot, leaving the owner and its files alone', async () => {
  const { wt, locksDir, removals, pass, slot } = fixture();
  const owner = acquireLock(locksDir, wt, { run: 'owner' });
  fs.mkdirSync(wt, { recursive: true });
  const file = path.join(wt, 'pending');
  fs.writeFileSync(file, 'mine');
  try {
    assert.equal((await pass()).skips['feat/a'].kind, 'busy');
    assert.equal(fs.existsSync(slot), false);
    assert.deepEqual(removals, []);
    assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
    assert.equal(JSON.parse(fs.readFileSync(owner.file)).run, 'owner');
  } finally { owner.release(); }
});

test('a thrown gate still cleans the owned tree and releases both locks', async () => {
  const { wt, locksDir, removals, pass, slot } = fixture();
  await assert.rejects(pass(() => { throw new Error('gate failed'); }), /gate failed/);
  assert.deepEqual(removals, [wt, wt]);
  for (const file of [wt, slot, lockPath(locksDir, wt)]) assert.equal(fs.existsSync(file), false);
});
