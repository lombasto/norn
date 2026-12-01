// ui-pass S6 (act without fear, RM-b-38): one confirmation helper (engine/dash/confirm.mjs confirmAct: what the act does, then "can't be
// undone" or where the undo is), the acts that start paid work or cannot be undone ask first (owner Q-b-82), the state-changing controls
// state their effect in a title, and act() ends in one "done: <what>" line with Undo where an inverse exists. Pure + source checks only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmText, confirmAct, doneLine, undoOf } from '../engine/dash/confirm.mjs';
import { recAct } from '../engine/dash/pages/ledger.mjs';
import { voiceThumbs } from '../engine/dash/pages/slop.mjs';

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

test('index.html: no one-off confirm() is left; every confirmation goes through confirmAct', () => {
  const h = src('index.html');
  assert.deepEqual(h.match(/(?<![\w.])confirm\(/g) ?? [], [], 'a bare confirm( call');
  assert.ok((h.match(/confirmAct\(\{ does: /g) ?? []).length >= 14, 'the 14 one-off confirms use the helper');
});

test('the new confirmations (owner Q-b-82): Run tick now and Slop Discard ask first', () => {
  const h = src('index.html');
  assert.match(h, /\$\('#tick'\)\.onclick = \(\) => \{ if \(!confirmAct\(\{ does: [^\n]*check-in/, 'Run tick now asks first: it starts paid work');
  assert.match(h, /d\.act === 'fixresult' && confirmAct\(\{ does: d\.choice === 'discard'/, 'Discard asks first as Apply does');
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
  assert.match(th, /data-up="1"[^>]*title="Rate this finding right: it teaches the second voice; nothing else changes"/);
  assert.match(th, /data-up="0"[^>]*title="Rate this finding wrong: it teaches the second voice; nothing else changes"/);
});
