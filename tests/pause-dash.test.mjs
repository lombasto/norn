// RM-37 safe pause on the dashboard: POST /api/pause sets a named mode / pauses runs / resumes; the overview says the mode and what
// waits on it; the header's pause menu (ui.mjs pauseMenu) lists each mode with its effect, the waiting runs, Pause half and Resume all;
// a Runs / Lanes row offers Pause (running), says pausing (asked) and Resume (a paused hand-off); the menu fits a phone (390 px).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { fillers } from './helpers/fillers.mjs';
import { waitFor } from './helpers/wait.mjs';
import { record } from '../engine/lib/records.mjs';
import { pauseMenu, renderTab } from '../engine/dash/ui.mjs';
import { pauseAct, fmtTime } from '../engine/dash/cells.mjs';
import { holdItem } from '../engine/lib/holds.mjs';
import { checkinStatus } from '../engine/dash/shell.mjs';
import { holdRow } from '../engine/dash/cards.mjs';
import { PAUSE_MODES } from '../engine/lib/pausemode.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

test('pause routes: a named mode, a safe pause of one run, the pick of pause half, resume all; the strip and the rows say each', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, ov = async () => (await f.get('/api/strip?project=kestrel')).data;
    const lane = async n => (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === n);
    assert.equal((await ov()).pause, null);
    assert.equal((await f.post('/api/pause', { project: 'kestrel', mode: 'nap' })).status >= 400, true, 'an unknown mode is refused');
    assert.equal((await f.post('/api/pause', { project: 'kestrel', mode: 'queue', runs: ['RUN-2'] })).status, 400, 'one ask at a time');
    assert.equal((await f.post('/api/pause', { project: 'kestrel', runs: ['two'] })).status, 400);
    const r = await f.post('/api/pause', { project: 'kestrel', mode: 'queue', why: 'machine is hot' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'gen' } });
    let o = await ov();
    assert.deepEqual([o.pause.mode, o.pause.label, o.pause.by, o.pause.why, o.pause.checkins], ['queue', 'Hold the queue', 'dashboard', 'machine is hot', false]);
    assert.deepEqual(o.modes.map(m => m.mode), Object.keys(PAUSE_MODES));
    assert.ok(o.waiting.held >= 1, 'Hold the queue counts the queued runs it holds');
    const h = pauseMenu(o, { now: Date.parse(o.now) });
    for (const m of Object.values(PAUSE_MODES)) { assert.ok(h.includes(m.label), m.label); assert.ok(h.includes(m.says.replace(/'/g, '&#39;')), m.says); }
    assert.match(h, /Now: Hold the queue/); assert.match(h, /by dashboard/); assert.match(h, /machine is hot/);
    assert.match(h, /data-act="pause-mode" data-mode="queue" aria-pressed="true" disabled/, 'the mode in force is marked');
    assert.match(h, /\d+ queued runs? held until release/);
    assert.match(h, /data-act="pause-half"/); assert.match(h, /data-act="pause-resume-all">/, 'Resume all is live while a pause holds');

    // the safe pause of one run: RUN-2 (lane render) is a running work run
    assert.equal((await lane('render')).pause, 'running');
    assert.match(renderTab('lanes', { lanes: [await lane('render')] }, { now: Date.now() }), /data-act="run-pause" data-project="kestrel" data-run="RUN-2"/);
    const half = (await f.post('/api/pause/half', { project: 'kestrel' })).data;
    assert.deepEqual(half.pick.map(p => p.id), ['RUN-2']); assert.match(half.line, /^Pause 1 of 1 running: RUN-2 \(render\)/);
    assert.equal((await f.post('/api/pause', { project: 'kestrel', runs: ['RUN-2'], why: 'pause half' })).status, 200);
    assert.equal((await lane('render')).pause, 'asked');
    o = await ov();
    assert.deepEqual(o.waiting.asked.map(x => x.run), ['RUN-2']);
    assert.match(pauseMenu(o), /Asked to pause: RUN-2 \(render\)/);
    assert.equal((await f.post('/api/pause/half', { project: 'kestrel' })).data.pick.length, 0, 'a run asked already is not picked again');
    // it reaches a paused hand-off: the row and the menu offer Resume
    record(S, { kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'handoff', handoff: 'H.md', paused: { mail: 'MAIL-1' } } });
    assert.equal((await lane('render')).pause, 'handoff');
    const node = (await f.get('/api/agents?project=kestrel')).data.tree.find(n => n.id === 'RUN-2');
    assert.equal(node.pause, 'handoff');
    // a8b060ac: a row's actions are in its run document, the drawer the picked row (ctx.run) opens
    assert.match(renderTab('runs', { tree: [node] }, { now: Date.now(), run: 'RUN-2' }), /data-act="run-resume" data-project="kestrel" data-run="RUN-2"/);
    o = await ov();
    assert.match(pauseMenu(o), /Paused hand-off RUN-2 \(render\) <button[^>]*data-act="run-resume"/);
    // its lane went on without it (the stage redone by a fresh run): nothing waits for a Resume any more
    const redo = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'render' } }).id;
    assert.deepEqual((await ov()).waiting.handoffs, []);
    assert.equal((await f.get('/api/agents?project=kestrel')).data.tree.find(n => n.id === 'RUN-2').pause, undefined);
    record(S, { kind: 'run', ev: 'end', id: redo, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    // Resume all: the hold released
    const ra = await f.post('/api/pause', { project: 'kestrel', resume: 'all' });
    assert.equal(ra.status, 200, JSON.stringify(ra.data));
    assert.equal((await ov()).pause, null);
  } finally { await f.done(); }
});

test('a row pause action: Pause a running work run, pausing once asked, Resume a paused hand-off, nothing otherwise', () => {
  assert.match(pauseAct('running', 'p', 'RUN-3'), /<button[^>]*data-act="run-pause" data-project="p" data-run="RUN-3"[^>]*>Pause<\/button>/);
  assert.match(pauseAct('asked', 'p', 'RUN-3'), /pausing/); assert.doesNotMatch(pauseAct('asked', 'p', 'RUN-3'), /<button/);
  assert.match(pauseAct('handoff', 'p', 'RUN-3'), /data-act="run-resume"[^>]*>Resume<\/button>/);
  assert.equal(pauseAct(undefined, 'p', 'RUN-3'), '');
  assert.match(pauseMenu({ pause: null, modes: [], waiting: { held: 0, asked: [], handoffs: [] } }), /Now: nothing paused[\s\S]*data-act="pause-resume-all" disabled/, 'nothing to resume');
});

// a synced project's runs are RUN-<home>-n: Pause and Resume of one reach the CLI, not a 400 on the id's shape
test('pause and resume of a home-prefixed run (RUN-b-n)', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    fs.writeFileSync(path.join(S, 'home.json'), JSON.stringify({ id: 'b', bare_home: 'a' }) + '\n');
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'gen' } }).id;
    assert.match(id, /^RUN-b-\d+$/);
    const p = await f.post('/api/pause', { project: 'kestrel', runs: [id], why: 'hot' });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'handoff', handoff: 'H.md', paused: { mail: 'MAIL-1' } } });
    // no spec file here: the CLI's own answer about the run comes back, never the route's refusal of the id
    const r = await f.post('/api/pause', { project: 'kestrel', resume: id });
    assert.match(r.data.error, new RegExp(`${id}: its spec file is gone`), JSON.stringify(r.data));
  } finally { await f.done(); }
});

// Pause half reads the policy in force: a Settings save of near_end_min reaches its next pick without a dashboard restart
test('pause half follows a Settings save of policy.pause.near_end_min', async () => {
  const f = await fixture();
  try {
    const half = async () => (await f.post('/api/pause/half', { project: 'kestrel' })).data.pick.map(p => p.id);
    assert.deepEqual(await half(), ['RUN-2'], 'RUN-2 (90 min budget) is far from its end');
    const version = (await f.get('/api/settings?project=kestrel')).data.version;
    const r = await f.post('/api/settings', { project: 'kestrel', version, changes: { 'policy.pause.near_end_min': 120 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(await half(), [], 'within 120 min of its end now: left alone');
  } finally { await f.done(); }
});

// the menu in a real browser at phone width: More, then the pause control opens the menu; no sideways scroll, every part on screen;
// Pause half shows its pick line; a mode tap names the mode in the header
test('the pause menu fits a phone and a mode tap sets the mode', async t => {
  if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
  const f = await fixture();
  try {
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
      assert.ok(await pg.until(`document.querySelector('[data-act=more]')`, 60000));
      await pg.ev(`document.querySelector('[data-act=more]').click()`);
      await pg.ev(`document.querySelector('#pause').click()`);
      assert.ok(await pg.until(`document.querySelectorAll('#pause-pop [data-act=pause-mode]').length === 3 && !document.querySelector('#pause-pop').hidden`, 30000), 'the menu opens with three modes');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the menu open');
      assert.ok(await pg.ev(`[...document.querySelectorAll('#pause-pop, #pause-pop button')].every(x => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0; })`), 'the menu and every button on screen');
      await pg.ev(`document.querySelector('#pause-pop [data-act=pause-half]').click()`);
      assert.ok(await pg.until(`/Pause 1 of 1 running: RUN-2/.test(document.querySelector('#pause-half')?.textContent || '')`, 30000), 'Pause half shows its pick');
      assert.ok(await pg.ev(`!!document.querySelector('#pause-half [data-act=pause-half-go][data-runs="RUN-2"]')`), 'and a Confirm for it');
      await pg.ev(`document.querySelector('#pause-pop [data-mode=queue]').click()`);
      assert.ok(await pg.until(`/Hold the queue/.test(document.querySelector('#status').textContent) && /Now: Hold the queue/.test(document.querySelector('#pause-pop').textContent)`, 30000), 'the header names the mode');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390);
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

// NORN-PAUSE-NAMES-PROJECT: every pause / resume / tick control acts on the picked project only, so its words name that project; the
// check-ins status line does not (header-agents S5: the Workers box beside it names the project, and the Check-ins box stays one line)
test('the pause menu and the hold row name the project they act on; the status line leaves it to the Workers box', () => {
  const o = { pause: { mode: 'queue', label: 'Hold the queue' }, modes: Object.entries(PAUSE_MODES).map(([mode, m]) => ({ mode, ...m })), waiting: { held: 0, asked: [], handoffs: [] } };
  const h = pauseMenu(o, { project: 'kestrel' });
  for (const m of Object.values(PAUSE_MODES)) assert.ok(h.includes(`>${m.label} in kestrel</button>`), m.label);
  assert.match(h, />Pause half in kestrel<\/button>/); assert.match(h, /data-act="pause-resume-all">Resume all in kestrel<\/button>/);
  assert.match(checkinStatus({ now: '2026-11-20T22:34:00Z', pause: { label: 'Hold the queue' } }, { project: 'kestrel' }), /^status \S+ \S+ · <b>Hold the queue<\/b> ·/);
  assert.match(checkinStatus({ now: '2026-11-20T22:34:00Z', pause: null }, { project: 'other' }), /check-ins <b>on<\/b> ·/);
  assert.doesNotMatch(checkinStatus({ now: '2026-11-20T22:34:00Z', pause: null }, { project: 'other' }), /other/);
  // all projects: the pause of one of them read as the pause of every one
  const many = (...pauses) => checkinStatus({ now: '2026-11-20T22:34:00Z', projects: ['kestrel', 'other'], pause: pauses.some(Boolean) ? { label: 'Pause check-ins' } : null, headcount: { norn: { projects: pauses.map(pause => ({ pause })) } } });
  assert.match(many(null, 'checkins'), / · <b>1 of 2 projects paused<\/b> · /); assert.match(many('all', 'queue'), / · <b>2 of 2 projects paused<\/b> · /); assert.match(many(null, null), / · check-ins <b>on<\/b> · /);
  assert.match(holdRow({ project: 'other', title: 't', minutes: 5, runs: [], fix: 'f', resume: true }, { project: 'kestrel' }), /data-act="hold-resume" data-project="other">Resume other<\/button>/);
});

// rate-override S3 (DEC-b-200): the Pause menu's rate row - "Lift for 2 h" only while the rate cap holds (rateOK false), "End now" only
// while a lift holds (who, until); neither otherwise. The hold card's lift button only on the rate term (waitwords extra.lift)
test('the Pause menu offers the rate lift only while the cap holds and End now only while a lift holds; the hold card only for the rate term', () => {
  const base = { pause: null, modes: [], waiting: { held: 0, asked: [], handoffs: [] } }, until = '2026-12-08T16:35:00Z', now = Date.parse('2026-12-08T15:00:00Z');
  const menu = usage => pauseMenu({ ...base, usage }, { project: 'kestrel', now });
  const held = menu({ rate: 0.9, cap: 0.43, rateOK: false, lift: null });
  assert.match(held, /<button[^>]*data-act="rate-lift"[^>]*>Lift for 2 h<\/button>/); assert.doesNotMatch(held, /data-act="rate-end"/);
  assert.match(held, /0\.90 %\/h over the 0\.43 %\/h cap/);
  const lifted = menu({ rate: 0.9, cap: 0.43, rateOK: true, lift: { by: 'owner', until } });
  assert.match(lifted, /<button[^>]*data-act="rate-end"[^>]*>End now<\/button>/); assert.doesNotMatch(lifted, /data-act="rate-lift"/);
  assert.match(lifted, new RegExp(`Rate hold lifted by owner until ${fmtTime(until, now)}`));
  for (const u of [{ rate: 0.1, cap: 0.43, rateOK: true, lift: null }, { rateOK: null, lift: null }, null]) assert.doesNotMatch(menu(u), /data-act="rate-(lift|end)"|Rate hold/, JSON.stringify(u));
  const rec = term => ({ term, since: '2026-12-08T12:00:00Z', runs: ['RUN-4'] }), card = term => holdRow(holdItem(rec(term), { now, min: 0, project: 'kestrel' }), { project: 'kestrel' });
  assert.match(card('usage: RATE_OK=0'), /<button[^>]*data-act="rate-lift" data-project="kestrel"[^>]*>Lift for 2 h<\/button>/);
  for (const t of ['usage: weekly 96 % >= guard 95 %', 'usage: RATE_OK unknown']) assert.doesNotMatch(card(t), /data-act="rate-lift"/, t);
});

// POST /api/rate takes exactly { lift: minutes, why } or { end: true } and runs `norn rate lift ... --as dashboard` as a child: the lift's
// record names the dashboard; anything else is a 400 and runs nothing
test('POST /api/rate: only { lift, why } or { end: true }; the child runs as the dashboard', async () => {
  // the dashboard runs outside any run (a worker's env carries META_RUN_ID) and starts no check-in; its fill reads a fixed machine sample (as ratelift.test's cli)
  const env = { ...process.env, META_NO_TICK: '1', META_FILL_SAMPLE: '{"free_gb":64,"cpu_pct":0}' };
  for (const k of ['META_RUN_ID', 'META_ROLE', 'META_STATE', 'META_PROJECT', 'META_RUN_STATE']) delete env[k];
  const f = await fixture({ dash: { env } }), fills = fillers();
  // each lift / end asks a detached norn fill with the state dir as its cwd: wait for it, or the fixture's rmSync meets EPERM on Windows.
  // Each is kept as a process (helpers/fillers.mjs: pid + start time), so a pid reused by another process is not waited on.
  const rate = async b => { const r = await f.post('/api/rate', { project: 'kestrel', ...b }); fills.keep(r.data?.out); return r; };
  try {
    const file = path.join(path.dirname(path.resolve(f.pa.state)), 'RATE-LIFT');
    for (const b of [{}, { lift: 120 }, { lift: 120, why: ' ' }, { lift: '120', why: 'w' }, { lift: 2.5, why: 'w' }, { why: 'w' }, { end: 'yes' }, { end: false }, { end: true, lift: 120, why: 'w' },
      { end: true, why: 'w' }, { lift: 120, why: 'w', mode: 'queue' }, { lift: 120, why: 'w', as: 'owner' }]) {
      const r = await rate(b);
      assert.equal(r.status, 400, `${JSON.stringify(b)} -> ${r.status} ${JSON.stringify(r.data)}`);
    }
    assert.equal(fs.existsSync(file), false, 'a refused body lifts nothing');
    const l = await rate({ lift: 30, why: 'owner: run the queue' });
    assert.equal(l.status, 200, JSON.stringify(l.data)); assert.match(l.data.out, /LIFTED: .* by dashboard/);
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(rec.by, 'dashboard'); assert.equal(rec.why, 'owner: run the queue'); assert.equal(Date.parse(rec.until) - Date.parse(rec.at), 30 * 60000);
    const e = await rate({ end: true });
    assert.equal(e.status, 200, JSON.stringify(e.data)); assert.match(e.data.out, /ENDED: the rate hold lift of dashboard/);
    assert.equal(fs.existsSync(file), false, 'End now deletes the lift');
  } finally { await waitFor(() => !fills.left().length, { what: 'the requested fills done (the state folder free)' }); await f.done(); }
});

// in a real browser: the header's Pause and tick name the picked project, a pick in the Workers box renames them, Total turns them off
// with the reason in the box's legend (their accessible description)
test('the header pause and tick buttons follow the Workers box pick', async t => {
  if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
  const f = await fixture();
  try {
    const pg = await openPage([1280, 800]);
    try {
      const words = `[document.querySelector('#pause').textContent, document.querySelector('#tick').textContent, document.querySelector('#pause').disabled, document.querySelector('#tick').disabled, document.querySelector('#ck-legend').textContent, document.querySelector('#pause').getAttribute('aria-describedby')].join('|')`;
      const pick = v => pg.ev(`(() => { document.querySelector('#wk-row').click(); document.querySelector('#wk-list [data-pick="${v}"]').click(); })()`);
      await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
      assert.ok(await pg.until(`${words} === "Pause kestrel \u25BE|Run kestrel's tick now|false|false|Check-ins|"`, 60000), 'kestrel named');
      await pick('other');
      assert.ok(await pg.until(`${words} === "Pause other \u25BE|Run other's tick now|false|false|Check-ins|"`, 30000), 'a pick in the box renames them');
      await pick('all');
      assert.ok(await pg.until(`${words} === 'Pause \u25BE|Run tick now|true|true|Check-ins: pick a project to pause it or run its tick|ck-legend'`, 30000), await pg.ev(words));
    } finally { await pg.close(); }
  } finally { await f.done(); }
});
