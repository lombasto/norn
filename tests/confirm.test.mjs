// ui-pass S6 (act without fear, RM-b-38): one confirmation helper (engine/dash/confirm.mjs confirmAct: what the act does, then "can't be
// undone" or where the undo is), the acts that start paid work or cannot be undone ask first (owner Q-b-82), the state-changing controls
// state their effect in a title, and act() ends in one "done: <what>" line with Undo where an inverse exists. Pure + source checks only.
// reads: engine/dash/index.html, engine/dash/pages/*.mjs, engine/dash/shell.mjs
import { pageActions } from '../engine/dash/shell.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmText, confirmAct, doneLine, undoOf } from '../engine/dash/confirm.mjs';
import { recAct } from '../engine/dash/pages/ledger.mjs';
import { voiceThumbs } from '../engine/dash/pages/slop.mjs';
import { laneUndoBar } from '../engine/dash/pages/lanes.mjs';
import { runs } from '../engine/dash/pages/runs.mjs';
import { acts as runActs } from '../engine/dash/pages/runs-acts.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const src = f => fs.readFileSync(path.join(DASH, f), 'utf8');

test('confirmAct: two lines - what it does, then "can\'t be undone" or where the undo is', () => {
  assert.equal(confirmText({ does: 'Stop RUN-1 now.' }), "Stop RUN-1 now.\nThis can't be undone.");
  assert.equal(confirmText({ does: 'Pause RUN-1.', undo: 'Resume on its row' }), 'Pause RUN-1.\nUndo: Resume on its row.');
  const asked = []; assert.equal(confirmAct({ does: 'X.' }, t => { asked.push(t); return false; }), false);
  assert.equal(confirmAct({ does: 'X.', undo: 'Y' }, t => { asked.push(t); return true; }), true);
  assert.deepEqual(asked, ["X.\nThis can't be undone.", 'X.\nUndo: Y.']);
});

test('the result line: "done: <what>", escaped, with an Undo button only where an inverse exists', () => {
  assert.equal(doneLine('Archive <b>'), '<span>done: Archive &lt;b&gt;</span>');
  const u = undoOf({ act: 'run-lane-archive', project: 'p', lane: 'l1' });
  assert.deepEqual(u, { act: 'lane-undo', word: 'Undo', project: 'p', lane: 'l1' });
  assert.match(doneLine('Archive lane', u), /^<span>done: Archive lane<\/span> <button class="lnk" data-act="lane-undo" data-project="p" data-lane="l1">Undo<\/button>$/);
  assert.deepEqual(undoOf({ act: 'run-pause', project: 'p', run: 'RUN-2' }), { act: 'run-resume', word: 'Undo', project: 'p', run: 'RUN-2' });
  assert.equal(undoOf({ act: 'stop', project: 'p', run: 'RUN-2' }), null);
});

test('the page and its action modules use confirmAct for confirmations', () => {
  const h = ['index.html', 'shell.mjs', ...fs.readdirSync(path.join(DASH, 'pages')).filter(f => f.endsWith('.mjs')).map(f => 'pages/' + f)].map(src).join('\n');
  assert.deepEqual(h.match(/(?<![\w.])confirm\(/g) ?? [], [], 'a bare confirm( call');
  assert.ok((h.match(/confirmAct\(\{ does: /g) ?? []).length >= 14, 'the 14 one-off confirms use the helper');
});

test('the new confirmations (owner Q-b-82): Run tick now and Slop Discard ask first', t => {
  const h = src('index.html');
  assert.match(h, /\$\('#tick'\)\.onclick = \(\) => \{ if \(!confirmAct\(\{ does: [^\n]*check-in/, 'Run tick now asks first: it starts paid work');
  const table = pageActions({ count() {} }), questions = [], calls = [], c = { S: {}, act: fn => fn(), post: (...a) => calls.push(a) };
  const b = { dataset: { project: 'p', run: 'RUN-5', choice: 'discard' } };
  const { confirm, prompt } = globalThis;
  t.after(() => { if (confirm === undefined) delete globalThis.confirm; else globalThis.confirm = confirm;
    if (prompt === undefined) delete globalThis.prompt; else globalThis.prompt = prompt; });
  globalThis.confirm = globalThis.prompt = q => { questions.push(q); return null; };
  table.fixresult(b, c); table.stop(b, c);
  assert.match(questions[0], /^Discard the fix from RUN-5/); assert.match(questions[1], /^Stop RUN-5 now: it ends where it is\. What is meant by it\?/);
  assert.deepEqual(calls, []);
  b.dataset.declined = '1'; table.fixresult(b, c);
  assert.equal(questions.length, 2, 'nothing to discard on a declined card');
  assert.deepEqual(calls, [['/api/fixresult', { project: 'p', run: 'RUN-5', choice: 'discard', skip: [] }]]);
});

test('act() shows one result line and the clicked control names it', () => {
  const h = src('index.html');
  assert.match(h, /<div id="done" class="small" role="status" hidden><\/div>/);
  assert.match(h, /const act = async \(fn, okMsg\) => \{[^\n]*doneShow\(by\)/, 'act ends in the done line, not only a redraw');
});

test('titles state the effect: Lanes Stop, Revoke, Overrule, Take over, the Slop rating', () => {
  assert.match(src('pages/lanes.mjs'), /btn\('stop', l, 'Stop', '', ` title="\$\{esc\(`Stop \$\{l\.run\} now/);
  const rv = recAct({ state: 'active', kind: 'directive', id: 'DIR-1' }, 'p'), ov = recAct({ state: 'in-force', kind: 'decision', id: 'DEC-2' }, 'p');
  assert.match(rv, /title="Revoke DIR-1: the check-in no longer reads it \(asks first; can&#39;t be undone\)"/);
  assert.match(ov, /title="Overrule DEC-2: a new decision you type replaces it/);
  assert.match(src('pages/ledger.mjs'), /data-act="claim-take"[^\n]*title="\$\{esc\(`Take over/);
  const th = voiceThumbs({ rate: { fp: 'f1' } });
  // "it teaches the second voice; nothing else changes" stood there: no code hands a rating to the voice, and the row leaves (slop-voice.test.mjs: a V- row with its thumb)
  for (const [up, word] of [[1, 'right'], [0, 'wrong']]) assert.match(th, new RegExp(`data-up="${up}"[^>]*title="Rate this finding ${word}: it counts for how often this rule is right \\(Rules view\\), and the row leaves the list and its count; the second voice does not read it"`));
});

// round 2: the page imports /confirm.mjs, so the server must serve it (a module off server.mjs's list blanks the page with every unit
// test green; tests/goto.test.mjs's "every module index.html imports ... is served" covers the whole import list the same way)
test('the dashboard serves /confirm.mjs, and index.html imports it', async () => {
  assert.match(src('index.html'), /import \{ confirmAct, doneLine, undoOf \} from '\/confirm\.mjs';/);
  const f = await fixture();
  try {
    const r = await fetch(f.url + '/confirm.mjs');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type') ?? '', /javascript/); assert.match(await r.text(), /export const confirmAct/);
  } finally { await f.done(); }
});

test('Archive lane on Runs asks first, then leaves the Undo bar Lanes leaves; the Runs page shows it', async () => {
  const asked = [], posts = [], S = { laneUndo: { project: 'p', lane: 'old' } }, b = { dataset: { act: 'run-lane-archive', project: 'p', lane: 'l1' } };
  const c = { S, post: async (u, body) => { posts.push([u, body]); }, act: async fn => { await fn(); } }, ask0 = globalThis.confirm;
  try {
    globalThis.confirm = t => { asked.push(t); return false; }; await runActs['run-lane-archive'](b, c);
    assert.deepEqual(posts, [], 'a No sends nothing'); assert.deepEqual(S.laneUndo, { project: 'p', lane: 'old' });
    globalThis.confirm = t => { asked.push(t); return true; }; await runActs['run-lane-archive'](b, c);
  } finally { globalThis.confirm = ask0; }
  assert.match(asked[0], /^Archive lane l1: [^\n]+\nUndo: [^\n]+\.$/);
  assert.deepEqual(posts, [['/api/lane/archive', { project: 'p', lane: 'l1' }]]); assert.deepEqual(S.laneUndo, { project: 'p', lane: 'l1' });
  assert.equal(laneUndoBar(S.laneUndo), '<div class="banner lane-undo" id="lane-undo">Archived l1. <button data-act="lane-undo" data-project="p" data-lane="l1">Undo</button></div>');
  assert.ok(runs({ tree: [], ended: [], queue: [] }, { laneUndo: S.laneUndo }).includes(laneUndoBar(S.laneUndo)), 'the Runs page shows the bar');
  assert.ok(!runs({ tree: [], ended: [], queue: [] }, {}).includes('id="lane-undo"'));
});
