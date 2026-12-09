// META-CATCH S2: picture proof for look items. A roadmap item with proof form `look` (norn road edit --proof look --views ..) needs a
// Look: line in a round >= 2 brief and every MERGE / INSTALL brief (norn run refuses, exit 6), a DONE end naming an image newer than
// the run's start, and a look verdict newer than the deliverable's head before the merge queue takes it. Synthetic records only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, loadState } from '../engine/lib/records.mjs';
import { loadRoadmap, foldRoadmap } from '../engine/lib/roadmap.mjs';
import { lookLine, lookItemsFor, lookBriefRefusal, doneProof, lookHold, rowLookItems, lookPolicy, rowLookHold, lookInputs, dlvLookRow } from '../engine/lib/look.mjs';
import { makeResult, writeResult, readResult, resultDir } from '../engine/lib/result.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { mergeQueue } from '../engine/lib/mergeq.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const NORN = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const norn = (args, env = {}) => {
  const r = spawnSync(process.execPath, [NORN, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1', ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const T0 = Date.parse('2026-11-08T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
const ev = (seq, e, id, data, ts = iso(T0), by = 'controller') => ({ seq, kind: 'item', ev: e, id, by, ts, data });
// a theme + one look item (lane gen) + one plain item (lane other)
const lookRoad = (extra = []) => foldRoadmap([
  ev(1, 'create', 'RM-1', { title: 'Theme', kind: 'theme' }), ev(2, 'create', 'RM-2', { title: 'Water look', kind: 'item', parent: 'RM-1', links: ['lane:gen'] }),
  ev(3, 'create', 'RM-3', { title: 'Plain', kind: 'item', parent: 'RM-1', links: ['lane:other'] }), ev(4, 'edit', 'RM-2', { proof: 'look', views: ['front', 'top'] }), ...extra]);
const image = (dir, name, mtimeMs) => { const f = path.join(dir, name); fs.writeFileSync(f, 'png'); fs.utimesSync(f, mtimeMs / 1000, mtimeMs / 1000); return f; };
const doneRun = (look, startMs = T0) => ({ id: 'RUN-5', kind: 'run', state: 'exited', created: iso(startMs - 1000), data: { lane: 'gen' },
  history: [{ ev: 'start', ts: iso(startMs) }, { ev: 'end', ts: iso(startMs + 3600e3), data: { outcome: 'done', ...(look ? { look } : {}) } }], end: { outcome: 'done', ...(look ? { look } : {}) } });

test('fold: --proof look + views live on the item; proof none clears both; the latest verdict wins', () => {
  const R = lookRoad([ev(5, 'verdict', 'RM-2', { verdict: 'fail', image: '/x/a.png' }, iso(T0 + 1)), ev(6, 'verdict', 'RM-2', { verdict: 'pass', image: '/x/b.png' }, iso(T0 + 2), 'owner')]);
  assert.deepEqual([R.items['RM-2'].proof, R.items['RM-2'].views], ['look', ['front', 'top']]);
  assert.deepEqual(R.items['RM-2'].verdict, { verdict: 'pass', image: '/x/b.png', by: 'owner', ts: iso(T0 + 2) });
  assert.deepEqual([R.items['RM-3'].proof, R.items['RM-3'].views, R.items['RM-3'].verdict], [null, [], null]);
  const C = lookRoad([ev(5, 'edit', 'RM-2', { proof: null })]);
  assert.deepEqual([C.items['RM-2'].proof, C.items['RM-2'].views], [null, []]);
});

test('the brief gate: a look item needs a Look: line in round >= 2 and every MERGE / INSTALL brief; the message names the line', () => {
  const R = lookRoad(), pol = lookPolicy({});
  assert.deepEqual(pol, { stages: ['MERGE', 'INSTALL'], min_round: 2 }, 'defaults in code');
  assert.equal(lookLine('# b\nLook: shots/before-after.png\n'), 'shots/before-after.png');
  assert.equal(lookLine('- Look: `a.png`\n'), 'a.png');
  assert.equal(lookLine('Look:\nScope: x\n'), null, 'an empty Look: line is missing');
  assert.deepEqual(lookItemsFor(R, { lane: 'gen' }).map(n => n.id), ['RM-2'], 'by the lane the item links');
  assert.deepEqual(lookItemsFor(R, { item: 'RM-2', lane: 'x' }).map(n => n.id), ['RM-2'], 'by --item');
  assert.deepEqual(lookItemsFor(R, { item: 'RM-3', lane: 'other' }), [], 'a plain item is not gated');
  const items = lookItemsFor(R, { lane: 'gen' }), noLook = 'Scope: a\nTests: b\nDone: c\n';
  const refuse = (o) => lookBriefRefusal({ items, text: noLook, brief: '/b/brief.md', policy: {}, ...o });
  assert.equal(refuse({ stage: 'S2', round: 1 }), null, 'round 1 of a build stage needs no picture');
  assert.equal(refuse({ stage: 'S2' }), null, 'no round = round 1');
  for (const o of [{ stage: 'S2', round: 2 }, { stage: 'S2', round: '3' }, { stage: 'MERGE' }, { stage: 'install-2' }, { stage: 'INSTALL' }]) {
    const m = refuse(o);
    assert.match(m, /brief \/b\/brief\.md lacks the Look: line/, JSON.stringify(o));
    assert.match(m, /RM-2 is a look item \(views front, top\)/);
  }
  assert.equal(lookBriefRefusal({ items, text: noLook + 'Look: s/sheet.png\n', brief: 'b', stage: 'MERGE', policy: {} }), null, 'a Look: line passes');
  assert.equal(lookBriefRefusal({ items: [], text: noLook, brief: 'b', stage: 'MERGE', policy: {} }), null, 'no look item: no gate');
  assert.equal(refuse({ stage: 'MERGE', policy: { look: { stages: ['DEPLOY'] } } }), null, 'the stages are project policy');
  assert.match(refuse({ stage: 'deploy', policy: { look: { stages: ['DEPLOY'] } } }), /lacks the Look: line/);
  assert.match(lookBriefRefusal({ items, text: null, brief: 'gone.md', stage: 'MERGE', policy: {} }), /lacks the Look: line/, 'an unreadable brief has no Look: line');
});

test('done proof: the DONE end names an existing image newer than the run start, else the end is unproven', () => {
  const d = mkTmp('meta-look-proof-');
  const fresh = image(d, 'after.png', T0 + 600e3), old = image(d, 'old.png', T0 - 600e3);
  assert.deepEqual(doneProof([doneRun(fresh)]), { ok: true, run: 'RUN-5', image: fresh.replace(/\\/g, '/') });
  assert.match(doneProof([doneRun(null)]).why, /RUN-5 ended done without a look image \(norn done --look <image>\)/);
  assert.match(doneProof([doneRun(path.join(d, 'nope.png'))]).why, /RUN-5: look image .*nope\.png does not exist/);
  assert.match(doneProof([doneRun(old)]).why, /RUN-5: look image .*old\.png is older than the run's start/);
  assert.match(doneProof([]).why, /no DONE run/);
  const stopped = { ...doneRun(fresh), end: { outcome: 'stopped' } };
  assert.match(doneProof([stopped]).why, /RUN-5 ended stopped, not done/);
});

test('the merge-queue hold: unproven done, missing / stale / failed verdict hold the row; a pass verdict newer than the head lets it in', () => {
  const d = mkTmp('meta-look-hold-'), shot = image(d, 'after.png', T0 + 600e3), sheet = image(d, 'sheet.png', T0 + 700e3);
  const head = T0 + 3600e3;   // the deliverable's head commit time (ms)
  const row = { id: 'DLV-1', lane: 'gen', branch: 'feat/look', runs: ['RUN-5'] };
  const R0 = lookRoad();
  assert.deepEqual(rowLookItems(Object.values(R0.items), row).map(n => n.id), ['RM-2'], 'the item reaches the row by its lane');
  assert.deepEqual(rowLookItems(Object.values(R0.items), { ...row, lane: 'x' }), []);
  assert.deepEqual(rowLookItems(Object.values(lookRoad([ev(5, 'link', 'RM-2', { links: ['dlv:DLV-9'] })]).items), { id: 'DLV-9', lane: 'x' }).map(n => n.id), ['RM-2'], 'or by its DLV link');
  const hold = (R, run) => lookHold(row, { item: R.items['RM-2'], runs: [run], headMs: head });
  assert.match(hold(R0, doneRun(null)), /^RM-2 look: unproven done: RUN-5 ended done without a look image/);
  assert.match(hold(R0, doneRun(shot)), /^RM-2 look: no look verdict \(norn road verdict RM-2 pass\|fail --image <sheet>\)$/);
  const v = (verdict, ms, img = sheet) => lookRoad([ev(5, 'verdict', 'RM-2', { verdict, image: img }, iso(ms))]);
  assert.match(hold(v('pass', head - 1000), doneRun(shot)), /^RM-2 look: the verdict .* is older than the head of DLV-1/);
  assert.match(hold(v('pass', head + 400), doneRun(shot)), /older than the head/, 'the head time is whole seconds: newer = a later second');
  assert.match(hold(v('fail', head + 60e3), doneRun(shot)), /^RM-2 look: the latest verdict is fail/);
  assert.match(hold(v('pass', head + 60e3, path.join(d, 'gone.png')), doneRun(shot)), /verdict image .*gone\.png does not exist/);
  assert.match(lookHold(row, { item: v('pass', head + 60e3).items['RM-2'], runs: [doneRun(shot)], headMs: null }), /head of DLV-1 has no commit time/);
  assert.equal(hold(v('pass', head + 60e3), doneRun(shot)), null, 'the pass path');
});

// look-pr S1: the queue's held entry of a look item's row says kind look and carries the row's tip (mq/why.json, the Lanes row); the
// same hold is what openPrs and the tick's auto-merge step read (tests/leader.test.mjs, tests/automerge.test.mjs)
test('the look hold of a row has kind look and the row\'s tip', () => {
  const d = mkTmp('meta-look-kind-'), shot = image(d, 'after.png', T0 + 600e3), sheet = image(d, 'sheet.png', T0 + 700e3), head = T0 + 3600e3, tip = 'c'.repeat(40);
  const git = (repo, args) => (args[0] === 'show' && args.includes(tip) ? `${head / 1000}\n` : null);
  const row = { id: 'DLV-1', lane: 'gen', branch: 'feat/look', runs: ['RUN-5'], tip };
  const at = (R, r = row) => rowLookHold(r, { looks: Object.values(R.items).filter(n => n.proof === 'look'), runs: { 'RUN-5': doneRun(shot) }, git, repo: '/r' });
  const h = at(lookRoad());
  assert.deepEqual([h.kind, h.tip], ['look', tip]);
  assert.match(h.why, /^RM-2 look: no look verdict/);
  const passed = lookRoad([ev(5, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(head + 60e3))]);
  assert.equal(at(passed), null, 'a pass verdict newer than the head lifts it');
  assert.match(at(passed, { ...row, tip: 'd'.repeat(40) }).why, /the head of DLV-1 has no commit time/, 'a tip git cannot date stays held');
  assert.equal(at(lookRoad(), { ...row, lane: 'other' }), null, 'no look item reaches the row');
  assert.deepEqual(lookInputs(path.join(d, 'no-state')), { looks: [], runs: {} }, 'no roadmap: no look item, no run read');
});

// look-pr S5 (RM-b-99 / PR #825: norn run --queue --item linked run:RUN-b-2801, the fill started it as RUN-b-2806, the DLV named
// RUN-b-2806 and no link matched it: the PR merged with a stale pass verdict, then a fail): a run: link reaches the run it became
test('look-pr S5: an item linking a queued run that was filled holds the DONE run\'s row (stale or failed verdict); a chain reaches its end', () => {
  const d = mkTmp('meta-look-fill-'), shot = image(d, 'after.png', T0 + 600e3), sheet = image(d, 'sheet.png', T0 + 700e3), head = T0 + 3600e3, tip = 'c'.repeat(40);
  const git = (repo, args) => (args[0] === 'show' && args.includes(tip) ? `${head / 1000}\n` : null);
  const q = (id, next, o = {}) => ({ id, kind: 'run', state: 'filled', created: iso(T0 - 9000), data: { lane: 'scroll' }, history: [{ ev: 'queue', ts: iso(T0 - 9000) }], fill: { next }, ...o });
  const runs = { 'RUN-4': q('RUN-4', 'RUN-5'), 'RUN-5': doneRun(shot) };
  const road = (extra = []) => lookRoad([ev(5, 'link', 'RM-2', { links: ['run:RUN-4'] }), ...extra]);
  const row = { id: 'DLV-1', lane: 'scroll', branch: 'feat/scroll', runs: ['RUN-5'], tip };
  const at = (R, rs = runs, r = row) => rowLookHold(r, { looks: Object.values(R.items).filter(n => n.proof === 'look'), runs: rs, git, repo: '/r' });
  assert.deepEqual(rowLookItems(Object.values(road().items), row, runs).map(n => n.id), ['RM-2'], 'the link to RUN-4 reaches RUN-5, the run its fill started');
  assert.match(at(road([ev(6, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(head - 60e3))]))?.why ?? '', /^RM-2 look: the verdict .* is older than the head of DLV-1 .*: look again$/, 'a pass older than the work commit: held');
  assert.match(at(road([ev(6, 'verdict', 'RM-2', { verdict: 'fail', image: sheet }, iso(head + 60e3))]))?.why ?? '', /^RM-2 look: the latest verdict is fail/, 'a fail newer than the head: held');
  assert.equal(at(road([ev(6, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(head + 60e3))])), null, 'a pass newer than the head lets it in');
  // RUN-4 filled into RUN-6, lost and relaunched (resume.next) as RUN-5: the link reaches RUN-5
  const chain = { 'RUN-4': q('RUN-4', 'RUN-6'), 'RUN-6': { id: 'RUN-6', kind: 'run', state: 'lost', created: iso(T0 - 5000), data: { lane: 'scroll' }, history: [{ ev: 'start', ts: iso(T0 - 5000) }], resume: { next: 'RUN-5' } }, 'RUN-5': doneRun(shot) };
  assert.match(at(road(), chain)?.why ?? '', /^RM-2 look: no look verdict/, 'through a lost run\'s relaunch');
  assert.equal(at(road(), { 'RUN-4': q('RUN-4', 'RUN-7'), 'RUN-7': { ...doneRun(shot), id: 'RUN-7' } }), null, 'filled into another run: not this row\'s');
});

// look-pr S6 (PRs #817, #819, #821: the last round named no picture, an earlier round of the same PR had one; the gate read the last
// done event's run only): a row carries its DONE runs since its last merge, and its proof is the newest of them that named a picture
const runAs = (id, look, startMs) => ({ ...doneRun(look, startMs), id });
test('look-pr S6: a row\'s runs: the create\'s and each done\'s run after the last merged event', () => {
  const tip = 'c'.repeat(40), h = (ev, run) => ({ ev, data: run ? { run } : { how: 'pr' } });
  const dlv = history => ({ id: 'DLV-1', data: { branch: 'b', lane: 'gen', run: 'RUN-1', repo: '/r' }, done: { run: 'RUN-3' }, history });
  assert.deepEqual(dlvLookRow(dlv([h('create', 'RUN-1'), h('merged'), h('done', 'RUN-2'), h('done', 'RUN-3')]), tip), { id: 'DLV-1', branch: 'b', lane: 'gen', runs: ['RUN-2', 'RUN-3'], repo: '/r', tip });
  assert.deepEqual(dlvLookRow(dlv([h('create', 'RUN-1'), h('done', 'RUN-2'), h('done', 'RUN-3')]), tip).runs, ['RUN-1', 'RUN-2', 'RUN-3'], 'no merge: all of them');
  assert.deepEqual(dlvLookRow(dlv([h('create', 'RUN-1'), h('done', 'RUN-2'), h('merged')]), tip).runs, [], 'merged after its last done: none');
});

// PR #831 (tests/slop-off.test.mjs): a view row with no deliverable record has no runs of its own; its lane still reaches a look item
test('look-pr S6: the merge queue holds a view row with no deliverable record by its lane, with no runs', () => {
  const S = path.join(mkTmp('meta-look-norec-'), 'state'), tip = 'c'.repeat(40);
  const put = (e, data, id) => record(S, { kind: 'item', ev: e, id, by: 'controller', data }, { views: false });
  put('create', { title: 'Theme', kind: 'theme' }); put('create', { title: 'Water look', kind: 'item', parent: 'RM-1', links: ['lane:gen'] }); put('edit', { proof: 'look', views: ['front'] }, 'RM-2');
  const view = { rows: [{ id: 'DLV-1', state: 'done', record_state: 'open', branch: 'feat/look', lane: 'gen', done_utc: iso(T0), tip }] };
  const q = lane => mergeQueue({ stateDir: S, project: { name: 'p', root: '/r', policy: { slop: { enabled: false } } }, view: { rows: [{ ...view.rows[0], lane }] }, now: T0 + 60e3, git: () => null });
  const { rows, held } = q('gen');
  assert.deepEqual([rows.length, held.map(h => [h.id, h.kind, h.tip])], [0, [['DLV-1', 'look', tip]]]);
  assert.match(held[0].why, /^RM-2 look: unproven done: no DONE run recorded for it/, 'no runs of its own: nothing proves its picture');
  assert.deepEqual([q('other').rows.map(r => r.id), q('other').held], [['DLV-1'], []], 'no look item reaches it: it queues');
});
test('look-pr S6: the proof is the newest DONE run of the row that named a picture; a later round without one changes nothing', () => {
  const d = mkTmp('meta-look-s6-'), fresh = image(d, 'after.png', T0 + 600e3), old = image(d, 'old.png', T0 - 600e3), later = T0 + 7200e3;
  assert.deepEqual(doneProof([runAs('RUN-2', fresh), runAs('RUN-3', null, later)]), { ok: true, run: 'RUN-2', image: fresh.replace(/\\/g, '/') });
  assert.match(doneProof([runAs('RUN-2', null), runAs('RUN-3', null, later)]).why, /^RUN-3 ended done without a look image \(norn done --look <image>\)$/, 'none named one: the last DONE run');
  assert.match(doneProof([runAs('RUN-2', old), runAs('RUN-3', null, later)]).why, /^RUN-2: look image .*old\.png is older than the run's start/);
  const newer = image(d, 'newer.png', later + 600e3);
  assert.equal(doneProof([runAs('RUN-3', newer, later), runAs('RUN-2', fresh)]).run, 'RUN-3', 'by end time, not by place');
  assert.equal(doneProof([runAs('RUN-2', fresh), undefined]).run, 'RUN-2', 'a run with no record named no picture');
  assert.match(doneProof([runAs('RUN-2', null), undefined]).why, /no DONE run recorded/, 'the last one has no record: today\'s words');
});
test('look-pr S6: an item that links an earlier run of the row reaches it; a pass newer than the work commit lets the row in (#819)', () => {
  const d = mkTmp('meta-look-s6r-'), shot = image(d, 'after.png', T0 + 600e3), sheet = image(d, 'sheet.png', T0 + 700e3), tip = 'c'.repeat(40);
  const later = T0 + 7200e3, head = later + 3600e3;   // the last round (RUN-3, no picture) moved the head
  const git = (repo, args) => (args[0] === 'show' && args.includes(tip) ? `${head / 1000}\n` : null);
  const runs = { 'RUN-2': runAs('RUN-2', shot), 'RUN-3': runAs('RUN-3', null, later), 'RUN-4': { id: 'RUN-4', kind: 'run', state: 'filled', created: iso(T0 - 9000), data: { lane: 'x' }, history: [{ ev: 'queue', ts: iso(T0 - 9000) }], fill: { next: 'RUN-2' } } };
  const row = { id: 'DLV-1', lane: 'x', branch: 'feat/x', runs: ['RUN-2', 'RUN-3'], tip };
  const road = (links, extra = []) => lookRoad([ev(5, 'link', 'RM-2', { links }), ...extra]);
  assert.deepEqual(rowLookItems(Object.values(road(['run:RUN-2']).items), row, runs).map(n => n.id), ['RM-2'], 'the link names RUN-2, the row\'s earlier run');
  assert.deepEqual(rowLookItems(Object.values(road(['run:RUN-4']).items), row, runs).map(n => n.id), ['RM-2'], 'a run that became one of them');
  assert.deepEqual(rowLookItems(Object.values(road(['run:RUN-9']).items), row, runs), [], 'another run: not this row');
  const at = R => rowLookHold(row, { looks: Object.values(R.items).filter(n => n.proof === 'look'), runs, git, repo: '/r' });
  assert.match(at(road(['run:RUN-2']))?.why ?? '', /^RM-2 look: no look verdict/, 'proven by RUN-2: only the verdict is asked');
  assert.match(at(road(['run:RUN-2'], [ev(6, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(head - 60e3))]))?.why ?? '', /older than the head of DLV-1/, 'a round that moves the head still needs a new look');
  assert.equal(at(road(['run:RUN-2'], [ev(6, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(head + 60e3))])), null, 'the pass newer than the work commit lets it in');
});

// look-pr S3 (DLV-b-271: the queue's update merged 38 files of main into the lane a minute after the verdict, none of the lane's 12,
// and the hold took the arm back): a row is dated by its work commit - the head, or under merges of main that bring none of the lane's
// own files, the first parent below them. A fake git over a table of commits: show (%ct %P), merge-base (--is-ancestor / the base), diff
const L = 'l'.repeat(40), X = 'x'.repeat(40), M = 'm'.repeat(40), X2 = 'y'.repeat(40), M2 = 'n'.repeat(40), Z = 'z'.repeat(40), MAIN = 'refs/remotes/origin/main';
function tableGit({ C, onMain = [X, X2], base = { [`${L} ${X}`]: 'b0', [`${M} ${X2}`]: X }, files = {} }) {
  const calls = [];
  const git = (repo, args) => {
    calls.push(args); const [c, ...r] = args;
    if (c === 'show') return C[args.at(-1)] ? `${C[args.at(-1)].join(' ')}\n` : null;
    if (c === 'merge-base' && r[0] === '--is-ancestor') return onMain.includes(r[1]) && r[2] === MAIN ? '' : null;
    if (c === 'merge-base') return base[`${r[0]} ${r[1]}`] ? `${base[`${r[0]} ${r[1]}`]}\n` : null;
    if (c === 'diff') { const f = files[`${args.at(-2)} ${args.at(-1)}`]; return f ? `${f.join('\n')}\n` : null; }
    return null;
  };
  return { git, calls };
}
test('look-pr S3: an update merge of main that brings none of the lane\'s files does not age the verdict', () => {
  const d = mkTmp('meta-look-work-'), shot = image(d, 'after.png', T0 + 600e3), sheet = image(d, 'sheet.png', T0 + 700e3), lt = (T0 + 3600e3) / 1000, mt = lt + 120;
  const C = { [L]: [lt, 'p0'], [X]: [lt + 10, 'q0'], [M]: [mt, L, X], [X2]: [mt + 10, X], [M2]: [mt + 120, M, X2], [Z]: [mt, L, X, X2] };
  const own = { [`b0 ${L}`]: ['engine/dash/a.mjs'], [`${X} ${M}`]: ['engine/dash/a.mjs'] }, brought = { [`${L} ${M}`]: ['engine/lib/x.mjs', 'docs/x.md'], [`${M} ${M2}`]: ['README.md'] };
  const row = { id: 'DLV-1', lane: 'gen', branch: 'feat/look', runs: ['RUN-5'], tip: M };
  const verdictAt = s => lookRoad([ev(5, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso(s * 1000))]);
  const at = (o = {}, R = verdictAt(lt + 60), r = row) => {
    const tg = tableGit({ C, files: { ...own, ...brought }, ...o });
    const h = rowLookHold(r, { looks: Object.values(R.items).filter(n => n.proof === 'look'), runs: { 'RUN-5': doneRun(shot) }, git: tg.git, repo: '/r', main: 'main' in o ? o.main : MAIN });
    return { h, calls: tg.calls.length };
  };
  const one = at();
  assert.equal(one.h, null, 'a verdict newer than its first parent and older than the merge lifts the hold');
  assert.equal(one.calls, 6, 'one update merge: show, is-ancestor, merge-base, two diffs, show of the first parent');
  assert.match(at({ files: { ...own, ...brought, [`${L} ${M}`]: ['engine/dash/a.mjs', 'docs/x.md'] } }).h.why, /older than the head of DLV-1/, 'the merge brings one of the lane\'s files: held');
  assert.match(at({ onMain: [X2] }).h.why, /older than the head of DLV-1/, 'the second parent is not on main: held');
  assert.equal(at({}, verdictAt(lt + 60), { ...row, tip: M2 }).h, null, 'two update merges in a row are both passed');
  assert.match(at({}, verdictAt(lt + 60), { ...row, tip: Z }).h.why, /older than the head of DLV-1/, 'three parents: held');
  assert.match(at({ files: own }).h.why, /older than the head of DLV-1/, 'a diff that fails: held');
  assert.match(at({}, verdictAt(lt - 60), { ...row, tip: M2 }).h.why, new RegExp(`^RM-2 look: the verdict \\(.*\\) is older than lllllll \\(${iso(lt * 1000)}\\), the newest commit of DLV-1's own work under 2 merge\\(s\\) of main: look again$`), 'passed merges and a verdict older than the work commit');
  const plain = at({}, verdictAt(lt + 60), { ...row, tip: L });
  assert.deepEqual([plain.h, plain.calls], [null, 1], 'a plain head: one git call');
  assert.match(at({ main: undefined }).h.why, /older than the head of DLV-1 \(/, 'no main given: as today');
});
test('look-pr S3: on a real repo, main merged in with none of the lane\'s files keeps the verdict; with one of them it is held', () => {
  const t = mkTmp('meta-look-real-'), shot = image(t, 'after.png', T0 + 600e3), sheet = image(t, 'sheet.png', T0 + 700e3), now = Math.floor(Date.now() / 1000);
  const run = (args, s) => spawnSync('git', ['-C', t, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', ...(s ? { GIT_COMMITTER_DATE: `${s} +0000`, GIT_AUTHOR_DATE: `${s} +0000` } : {}) } }).stdout.trim();
  const put = (file, s) => { fs.writeFileSync(path.join(t, file), `${file} ${s}\n`); run(['add', file]); run(['commit', '-q', '-m', `edit ${file}`], s); };
  run(['init', '-q', '-b', 'main']); run(['config', 'commit.gpgsign', 'false']); put('base.txt', now - 900);
  run(['checkout', '-q', '-b', 'feat/look']); put('lane.txt', now - 600);
  run(['checkout', '-q', 'main']); put('other.txt', now - 500);
  run(['checkout', '-q', 'feat/look']); run(['merge', '-q', '--no-ff', '--no-edit', 'main'], now - 300);
  const R = lookRoad([ev(5, 'verdict', 'RM-2', { verdict: 'pass', image: sheet }, iso((now - 450) * 1000))]);
  const at = () => rowLookHold({ id: 'DLV-1', lane: 'gen', branch: 'feat/look', runs: ['RUN-5'], tip: run(['rev-parse', 'HEAD']) }, { looks: Object.values(R.items).filter(n => n.proof === 'look'), runs: { 'RUN-5': doneRun(shot) }, git: makeGit(), repo: t, main: 'main' });
  assert.equal(at(), null, 'main brought other.txt only: the verdict between the lane commit and the merge stands');
  run(['checkout', '-q', 'main']); put('lane.txt', now - 200);
  run(['checkout', '-q', 'feat/look']); run(['merge', '-q', '--no-ff', '--no-edit', '-X', 'theirs', 'main'], now - 100);
  assert.match(at()?.why ?? '', /older than the head of DLV-1/, 'main brought lane.txt: held');
});

// look-pr S1 (RUN-b-2652 named a sheet path from inside its worktree that was only in the main checkout): a dead image is never recorded
test('norn done --look with a path that does not exist exits non-zero, names the resolved path and writes no result', () => {
  const t = mkTmp('meta-look-dead-'), S = path.join(t, 'state'), cwd = path.join(t, 'wt');
  fs.mkdirSync(path.join(S, 'runs'), { recursive: true }); fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(S, 'runs', 'RUN-1.spec.json'), '{}');
  const r = spawnSync(process.execPath, [NORN, 'done', '--look', 'shots/sheet.png', '--run', 'RUN-1', '--state', S], { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_RESULT_DIR: '', META_NO_TICK: '1' } });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /--look shots\/sheet\.png: \S*\/wt\/shots\/sheet\.png does not exist \(resolved from \S*\/wt\)/, 'the path resolved from the cwd');
  assert.equal(fs.existsSync(path.join(resultDir(S, 'RUN-1'), 'result.json')), false, 'no result written');
});

test('norn done --look stores the image (absolute) in result.json; readResult hands it on', () => {
  const d = mkTmp('meta-look-done-'), shot = image(d, 'a.png', Date.now());
  assert.equal(makeResult({ run: 'RUN-1', look: shot }).record.look, shot.replace(/\\/g, '/'));
  assert.throws(() => makeResult({ run: 'RUN-1', outcome: 'stopped', why: 'x', look: shot }), /--look is for --outcome done only/);
  writeResult(path.join(d, 'r'), { run: 'RUN-1', look: shot });
  assert.equal(readResult(path.join(d, 'r'), { run: 'RUN-1' }).look, shot.replace(/\\/g, '/'));
});

test('norn road edit --proof look --views / verdict / show: stored, refused when wrong, shown with the latest verdict', () => {
  const S = path.join(mkTmp('meta-look-road-'), 'state'), shot = image(mkTmp('meta-look-img-'), 'sheet.png', Date.now());
  const put = (e, data, id) => record(S, { kind: 'item', ev: e, id, by: 'controller', data }, { views: false });
  put('create', { title: 'Theme', kind: 'theme' }); put('create', { title: 'Water look', kind: 'item', parent: 'RM-1', links: [] });
  const road = (...a) => norn(['road', ...a, '--state', S, '--as', 'controller']);
  assert.equal(road('edit', 'RM-2', '--proof', 'look').code, 2, 'a look item names its views');
  let r = road('edit', 'RM-2', '--proof', 'look', '--views', 'front, top,far');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([loadRoadmap(S).items['RM-2'].proof, loadRoadmap(S).items['RM-2'].views], ['look', ['front', 'top', 'far']]);
  assert.equal(road('edit', 'RM-2', '--proof', 'picture').code, 2, 'only look | none');
  r = road('show', 'RM-2');
  assert.match(r.out, /proof: look; views front, top, far; verdict: none/);
  assert.equal(road('verdict', 'RM-2', 'maybe', '--image', shot).code, 2, 'pass | fail');
  assert.equal(road('verdict', 'RM-2', 'pass', '--image', shot + '.gone').code, 2, 'the image must exist');
  assert.equal(road('verdict', 'RM-2', 'pass').code, 2, 'the image is required');
  assert.equal(norn(['road', 'verdict', 'RM-2', 'pass', '--image', shot, '--state', S, '--as', 'worker']).code, 2, 'a worker records no verdict');
  r = road('verdict', 'RM-2', 'pass', '--image', shot);
  assert.equal(r.code, 0, r.err);
  assert.equal(loadRoadmap(S).items['RM-2'].verdict.image, shot.replace(/\\/g, '/'));
  assert.match(road('show', 'RM-2').out, /proof: look; views front, top, far; verdict: pass by controller \d{4}-\d\d-\d\dT\d\d:\d\d.*sheet\.png/);
  assert.equal(road('edit', 'RM-2', '--proof', 'none').code, 0);
  assert.deepEqual([loadRoadmap(S).items['RM-2'].proof, loadRoadmap(S).items['RM-2'].views], [null, []]);
  assert.doesNotMatch(road('show', 'RM-2').out, /proof:/);
  assert.equal(road('verdict', 'RM-2', 'pass', '--image', shot).code, 2, 'a verdict needs a look item');
});

test('norn run refuses (exit 6, nothing recorded) a round 2 / MERGE brief without a Look: line on a look item; passes it with one', () => {
  const t = mkTmp('meta-look-run-'), S = path.join(t, 'state'), wt = path.join(t, 'wt');
  fs.mkdirSync(wt, { recursive: true });
  const put = (e, data, id) => record(S, { kind: 'item', ev: e, id, by: 'controller', data }, { views: false });
  put('create', { title: 'Theme', kind: 'theme' }); put('create', { title: 'Water look', kind: 'item', parent: 'RM-1', links: [] });
  put('edit', { proof: 'look', views: ['front'] }, 'RM-2');
  const bf = path.join(t, 'brief.md'); fs.writeFileSync(bf, 'Scope: a\nTests: b\nDone: c\n');
  const run = (...a) => norn(['run', '--executor', 'fake', '--state', S, '--locks', path.join(t, 'locks'), '--lane', 'gen', '--brief', bf, '--worktree', wt,
    '--notes', path.join(t, 'N.md'), '--no-tick', '--item', 'RM-2', ...a], { META_ROOT: t, HOME: t, USERPROFILE: t });
  for (const a of [['--round', '2'], ['--stage', 'MERGE']]) {
    const r = run(...a);
    assert.equal(r.code, 6, r.out + r.err);
    assert.match(r.out + r.err, /REFUSED: brief .*brief\.md lacks the Look: line/);
  }
  assert.ok(!Object.keys(loadState(S).items).some(k => /^RUN-/.test(k)), 'no run recorded');
});
