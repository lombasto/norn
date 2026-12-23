// A merge-queue gate proves only the tree it ran on. Change a verdict while the gate has the scratch checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { mergeqRun, loadBatch } from '../engine/lib/mergeq.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
function fixture(owned = false) {
  const root = mkTmp('mq-proof-'), repo = path.join(root, 'repo'), stateDir = path.join(root, 'state', 'p');
  const lanes = ['a', 'b'], tips = ['0', ...lanes].map(x => x.repeat(40)), merges = ['1', '2'].map(x => x.repeat(40));
  // Two clean branches one commit ahead. The synthetic scratch has one distinct merge commit per member.
  const refs = ['main', 'feat/a', 'feat/b'].map((b, i) => `${tips[i]}\trefs/heads/${b}\t1\t${i ? 1 : 0} 0\t${b}`).join('\n');
  let head;
  const git = (dir, args) => {
    const [cmd, opt] = args;
    if (cmd === 'for-each-ref') return opt.includes('ahead-behind') ? refs : `refs/heads/main\t${tips[0]}`;
    if (cmd === 'merge-tree') return { code: 0, out: '1\0tree\0\0'.repeat(2) };
    if (cmd === 'merge' && opt === '--no-ff') { head = merges[tips.indexOf(args.at(-1)) - 1]; return { code: 0 }; }
    if (cmd === 'checkout') head = args.at(-1);
    if (cmd === 'rev-parse' && opt === 'HEAD') return head;
    if (cmd === 'rev-parse' && opt === '--verify') return ['main^{commit}', 'refs/heads/main^{commit}'].includes(args.at(-1)) ? tips[0] : null;
    if (cmd === 'merge-base') return opt === tips[0] ? tips[0] : null;
    if (cmd === 'rev-list') return '1';
    if (cmd === 'diff' && opt === '--no-renames') return args.includes('--name-status') ? 'A\0new\0' : 'new\0';
    if (cmd === 'show') return null;
    return '';
  };
  let producer = null;
  if (owned) {
    producer = record(stateDir, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'b', stage: 'S1', brief: 'x', worktree: repo } }, { views: false }).id;
    record(stateDir, { kind: 'run', ev: 'end', id: producer, by: 'launcher', data: { outcome: 'done', exit: 0 } }, { views: false });
  }
  lanes.forEach((lane, i) => record(stateDir, { kind: 'deliverable', ev: 'create', by: 'controller',
    data: { repo, branch: `feat/${lane}`, lane, tip: tips[i + 1], delivers: lane, done_utc: new Date().toISOString(), ...(i && producer ? { run: producer } : {}) } }, { views: false }));
  const project = { name: 'p', root: repo, state: stateDir, deliverables: { receipts: [] }, merge: { gate: { cmd: 'check', fast: true } }, policy: { slop: { enabled: false } } };
  const refuse = i => record(stateDir, { kind: 'deliverable', id: `DLV-${i}`, ev: 'refuse', by: 'controller', data: { tip: tips[i], why: 'hold' } }, { views: false });
  const run = check => mergeqRun({ stateDir, project, git, gateRunner: async (gate, { log }) => {
    const prefix = lanes.slice(0, merges.indexOf(head) + 1).join('');
    fs.writeFileSync(log, prefix);
    return { ok: check(prefix), log };
  } });
  return { run, refuse, project, producer, stateDir };
}

test('a pinned B keeps its producing run and records one red, or none for hand delivery', async () => {
  for (const owned of [true, false]) {
    const { run, producer, stateDir } = fixture(owned);
    await run(prefix => prefix === 'a');
    const batch = loadBatch(stateDir, 1), reds = readEvents(recordsFile(stateDir, 'run')).filter(e => e.ev === 'red');
    assert.equal(batch.culprit.id, 'DLV-2');
    assert.equal(batch.members[1].run, producer);
    assert.equal(batch.culprit.run, producer);
    assert.deepEqual(reds.map(e => [e.id, e.data.dlv, e.data.gate, e.data.sha]), owned ? [[producer, 'DLV-2', 'check', batch.culprit.sha]] : []);
  }
});

test('a green A+B cannot send red A to MERGE after B is refused', async () => {
  const { run, refuse } = fixture();
  const { batch } = await run(prefix => { if (prefix === 'ab') refuse(2); return prefix === 'ab'; });
  assert.equal(batch.status, 'red');
  assert.ok(!batch.brief && !batch.dispatch);
  assert.deepEqual(batch.runs.map(r => [r.prefix, r.ok]), [[2, true], [1, false]]);
});

test('a shortened green prefix names its own log, and a bisected green prefix runs only once', async () => {
  for (const bisect of [false, true]) {
    const { run, refuse } = fixture();
    const { batch } = await run(prefix => { if (!bisect && prefix === 'ab') refuse(2); return !bisect || prefix === 'a'; });
    assert.equal(batch.status, 'green');
    const passed = batch.runs.filter(r => r.prefix === 1 && r.ok);
    assert.equal(passed.length, 1);
    assert.equal(passed[0].commit, batch.merge_tip);
    assert.ok(fs.readFileSync(batch.brief, 'utf8').includes(passed[0].log.replaceAll('\\', '/')));
  }
});

test('the hold check runs again after gating the reduced tip, never gating an empty prefix', async () => {
  const { run, refuse } = fixture();
  const { batch } = await run(prefix => { refuse(prefix.length); return true; });
  assert.equal(batch.status, 'held');
  assert.deepEqual(batch.runs.map(r => r.prefix), [2, 1]);
  assert.ok(!batch.brief);
});

test('an explicit suite skip has no passing run or gate claim', async () => {
  const { run, project } = fixture();
  project.policy.merge = { suite: 'skip' };
  const { batch } = await run(() => assert.fail('gate ran'));
  assert.deepEqual(batch.runs, []);
  assert.equal(batch.result, 'skipped');
  assert.ok(batch.gate_skipped);
  assert.match(fs.readFileSync(batch.brief, 'utf8'), /No gate ran/);
});
