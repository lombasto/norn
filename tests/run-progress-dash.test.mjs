// RM-39 on the dashboard: a run's progress line on its Runs row ("0 of 3 items done") and its lane's Lanes row (the state's count, the pace chip), and
// the lane overview card (objective, type, the stage's checklist, pace, why slow, alarms, last / next) on a Runs row's lane;
// on Lanes the checklist is in the open row (the chevron opens it, Esc closes it), with no sideways scroll at 390 px. Sandbox only: the shared dash
// fixture (temp dirs) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { keysOf, refetchFor } from '../engine/dash/shell.mjs';
import { laneCard } from '../engine/dash/cells.mjs';
import { fixture, SID } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const BRIEF = '# task gen S1 (relief) - relief maps\n## Checklist\n1. **Relief shading**: shade the relief\n2. **Contour labels**: label the contours\n3. **Legend box**: a legend\nTime budget 60 min\nDone: ## DONE\n';
// lane gen: a running S1 worker with a brief (3 items), NOTES naming item 1 done, and a mail to the lane sent after it started. The NOTES
// are written after the start, as a worker writes them: the lane's state and the run's progress read notes older than the run as another run's
// (lanestate.mjs progressOf; progress.mjs runProgress, which server.mjs hands the file's mtime as notes_at)
function genRun(f) {
  const S = f.pa.state, briefs = path.join(S, 'briefs'), notes = path.join(S, 'notes', 'gen');
  fs.mkdirSync(briefs, { recursive: true }); fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(briefs, 'task-gen-S1-brief.md'), BRIEF);
  const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1', agent: 'implementer',
    brief: path.join(briefs, 'task-gen-S1-brief.md'), notes: path.join(notes, 'NOTES.md'), session_id: SID } }).id;
  fs.writeFileSync(path.join(notes, 'NOTES.md'), '# gen S1\n## What was built\n- item 1: relief shading\n');
  record(S, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'lane:gen', subject: 'Owner: add a scale bar', body: 'a scale bar under the legend' } });
  return id;
}

test('the API: a Lanes row and a Runs node carry the run\'s progress, the Runs node the lane card; the rows render the line and the card', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const id = genRun(f);
    const { data } = await f.get('/api/lanes?project=kestrel'), gen = data.lanes.find(l => l.name === 'gen');
    assert.equal(gen.run, id);
    // the brief's items only: the NOTES "What was built" line is item 1's evidence (doing), not a tick; the mail is a slow reason, not an item
    assert.deepEqual(gen.progress.items.map(x => x.state), ['doing', 'todo', 'todo']);
    assert.match(gen.progress.items[0].evidence, /^NOTES: "item 1: relief shading"/);
    assert.ok(gen.progress.slow.reasons.some(x => /^1 mail added scope \(MAIL-\d+\)$/.test(x)));
    assert.match(gen.progress.line, /^0 of 3 items done/);
    assert.equal(gen.progress.pace.budget_min, 60);
    assert.ok(!('card' in gen), 'lanes-size S1: the Lanes row carries no lane card (the Runs node does: below)');
    // last / next are the lane state's facts as the row says them: gen's first run, nothing queued beside it and no rule - none
    assert.deepEqual(gen.said.filter(x => ['before', 'queued', 'rule'].includes(x.key)), []);
    // the row's count is the state's progress fact: the brief's items the NOTES state done (## Checklist lines) - "What was built" is the checklist's evidence, not a stated tick
    assert.equal(gen.said.find(x => x.key === 'progress')?.words, '0 of 3');
    const html = renderTab('lanes', data, { project: 'kestrel', now: Date.now() }), row = html.match(/id="lane-gen"[^]*?<\/article>/)[0];
    assert.match(row, /<div class="lprog small">[^]*?<span class="pline">0 of 3/, 'the closed row: the progress fact');
    assert.match(row, /<div class="lexp" id="lx-gen" hidden>/, 'the checklist waits in the open row');
    assert.match(row, /<ol class="prog-items small"><li class="prog-doing">.*Relief shading/);
    assert.match(row, /<b>Pace<\/b> (on track|slow|stalled)/);
    const runs = await f.get('/api/agents?project=kestrel'), node = runs.data.tree.find(n => n.id === id);
    assert.match(node.progress.line, /^0 of 3 items done/);
    // runs-size S2c: the answer says the lane's card once (lane_cards), the node none; the page makes its stage from the row
    const lc = runs.data.lane_cards?.kestrel?.gen;
    assert.ok(!('lane_card' in node), 'runs-size S2c: the node carries no card');
    assert.equal(lc?.lane, 'gen');
    assert.ok(!('stage' in lc) && !('progress' in lc), 'runs-size S1 / S2c: the card carries no stage and no progress: the page hands it the row\'s own');
    assert.deepEqual([lc.last, lc.next], [null, null]);
    const rhtml = renderTab('runs', { tree: runs.data.tree, lane_cards: runs.data.lane_cards }, { project: 'kestrel', now: Date.now() }), rnode = rhtml.split('id="node-').find(x => x.startsWith(`${id}"`));
    assert.match(rnode, new RegExp(`<b>S1 · ${id}</b>: 0 of 3 items done`), 'the card\'s stage: the row\'s stage and its run');
    assert.match(rnode, /<div class="lcard"[^]*?<ol class="prog-items small"><li class="prog-doing">[^]*?Relief shading[^]*?<b>Pace<\/b>/, 'the card\'s checklist and pace: the row\'s own progress');
    assert.match(rnode, /<td class="rlane" data-label="lane"><span class="lhov"><a class="lanelink" data-act="rid" data-rid="L:gen"[^>]*>gen<\/a> · S1<div class="lcard" role="dialog"/);
    assert.match(rnode, /<div class="rline small">0 of 3 items done/, 'the live row: the brief line');
    // worker-speed: a worker run with model requests shows its tok/s line; a live one its last 10 min
    const now = Date.now(), ts = s => new Date(now - s * 1000).toISOString(), sid = 'aaaaaaaa-2222-4333-8444-555555555555';
    const lines = [{ type: 'user', timestamp: ts(130), message: { role: 'user', content: 'go' } }, { type: 'api-request', id: 'r1', timestamp: ts(120) },
      { type: 'assistant', timestamp: ts(110), requestId: 'q1', requestRef: 'r1', message: { id: 'm1', model: 'claude-opus-5-5', usage: { output_tokens: 500 }, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'node --test tests/a.test.mjs' } }] } },
      { type: 'user', timestamp: ts(50), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }];
    fs.writeFileSync(path.join(f.root, 'claude-projects', 'C--fx-wt', sid + '.jsonl'), lines.map(j => JSON.stringify(j)).join('\n') + '\n');
    const sp = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'render', session_id: sid } }, { now: () => new Date(now - 140000) }).id;
    const snode = (await f.get('/api/agents?project=kestrel')).data.tree.find(n => n.id === sp);
    assert.equal(snode.speed.rolling, true); assert.equal(snode.speed.tok_s, 50, '500 tokens in 10 s');
    assert.match(snode.speed.line, /^tok\/s 50 · model \d+ % · tests \d+ %$/);
    assert.match(renderTab('runs', { tree: [snode] }, { project: 'kestrel', now }), /<div class="speed small mute"[^>]*>tok\/s 50 · model \d+ % · tests \d+ % \(10 min\)<\/div>/);
  } finally { await f.done(); }
});

// CI-47466891083: a mail to a lane is an item of its running run's checklist (progress.mjs runProgress), shown on Lanes and Runs; its record
// (mail.jsonl) refetched neither page, so an open page showed the old checklist until an unrelated event repainted it
test('a mail record (the stream\'s rec, file mail) refetches Lanes and Runs: the checklist they show reads the lane\'s mail', () => {
  for (const tab of ['lanes', 'runs']) assert.deepEqual(refetchFor(tab, keysOf('rec', { file: 'mail' })), { strip: false, page: true }, tab);   // dash-speed S11a: the strip reads no mail
});

test('a runaway alarm on the card in words: the ratio, its numbers and the owner\'s moves', () => {
  const g = { run: 'RUN-5', line: '2 of 5 items done, testing item 3', items: [], pace: { state: 'slow', label: 'slow', words: 'slow · 2 h 10 min of a 2 h 00 min budget' },
    slow: { line: 'slow: 70 % of the last hour in test runs; the machine is at 98 % CPU; the same file re-run 6 times (a.test.mjs)' },
    alarms: [{ cls: 'runaway', words: 'uses 4.2x the tokens of similar runs - most of it re-reading a long context while waiting on tests', numbers: '310M cache reads vs a median 74M of 9 ended runs',
      act: ['mail it', 'stop it', 'nothing needed - let it run'], ruled: null }] };
  const html = renderTab('runs', { tree: [{ id: 'RUN-5', name: 'x', kind: 'worker', state: 'running', executor: 'claude', lane: 'gen', stage: 'S1', project: 'kestrel', started: new Date().toISOString(), children: [],
    progress: g }], lane_cards: { kestrel: { gen: { lane: 'gen', objective: 'relief maps', type: 'build', last: null, next: 'MERGE queued (RUN-6)' } } } }, { project: 'kestrel', now: Date.now(), run: 'RUN-5' });
  assert.match(html, /<td class="rpace" data-label="pace"><div class="rtimes small"><span class="chip warn">slow<\/span>/, 'the pace chip on the live row');
  assert.match(html, /<b>S1 · RUN-5<\/b>: 2 of 5 items done, testing item 3/);
  assert.match(html, /<div class="rline small warn">slow: 70 % of the last hour in test runs; the machine is at 98 % CPU; the same file re-run 6 times \(a\.test\.mjs\)<\/div>/);
  assert.match(html, /runaway<\/span> uses 4\.2x the tokens of similar runs - most of it re-reading a long context while waiting on tests/);
  assert.match(html, /You can: mail it \/ stop it \/ nothing needed - let it run/);
  assert.match(html, /<div class="small mute">next: MERGE queued \(RUN-6\)<\/div>/, 'no stage before it: the card says only what is next');
});

// "before that: RUN-1887 (S11o) done" was the last line of the card in the drawer of RUN-1086, five days older: below the run's own pace it read as a fact of that run
test('the lane card says what came before and what is next right under the lane\'s own line, above the opened run\'s progress', () => {
  const card = laneCard({ lane: 'gen', line: 'Landed as PR #9 (RUN-8)', objective: 'relief maps', last: 'before that: RUN-7 (S3) done, landed as PR #8', next: 'S5 queued (RUN-9)', stage: 'S1 · RUN-5' }, 'gen',
    { line: '2 of 5', items: [], pace: { words: 'on track · 40 min' }, alarms: [] });
  assert.match(card, /<div class="small lc-line">Landed as PR #9 \(RUN-8\)<\/div><div class="small mute">before that: RUN-7 \(S3\) done, landed as PR #8 · next: S5 queued \(RUN-9\)<\/div>[^]*<b>S1 · RUN-5<\/b>: 2 of 5/);
});

test('the browser: the chevron opens the lane in place (the checklist), Esc closes it; a stream repaint keeps it open; at 390 px nothing scrolls sideways', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1280, 900]);
  try {
    genRun(f);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#lane-gen .lopen')`, 90000), 'Lanes shows the open chevron');
    const shown = `!document.querySelector('#lx-gen').hidden && getComputedStyle(document.querySelector('#lx-gen')).display !== 'none'`, exp = `document.querySelector('#lane-gen .lopen').getAttribute('aria-expanded')`;
    assert.equal(await pg.ev(shown), false, 'closed at first');
    assert.equal(await pg.ev(exp), 'false');
    await pg.ev(`document.querySelector('#lane-gen .lopen').click()`);
    assert.equal(await pg.ev(shown), true, 'the chevron opens it');
    assert.equal(await pg.ev(exp), 'true', 'aria-expanded follows');
    assert.match(await pg.ev(`document.querySelector('#lx-gen .prog-items')?.textContent ?? ''`), /Relief shading/, 'the brief checklist is in the open row');
    await pg.ev(`document.querySelector('#lx-gen .rowacts button').focus()`);
    assert.equal(await pg.ev(`!!document.activeElement.closest('#lx-gen')`), true, 'the focus is inside the open row');
    // CI-46564601718: a stream repaint (the hello's, or a new record) replaces the open row; the focus stays on the same control in it, so Esc still reaches the row
    await pg.ev(`window.__openRow = document.querySelector('#lane-gen'); window.__openAct = document.activeElement.dataset.act`);
    record(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'lane:gen', subject: 'Owner: a compass rose', body: 'a compass rose' } });
    assert.ok(await pg.until(`!document.contains(window.__openRow) && document.body.dataset.ready === 'lanes'`, 90000), 'the stream repaints Lanes with the row open');
    assert.equal(await pg.ev(`!!document.activeElement.closest('#lx-gen')`), true, 'a repaint keeps the focus inside the open row');
    assert.equal(await pg.ev(`document.activeElement === document.querySelector('#lx-gen .rowacts button') && document.activeElement.dataset.act === window.__openAct`), true, 'on the same control');
    await pg.ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert.equal(await pg.ev(shown), false, 'Esc closes it');
    assert.equal(await pg.ev(`document.activeElement === document.querySelector('#lane-gen .lopen')`), true, 'the focus goes back to the chevron');
    // CI-46032660949: a stream repaint after Esc (the hello's, or a new record) replaces the row; the focus stays on its chevron
    await pg.ev(`window.__escRow = document.querySelector('#lane-gen')`);
    record(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'lane:gen', subject: 'Owner: a scale bar', body: 'a scale bar' } });
    assert.ok(await pg.until(`!document.contains(window.__escRow) && document.body.dataset.ready === 'lanes'`, 90000), 'the stream repaints Lanes after Esc');
    assert.equal(await pg.ev(`document.activeElement === document.querySelector('#lane-gen .lopen')`), true, 'a repaint keeps the focus on the chevron');
    assert.equal(await pg.ev(shown), false, 'and the row closed');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#lane-gen .lopen')`, 90000));
    await pg.ev(`document.querySelector('#lane-gen .lopen').click()`);
    assert.equal(await pg.ev(shown), true);
    // a stream repaint (a new record; the stream's hello does the same after the first paint) keeps the open row open (S.laneOpen)
    await pg.ev(`window.__oldRow = document.querySelector('#lane-gen')`);
    record(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'lane:gen', subject: 'Owner: a north arrow', body: 'a north arrow' } });
    assert.ok(await pg.until(`!document.contains(window.__oldRow) && document.body.dataset.ready === 'lanes'`, 90000), 'the stream repaints Lanes');
    assert.equal(await pg.ev(shown), true, 'the repaint keeps the open row open');
    assert.equal(await pg.ev(`document.querySelector('#lane-gen .lopen').getBoundingClientRect().height >= 44`), true, 'the chevron is a 44 px target on the phone');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Lanes with the row open');
    await pg.go(`${f.url}/?project=kestrel&tab=runs`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs' && !!document.querySelector('.rrow .rline')`, 90000), 'Runs shows the progress line');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Runs at 390 px');
  } finally { await pg.close(); await f.done(); }
});

test('issue #153: a check-in after older ones is its own session, not stalled while live, and once exited never renders stalled', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, brief = path.join(S, 'briefs', 'checkin-brief.md'), notes = path.join(S, 'notes', 'checkin', 'NOTES.md'), now = Date.now(), ago = m => ({ now: () => new Date(now - m * 60000) });
    fs.mkdirSync(path.dirname(brief), { recursive: true }); fs.writeFileSync(brief, BRIEF);
    // the lane's one notes file, last written 5 min ago by an earlier check-in: it states every item, but not for the live one (lane-state S4a)
    fs.mkdirSync(path.dirname(notes), { recursive: true }); fs.writeFileSync(notes, '# checkin\n## Checklist\n1. done - shaded\n2. done - labelled\n3. done - a legend\n');
    fs.utimesSync(notes, (now - 5 * 60000) / 1000, (now - 5 * 60000) / 1000);
    const ck = { kind: 'checkin', executor: 'claude', lane: 'checkin', agent: 'checkin', brief, notes };
    const old = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: ck }, ago(180)).id;
    record(S, { kind: 'run', ev: 'end', id: old, by: 'launcher', data: { exit: 0, outcome: 'done' } }, ago(179));
    record(S, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'lane:checkin', subject: 'Owner: an old note', body: 'old' } }, ago(170));
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: ck }, ago(1)).id;
    const live = (await f.get('/api/agents?project=kestrel')).data.tree.find(n => n.id === id);
    assert.notEqual(live.progress.pace.state, 'stalled');
    assert.deepEqual([live.progress.pace.sessions, live.progress.pace.elapsed_min], [1, 1]);
    assert.equal(live.progress.line, '0 of 3 items done', 'notes written before it started say nothing for it');
    assert.ok(!live.progress.slow.reasons.some(x => /mail/.test(x)), 'no mail added scope to a check-in');
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    const tree = (await f.get('/api/agents?project=kestrel')).data.tree, node = tree.find(n => n.id === id);
    assert.notEqual(node.progress?.pace?.state, 'stalled');
    // ended with no count in its record (it ran no `norn done`): no line and no item, whatever the notes say today
    assert.deepEqual([node.progress.line, node.progress.items], ['', []]);
    assert.doesNotMatch(renderTab('runs', { tree }, { project: 'kestrel', now: Date.now() }).split('id="node-').find(x => x.startsWith(`${id}"`)) ?? '', /stalled/);
  } finally { await f.done(); }
});
