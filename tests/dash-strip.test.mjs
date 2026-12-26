// RM-18 S2 + stage NAV: the status strip of the three Norns (server stripOf -> /api/strip .strip): Urd landed by lanes today,
// Verdandi running + parked, Skuld open questions + queued + next check-in; the rendered strip links running to Runs; its needs count opens
// the controller window's inbox panel on Needs you (X2d; X2e: questions have no page).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fixture } from './helpers/dash-fixture.mjs';
import { record, roleAddr, KINDS, loadState } from '../engine/lib/records.mjs';
import { renderStatus, stripPainter, renderVersion, keysOf, refetchFor, STRIP_FILES } from '../engine/dash/shell.mjs';
import { fmtTime, setPauses } from '../engine/dash/cells.mjs';
import { nornVersion } from '../engine/lib/version.mjs';
import { noteSkip } from '../engine/lib/gate.mjs';
import { execFileSync } from 'node:child_process';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { mkTmp } from './helpers/tmp.mjs';

test('the strip counts landed, running, parked, questions, queued and says when the next check-in comes', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, s0 = (await f.get('/api/strip?project=kestrel')).data.strip;   // the fixture's own parked lane + question
    assert.equal(s0.landed_today, 0); assert.deepEqual(s0.checkin, { running: false, due: null, paused: false }, 'no tick yet: no next time');
    // what landed: a merge the queue or GitHub made (no run of Norn's), and a run ruled landed that no deliverable answers for. A MERGE run whose
    // deliverable merged is that one merge, and yesterday's merge is not today's
    const run = (lane, stage, more = {}) => { const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage, ...more } }).id; record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }); return id; };
    const dlv = (lane, when) => { const id = record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${lane}`, lane, tip: 'abc1234', run: run(lane, 'S1'), delivers: lane } }).id;
      run(lane, 'MERGE'); record(S, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'pr', pr: 7, url: 'https://github.com/o/r/pull/7', merged_at: when } }); };
    // ruled landed first: the deliverable another lane made after it does not answer for it
    record(S, { kind: 'run', ev: 'landed', id: run('hand', 'S1'), by: 'controller', data: { why: 'its commit is on main' } });
    dlv('gen', new Date().toISOString()); dlv('old', new Date(Date.now() - 48 * 3600e3).toISOString());
    record(S, { kind: 'lane', ev: 'park', id: 'L:seabed', by: 'controller', data: { why: 'waits on the owner' } });
    record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'render', not_before: '2099-01-01T00:00:00Z' } });
    const ck = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'fake', lane: 'checkin' } });
    const ov = (await f.get('/api/strip?project=kestrel')).data, s = ov.strip;
    assert.equal(s.landed_today, 2, 'the merged deliverable and the run ruled landed');
    const ln = (await f.get('/api/lanes?project=kestrel')).data.lanes;
    assert.deepEqual([s0.running, s.running, ln.filter(l => l.st.state === 'running').map(l => l.name)], [1, 1, ['render']], 'Verdandi counts the running lanes Lanes lists: a run queued on render behind its running one hides nothing');
    assert.equal(s.parked, s0.parked + 1); assert.equal(s.questions, s0.questions); assert.equal(s.queued, s0.queued + 1);
    assert.deepEqual(s.checkin, { running: true, due: null, paused: false }, 'the one that runs now');
    // it ended an hour ago and every tick since has skipped: the time is the one the last tick left
    const due = new Date(Date.now() + 3600e3).toISOString(); record(S, { kind: 'run', ev: 'end', id: ck.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    noteSkip(S, 'no change since RUN-1', due); assert.deepEqual((await f.get('/api/strip?project=kestrel')).data.strip.checkin, { running: false, due, paused: false });
    const h = renderStatus(ov, { look: 'norn', project: 'kestrel', now: Date.parse(ov.now) });
    assert.match(h, /<span class="np tone-verd"><b>[A-Za-z]+<\/b><span><a href="\?project=kestrel&amp;tab=runs" data-tab="runs"/, 'verd links to runs');
    assert.match(h, /<span class="np tone-skuld"><b>[A-Za-z]+<\/b><span><button type="button" class="lnk" data-act="cw-panel" title="[^"]+"><b>\d+<\/b> need you<\/button>/, 'X2d: skuld\'s needs open the panel on Needs you');
    assert.ok(!h.includes('tab=inbox'), 'no link to a page of questions');
    assert.deepEqual(ov.speed, { state: 'ok', worst: null }, 'no speed breach on a fresh dashboard');
    assert.ok(!h.includes('strip-slow'));
  } finally { await f.done(); }
});

// one project stood paused, two hours past the time its gate file still held: the page of all projects said "check-in due since" that time, and "check-ins
// paused" for the ones that went on
test('the strip of all projects: a paused project has no next check-in; the check-ins are paused only when every project\'s are', async () => {
  const f = await fixture();
  try {
    const at = h => new Date(Date.now() + h * 3600e3).toISOString(), soon = at(1), ck = async p => (await f.get(`/api/strip?project=${p}`)).data.strip.checkin;
    const pause = (p, mode) => fs.writeFileSync(path.join(p.state, 'PAUSED'), JSON.stringify({ mode, by: 'owner' }));
    noteSkip(f.pa.state, 'no change since RUN-1', soon); noteSkip(f.pb.state, 'no change since RUN-1', at(-2)); pause(f.pb, 'checkins');
    assert.deepEqual(await ck('all'), { running: false, due: soon, paused: false }); assert.deepEqual(await ck('other'), { running: false, due: null, paused: true });
    pause(f.pa, 'queue'); assert.equal((await ck('all')).paused, false, 'a held queue stops no check-in');
    pause(f.pa, 'all'); assert.deepEqual(await ck('all'), { running: false, due: null, paused: true });
  } finally { await f.done(); }
});

// a PC was restarted under a check-in and no tick has looked at it since: its record says running, its heartbeat is three hours old. The header said
// "check-in running" for as long as no tick came, which hid that none came
test('the strip: a check-in runs only with a fresh heartbeat; one that died leaves the time of the next', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, old = new Date(Date.now() - 3 * 3600e3), due = new Date(Date.now() - 2 * 3600e3).toISOString(), ck = async () => (await f.get('/api/strip?project=kestrel')).data.strip.checkin;
    const { id } = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'fake', lane: 'checkin' } }, { now: () => old }), hb = path.join(S, 'hb', `${id}.hb`);
    noteSkip(S, 'no change since RUN-1', due); fs.writeFileSync(hb, '{}'); fs.utimesSync(hb, old, old);
    assert.deepEqual(await ck(), { running: false, due, paused: false });
    fs.utimesSync(hb, new Date(), new Date()); assert.equal((await ck()).running, true, 'a beat a moment ago: it runs');
    fs.unlinkSync(hb); assert.equal((await ck()).running, false, 'no heartbeat at all, and it started hours ago');
  } finally { await f.done(); }
});

test('the strip\'s check-in: running, the latest time of the next one, a time that has passed, not known, paused', () => {
  const now = Date.parse('2030-01-10T12:00:00Z'), says = (checkin, more = {}) => ['norn', 'classic'].map(look => renderStatus({ running: 0, checkin, ...more }, { look, project: 'kestrel', now }).replace(/<[^>]+>/g, '')), all = (hs, re) => { for (const h of hs) assert.match(h, re); };
  all(says({ running: false, due: '2030-01-10T13:30:00Z' }), /next check-in by \d\d:\d\d/);
  all(says({ running: false, due: '2030-01-10T11:30:00Z' }), /check-in due since \d\d:\d\d/);
  for (const h of says({ running: false, due: '2030-01-10T11:30:00Z' })) assert.doesNotMatch(h, /next check-in/, 'a time that has passed is not the next');
  all(says({ running: true, due: '2030-01-10T11:30:00Z' }), /check-in running/);
  all(says({ running: false, due: null }), /next check-in: not known yet/);
  all(says({ running: false, due: null, paused: true }), /check-ins paused/);
  all(says({ running: false, due: '2030-01-10T13:30:00Z', paused: false }, { pause: { checkins: true } }), /next check-in by/);   // all projects, one of them paused
});

// the answer of an idle project stays the same for hours and an answer that stays the same repaints nothing: a page left open read "next check-in by
// 17:05" at 19:00
test('an open page says "check-in due since" once the time has passed, with no new answer; a second in which no word changes draws nothing', () => {
  const T = Date.parse('2030-01-10T12:00:00Z'), drawn = [], strip = stripPainter(h => drawn.push(h.replace(/<[^>]+>/g, '').match(/next check-in by|check-in due since|check-in running/)?.[0] ?? h));
  const ov = { running: 0, projects: ['kestrel'], checkin: { running: false, due: '2030-01-10T12:00:30Z' } }, ctx = { look: 'classic', project: 'kestrel' };
  strip.paint(ov, ctx, T); for (let s = 1; s <= 90; s++) strip.tick(T + s * 1000);
  assert.deepEqual(drawn, ['next check-in by', 'check-in due since']);
  strip.paint({ ...ov, checkin: { running: true, due: null } }, ctx, T + 91000); strip.tick(T + 92000);
  assert.deepEqual(drawn.slice(2), ['check-in running'], 'a new answer is drawn at once');
  strip.paint(null, { look: 'classic', project: null }, T + 93000); strip.tick(T + 94000);
  assert.deepEqual(drawn.slice(3), ['<div class="sstrip" id="status-strip" hidden></div>'], 'no project: no strip');
});

test('the browser: the page\'s clock draws the strip again, with no request', { skip: skipWhy, timeout: 120000 }, async () => {
  const f = await fixture(); let pg;
  try {
    noteSkip(f.pa.state, 'no change since RUN-1', new Date(Date.now() + 1800e3).toISOString());
    pg = await openPage([1440, 900]); await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    const says = re => `${re}.test(document.querySelector('#status-strip').textContent)`;
    assert.ok(await pg.until(says('/next check-in by/'), 30000));
    await pg.ev(`(() => { const now = Date.now.bind(Date); Date.now = () => now() + 3600e3; window.fetch = () => new Promise(() => {}); return true; })()`);   // an hour later, and nothing answers any more
    assert.ok(await pg.until(says('/check-in due since/'), 15000));
  } finally { await pg?.close(); await f.done(); }
});

// the shell's own lines run over fakes, with no browser: cut(a, z) = index.html from a to the first z after it
const SHELL = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'index.html'), 'utf8'), cut = (a, z) => SHELL.slice(SHELL.indexOf(a), SHELL.indexOf(z, SHELL.indexOf(a)) + z.length);
// keyed(), typing() and dayTurn, the one paint when this PC's day changes. after(ms, key): the clock goes on, a key is pressed then or not, and the page's clock
// beats -> what it painted
function shellDay({ box = null, words = false, dirty = false } = {}) {
  let clock = Date.parse('2026-12-23T12:00:00Z'), painted = []; const S = { setDirty: dirty }, put = x => () => { painted.push(x); };
  const turn = vm.runInNewContext([cut('const keyed =', '};'), cut('function dayTurn()', '\n}'), 'dayTurn'].join('\n'), { S, document: { activeElement: box }, unsaved: () => words, sched: { poke: k => painted.push(k) },
    cwin: { feedPoke: put("the window's feed"), inboxPoke: put('its panel') }, chatView: { day: put('its thread') }, Date: class extends Date { static now() { return clock; } } });
  return { after(ms, key = false) { clock += ms; if (key) S.keyAt = clock; painted = []; turn(); return painted; } };
}
const NEXT_DAY = 36 * 3600e3, DAY_PAINT = ['all', 'rec', "the window's feed", 'its panel', 'its thread'];

// "RULED FOR YOU TODAY DEC-575 ..." stood in the window the next morning, and "session open again since 20:07" in its thread: the page and the strip alone were painted
test('the day changes: the page, its strip and the controller window (its feed, its panel, its thread) are painted, once', () => {
  const p = shellDay();
  assert.deepEqual([p.after(0), p.after(1000), p.after(NEXT_DAY), p.after(1000)], [[], [], DAY_PAINT, []]);
});

// the chat box keeps the cursor after a send, so the Ledger of a page left open overnight still said "19:45 | 15:36" at 07:31: times of the day before
test('the paint of a new day waits for a key pressed a moment ago and for words nobody saved, not for a cursor left in an empty box', () => {
  const box = { matches: () => true }, next = o => { const p = shellDay(o); p.after(0); return p; };
  assert.deepEqual(next({ box }).after(NEXT_DAY), DAY_PAINT);
  const p = next({ box }); assert.deepEqual([p.after(NEXT_DAY, true), p.after(3999), p.after(1)], [[], [], DAY_PAINT], 'four seconds after the last key');
  assert.deepEqual([next({ words: true }).after(NEXT_DAY), next({ dirty: true }).after(NEXT_DAY)], [[], []], 'words in a box, a changed setting');
});

// a pause changes no read of the page, so nothing paints it again, and a page can come before its strip: Slop said "the next tick starts the fixer" under "Pause everything"
test('Pause everything begins and ends: each strip answer words "the next tick" on the open page', async t => {
  t.after(() => setPauses([]));
  const words = { dataset: { nextTick: 'kestrel' }, textContent: 'the next tick' }, none = { setAttribute() {} }, does = 'pauseWords paintWorkers statusLine needsCount pausePaint reachPaint paintStrip paintNav paintStripCards renderVersion pageTitle look needsMark setHomeNames setModelAliases';
  const header = vm.runInNewContext(`${cut('async function header(', '\n}')}\nheader`, { ...Object.fromEntries(does.split(' ').map(k => [k, () => {}])), S: { project: 'kestrel' }, $: () => none, cwin: { count() {} }, setPauses,
    document: { querySelectorAll: s => (s === '[data-next-tick]' ? [words] : []) } });
  const said = async pause => { await header(async () => ({ headcount: { norn: { projects: [{ project: 'kestrel', pause }] } } })); return words.textContent; };
  assert.deepEqual([await said('all'), await said('checkins'), await said(null)], ['the first tick after the pause', 'the next tick', 'the next tick']);
});

// a time of the day is printed without its day, and a page whose reads all answer 304 is not painted again: past midnight yesterday's "19:01" read as today's
test('the browser: a page left open over midnight is painted once more, not over words nobody saved', { skip: skipWhy, timeout: 120000 }, async () => {
  const f = await fixture(); let pg;
  try {
    const made = loadState(f.pa.state).items['DEC-1'].created, page = 'document.querySelector("#main").textContent', next = Date.now() + 864e5;
    pg = await openPage([1440, 900]);
    // two answers paint the page by themselves, whatever a box holds and with the clock of then, and on a slow runner each has come within the 2.5 s watched: the server's stream
    // (its hello, the end of a first scan) and the keys of the links, which the first paint asks for. Neither comes here
    await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.EventSource = class { addEventListener() {} close() {} };
      { const real = window.fetch; window.fetch = (u, ...a) => (String(u).includes('/api/prose?') ? new Promise(() => {}) : real(u, ...a)); }` });
    await pg.go(`${f.url}/?project=kestrel&tab=records`);
    const was = await pg.ev(page); assert.ok(was.includes(fmtTime(made)), was.slice(0, 400));
    await pg.ev(`(() => { const box = document.body.appendChild(document.createElement('textarea')); box.id = 'hand'; box.value = 'half a thought'; box.focus(); const now = Date.now.bind(Date); Date.now = () => now() + 864e5; return true; })()`);   // a day later, words in a box
    await new Promise(r => setTimeout(r, 2500));   // two beats of the page's clock
    assert.equal(await pg.ev(page), was, 'not over words nobody saved');
    await pg.ev(`document.querySelector('#hand').value = ''`);   // the cursor stays in the box
    assert.ok(await pg.until(`${page}.includes(${JSON.stringify(fmtTime(made, next))})`, 15000));
  } finally { await pg?.close(); await f.done(); }
});

// dash-speed S2: an open speed breach puts "slow: <route> <value> (budget <limit>)" in the strip; X2d: it opens the panel on Needs you
// with the speed card marked (both looks)
const SLOW = { state: 'slow', worst: { budget: '/api/lanes p95_ms', route: '/api/lanes', value: 2300, limit: 200, unit: 'ms', since: '2026-12-01T14:05:00Z' } };
test('the strip says slow: the worst open speed breach, its value and its budget', () => {
  for (const look of ['norn', 'classic']) {
    const h = renderStatus({ running: 0, speed: SLOW }, { look, project: 'kestrel' });
    assert.match(h, /<button type="button" class="lnk" data-act="cw-panel" data-id="inbox-speed" id="strip-slow"[^>]*>slow: <b>lanes<\/b> 2\.3 s \(budget 0\.2 s\)<\/button>/, look);
    assert.ok(!h.includes('tab=inbox'), `${look}: no link to a page of questions`);
  }
  const loop = renderStatus({ running: 0, speed: { state: 'slow', worst: { budget: 'loop_max_ms', route: null, value: 331.4, limit: 250, unit: 'ms' } } }, { project: 'kestrel' });
  assert.ok(!renderStatus({ running: 0, speed: { state: 'ok', worst: null } }, { project: 'kestrel' }).includes('strip-slow'), 'ok: no slow word');
  assert.match(loop, /slow: <b>loop max ms<\/b> 331 ms \(budget 250 ms\)/, 'under 1 s: ms, never "0.3 s (budget 0.3 s)"');
});

// dash-speed S11a (RM-b-82, DEC-b-387): the stream's `derived` names its parts and the strip is keyed only by what it reads - a quiet
// Lanes page refetched 12 of 16 tabs and the strip at the 15 s cap of one coarse event
test('S11a keys: an account change refetches Spend, not Lanes nor the strip; a collide or mail rec names no strip; one key per part', () => {
  const acct = keysOf('derived', { project: 'kestrel', ts: '2026-12-06T10:00:00Z', parts: ['account'] });
  assert.deepEqual(refetchFor('lanes', acct), { strip: false, page: false }, 'Lanes reads no account usage');
  assert.deepEqual(refetchFor('spend', acct), { strip: false, page: true }, 'Spend shows it');
  for (const file of ['collide', 'mail', 'guard']) assert.equal(keysOf('rec', { file }).includes('strip'), false, `${file}: the strip reads no ${file}.jsonl`);
  assert.deepEqual(keysOf('derived', { parts: ['ledger', 'docs'] }), ['ledger', 'docs'], 'one key per part, no strip for parts it does not read');
  assert.deepEqual(keysOf('derived', { parts: ['reading'] }), ['strip', 'reading'], 'the usage reading is the strip\'s');
  assert.deepEqual(refetchFor('docs', keysOf('derived', { parts: ['ledger', 'account', 'dlv', 'plan', 'branches', 'roadmap', 'guard'] })).page, false, 'Docs reads none of the churning parts');
});

// what S11a's strip keys claim, checked on the server: a record of every file outside STRIP_FILES changes no field of /api/strip but its clock
test('S11a: an append to a record file the strip does not read leaves /api/strip equal apart from now', async () => {
  const f = await fixture();
  try {
    // the strip's one clock stamp: now (the headcount carries none since dash-speed S11)
    const S = f.pa.state, strip = async () => { const d = (await f.get('/api/strip?project=kestrel')).data; delete d.now; return d; };
    await strip(); const s0 = await strip();
    const by = { mail: () => record(S, { kind: 'mail', ev: 'create', by: 'controller', data: { from: roleAddr('controller', S), to: 'lane:render', subject: 'tests', body: 'look at the tests' } }),
      collide: () => record(S, { kind: 'collision', ev: 'open', by: 'tick', data: { key: 'territory/warn:render>gen', kind: 'territory', a: { lane: 'render' }, b: { lane: 'gen' }, files: ['x.mjs'], files_n: 1, why: 'same file' } }),
      guard: () => record(S, { kind: 'guard', ev: 'create', by: 'launcher', data: { run: 'RUN-1', cls: 'runaway', why: 'ratio' } }),
      waivers: () => record(S, { kind: 'waiver', ev: 'create', by: 'owner', data: { rule: 'K2', scope: 'x.mjs', why: 'test' } }),
      instructions: () => record(S, { kind: 'confirm', ev: 'create', by: 'owner', data: { file: 'CLAUDE.md', anchor: 'p0123abcd' } }) };
    const outside = [...new Set(Object.values(KINDS).map(k => k.file || 'records'))].filter(x => !STRIP_FILES.includes(x));
    assert.deepEqual(Object.keys(by).sort(), outside.sort(), 'every record file outside the strip\'s keys is appended here');
    for (const x of outside) { by[x](); assert.deepEqual(await strip(), s0, `${x}.jsonl: the strip does not read it`); }
  } finally { await f.done(); }
});

// the strip in a real browser: both looks x both grounds at phone width (390 px, no sideways scroll, every part on screen and
// keyboard reachable), a tap opens its page; screenshots of each + one at desktop width go to a temp dir (named in the diagnostics)
test('the status strip fits a phone in both looks and grounds, and each link is reachable', async t => {
  if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
  const f = await fixture(), shots = mkTmp('meta-strip-shots-');
  const shot = async (pg, name) => { const r = await pg.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64')); t.diagnostic(`screenshot ${path.join(shots, name)}`); };
  try {
    for (const look of ['norn', 'classic']) for (const theme of ['dark', 'light']) {
      const pg = await openPage([390, 844]);
      try {
        await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=${theme}`);
        assert.ok(await pg.until(`document.querySelector('#status-strip a')`, 60000), `${look}/${theme}: the strip shows`);
        assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `${look}/${theme}: no sideways scroll on a phone`);
        assert.ok(await pg.ev(`(r => r.width === 0 || (r.left >= 0 && r.right <= 390))(document.querySelector('#nver').getBoundingClientRect())`), `${look}/${theme}: the version hides or fits`);
        assert.equal(await pg.ev(`document.querySelectorAll('#status-strip a[href]').length`), 1, 'one real link: running -> Runs (need you opens the panel, X2d)');
        assert.ok(await pg.ev(`[...document.querySelectorAll('#status-strip a, #status-strip button')].every(a => { const r = a.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0 && r.height > 0; })`), `${look}/${theme}: every part on screen`);
        assert.ok(await pg.ev(`[...document.querySelectorAll('#status-strip a, #status-strip button')].every(a => { a.focus(); return document.activeElement === a; })`), 'every part takes keyboard focus');
        await shot(pg, `strip-${look}-${theme}-390.png`);
        if (look === 'norn' && theme === 'dark') {
          await pg.ev(`document.querySelector('#status-strip [data-act=cw-panel]').click()`);
          assert.ok(await pg.until(`document.querySelector('#cwin .cw-inbox')?.hidden === false && document.querySelector('#cwin [data-cwv=needs]')?.getAttribute('aria-pressed') === 'true'`, 30000), 'X2d: the needs-you count opens the panel on Needs you');
          assert.equal(await pg.ev(`new URLSearchParams(location.search).get('tab')`), 'lanes', 'the page stays');
        }
      } finally { await pg.close(); }
    }
    const pg = await openPage([1440, 900]);
    try {
      await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=norn&theme=dark`);
      assert.ok(await pg.until(`document.querySelector('#status-strip a')`, 60000));
      // norn-version S1: v<version> small at the top right, right of the cog, inside the page; no sideways scroll
      assert.ok(await pg.until(`document.querySelector('#nver:not([hidden])')`, 30000), 'the version shows at 1440 px');
      assert.equal(await pg.ev(`document.querySelector('#nver').textContent`), 'v' + nornVersion().version);
      assert.ok(await pg.ev(`(c => (v => v.left >= c.right && v.right <= 1440 && v.width > 0 && v.top < c.bottom)(document.querySelector('#nver').getBoundingClientRect()))(document.querySelector('#tab-settings').getBoundingClientRect())`), 'right of the cog, on its row');
      // a desktop Chrome on Linux shows a vertical scrollbar (the page is taller than 900 px): the client width, not 1440, is the bound
      assert.ok(await pg.ev('(e => e.scrollWidth <= e.clientWidth)(document.documentElement)'), 'no sideways scroll at 1440 px');
      await shot(pg, 'strip-norn-dark-1440.png');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

// dash-speed S2 at phone width: an open breach (read back from dash-speed.jsonl after a restart) puts the slow word in the strip;
// it wraps inside the strip, no sideways scroll, in both looks
test('the strip\'s slow word wraps on a phone with no sideways scroll', async t => {
  if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
  const f = await fixture();
  try {
    // slow-now S1: a breach a budget row measures comes back from the file not over now (no judged window yet), so the seed is an
    // event breach (over while open; what the daily bench found is not) with a time on the same route: the strip draws the same word, "slow: lanes 2.3 s (budget 0.2 s)"
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), JSON.stringify({ ev: 'open', at: new Date().toISOString(), ...SLOW.worst, budget: 'parity', since: new Date().toISOString() }) + '\n');
    await f.restart();
    for (const look of ['norn', 'classic']) {
      const pg = await openPage([390, 844]);
      try {
        await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=${look}`);
        assert.ok(await pg.until(`document.querySelector('#strip-slow')`, 60000), `${look}: the slow word shows`);
        assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `${look}: no sideways scroll on a phone`);
        assert.ok(await pg.ev(`(r => r.left >= 0 && r.right <= 390 && r.width > 0)(document.querySelector('#strip-slow').getBoundingClientRect())`), `${look}: the slow word is on screen`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// header-agents S2 (SPEC-header-agents section 9): /api/strip's `headcount` - the one count (headcount.mjs) over this home's runs of
// every registered project and each other home's copy, with that home's heartbeat, the last fetch and its published caps; the outside
// sessions as numbers or a reason. The page's project never narrows it.
const PROCS = async () => [{ pid: process.pid, ppid: 0, name: 'node.exe', cmd: 'node' }, { pid: 7, ppid: 1, name: 'claude.exe', cmd: 'claude' }, { pid: 8, ppid: 1, name: 'codex.exe', cmd: 'codex' }];
const until = async (fn, ms = 15000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const x = await fn(); if (x) return x; await new Promise(r => setTimeout(r, 50)); } return null; };
const headOf = async f => (await f.get('/api/strip?project=kestrel')).data.headcount;
test('headcount: every project whatever the page shows; the other home from its copy with heartbeat, fetch and caps; unsynced; outside counted', async () => {
  const f = await fixture({ synced: true, dash: { listProcs: PROCS } });
  try {
    const S = f.pa.state, O = f.pb.state, hb = ago => new Date(Math.floor((Date.now() - ago) / 300e3) * 300e3).toISOString().replace(/\.\d{3}Z$/, 'Z');
    record(O, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x', stage: 'MERGE' } });
    record(O, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'codex', executor: 'codex-astra', lane: 'y' } });
    record(O, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'z', not_before: '2099-01-01T00:00:00Z' } });
    fs.writeFileSync(path.join(S, 'hb', '.sweep'), '2026-12-01T00:00:00Z');   // the supervisor's stamp is no heartbeat: it must not sink the sample
    const t0 = hb(0);
    fs.writeFileSync(path.join(S, 'homes', 'b', 'seen.json'), JSON.stringify({ polled_at: t0, held: {} }) + '\n');
    fs.writeFileSync(path.join(S, 'homes', 'b', 'caps.json'), JSON.stringify({ at: t0, home: 'b', project: 'kestrel', max_claude_workers: 8, merge_workers: 1, max_codex: 2, accounts: {}, reserve: 0, ceiling: 8 }) + '\n');
    fs.mkdirSync(f.ledgerDir, { recursive: true }); fs.writeFileSync(path.join(f.ledgerDir, 'sync-fetch.json'), JSON.stringify({ fetched_at: t0, fetch_error: null }));
    const ov = (await f.get('/api/strip?project=kestrel')).data, h = ov.headcount;
    assert.deepEqual(Object.keys(h), ['me', 'norn', 'homes', 'unsynced', 'outside'], 'no clock (dash-speed S11): the strip repeats as 304');
    assert.deepEqual(h.me, { home: 'a', name: null }, 'header-agents S8: this home, the name on the Workers box row of its own');
    assert.deepEqual(ov.projects, ['kestrel'], 'the page shows one project');
    assert.deepEqual([h.norn.workers, h.norn.merge, h.norn.codex], [{ n: 0, cap: 2 }, { n: 1, cap: 1 }, { n: 2, cap: 5 }], "other's merge and Codex run are counted on kestrel's page");
    assert.equal(ov.running, 1, "`running` stays the page's projects': every run of theirs but a check-in and a helper");
    assert.deepEqual([h.norn.queued, h.norn.held], [1, 0]);
    assert.deepEqual(h.norn.own, [], 'max_sol / max_astra are Codex sub-caps, no executor of their own');
    assert.deepEqual(h.norn.projects, [
      { project: 'kestrel', workers: 0, merge: 0, codex: 1, own: 0, queued: 0, held: 0, pause: null, reserve: 0, ceiling: null, checkin: 0, helpers: 0,
        models: [{ executor: 'codex-sol', model: null, n: 1 }] },
      { project: 'other', workers: 0, merge: 1, codex: 1, own: 0, queued: 1, held: 0, pause: null, reserve: 0, ceiling: null, checkin: 0, helpers: 0,
        models: [{ executor: 'codex-astra', model: null, n: 1 }, { executor: 'fake', model: null, n: 1 }] }]);
    assert.deepEqual(h.homes, [{ home: 'b', name: null, running: { workers: 1, merge: 0, codex: 0, own: 0 }, queued: 0,
      by_project: [{ project: 'kestrel', running: { workers: 1, merge: 0, codex: 0, own: 0 }, queued: 0, max: 8, runs: [{ lane: 'b/slop', stage: null, role: 'worker', state: 'running', at: h.homes[0].by_project[0].runs[0]?.at }] }],
      polled_at: t0, fetch_error: null, stale: false, caps: { claude: 8, merge: 1, codex: 2, at: t0 } }]);
    assert.deepEqual(h.unsynced, ['other']);
    assert.ok(!('pool' in ov), 'header-agents S6: the old pool / share payload is gone (the Workers box reads headcount)');
    const out = await until(async () => { const x = (await headOf(f)).outside; return 'claude' in x ? x : null; });
    assert.ok(out, 'the sample lands though hb/ holds a file that is no JSON');
    assert.deepEqual(out, { claude: 1, codex: 1 }, 'no sample time (dash-speed S11: new each minute, the strip never repeated as 304)');
    // a pause holds the queue: held = that project's queued runs
    fs.writeFileSync(path.join(O, 'PAUSED'), 'queue\n');
    const held = (await headOf(f)).norn;
    assert.deepEqual([held.held, held.projects.map(p => p.held)], [1, [0, 1]]);
    assert.deepEqual(held.projects.map(p => p.pause), [null, 'all'], "S5: each project's effective pause mode (a hand-made PAUSED file is all)");
    // S5: a paused project with an empty queue reads paused while another is shown (the page shows other); a check-ins pause holds nothing but is said
    fs.writeFileSync(path.join(O, 'PAUSED'), JSON.stringify({ mode: 'checkins', by: 'owner', at: t0 }));
    fs.writeFileSync(path.join(S, 'PAUSED'), JSON.stringify({ mode: 'queue', by: 'owner', at: t0 }));
    const modes = (await f.get('/api/strip?project=other')).data.headcount.norn;
    assert.deepEqual(modes.projects.map(p => [p.project, p.pause, p.queued, p.held]), [['kestrel', 'queue', 0, 0], ['other', 'checkins', 1, 0]]);
    fs.writeFileSync(path.join(O, 'PAUSED'), 'queue\n'); fs.rmSync(path.join(S, 'PAUSED'));
    // the heartbeat late; no receipt at all; the fetch failed
    fs.writeFileSync(path.join(S, 'homes', 'b', 'seen.json'), JSON.stringify({ polled_at: hb(3600e3), held: {} }) + '\n');
    const late = (await headOf(f)).homes[0];
    assert.deepEqual([late.stale, late.polled_at, late.running.workers], [true, hb(3600e3), 1], 'stale: the last known counts stay');
    fs.rmSync(path.join(S, 'homes', 'b', 'seen.json'));
    const older = (await headOf(f)).homes[0];
    assert.deepEqual([older.stale, older.polled_at], [false, null], 'no receipt (an older Norn there): unknown, not stale');
    fs.writeFileSync(path.join(f.ledgerDir, 'sync-fetch.json'), JSON.stringify({ fetched_at: t0, fetch_error: 'gh: timeout' }));
    const failed = (await headOf(f)).homes[0];
    assert.deepEqual([failed.stale, failed.fetch_error, failed.running.workers], [true, 'gh: timeout', 1]);
  } finally { await f.done(); }
});

test('headcount.outside is never a bare null: the listing off in a test, not sampled yet, a failed sample with its error, an empty listing', async () => {
  const f = await fixture();
  try {
    const h = await headOf(f);
    assert.deepEqual(h.outside, { unknown: 'process listing is off in a test' });
    assert.deepEqual([h.homes, h.unsynced], [[], ['kestrel', 'other']], 'a solo Norn: no other home, nothing synced');
  } finally { await f.done(); }
  // dash-speed S13: the refresher takes the listing from the dashboard's start (no request starts it), so the listing is held open
  // until "not sampled yet" was read: a 300 ms timer raced the fixture's own start on a busy machine
  let fail; const held = new Promise(r => { fail = r; });
  const g = await fixture({ dash: { listProcs: async () => { await held; throw new Error('boom'); } } });
  try {
    assert.deepEqual((await headOf(g)).outside, { unknown: 'not sampled yet' });
    fail();
    const bad = await until(async () => { const x = (await headOf(g)).outside; return x.unknown !== 'not sampled yet' ? x : null; });
    assert.deepEqual(bad, { unknown: 'the sample failed: boom' });
  } finally { await g.done(); }
  const e = await fixture({ dash: { listProcs: async () => [] } });
  try {
    const none = await until(async () => { const x = (await headOf(e)).outside; return x.unknown !== 'not sampled yet' ? x : null; });
    assert.equal(none?.unknown, 'the sample failed: the process listing came back empty', 'a listing that failed is no counted zero');
  } finally { await e.done(); }
});

// norn-version S1: /api/strip's `version` is the code the dashboard runs (read at its start), the checkout's HEAD read once per
// interval off the request path; a newer HEAD on disk is `update` ("restart to run <sha>") until a restart reads it
const gitT = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
test('the strip carries the running version; a newer checkout on disk is marked update with its sha', async () => {
  const d = mkTmp('meta-strip-ver-'); fs.mkdirSync(path.join(d, 'engine')); fs.writeFileSync(path.join(d, 'engine', 'VERSION'), '0.7.0\n');
  gitT(d, 'init', '-q'); gitT(d, 'add', '-A'); gitT(d, 'commit', '-qm', 'one');
  const sha = gitT(d, 'log', '-1', '--format=%h'), date = gitT(d, 'log', '-1', '--format=%cd', '--date=short');
  const f = await fixture({ dash: { nornRoot: d, versionEveryMs: 50 } });
  try {
    const verOf = async () => (await f.get('/api/strip?project=kestrel')).data.version;
    await new Promise(r => setTimeout(r, 200));
    assert.deepEqual(await verOf(), { version: '0.7.0', sha, date, update: null }, 'the disk at the running sha: no update');
    fs.writeFileSync(path.join(d, 'engine', 'VERSION'), '0.8.0\n'); gitT(d, 'commit', '-qam', 'two');
    const now = gitT(d, 'log', '-1', '--format=%h'), v = await until(async () => { const x = await verOf(); return x.update ? x : null; });
    assert.deepEqual(v, { version: '0.7.0', sha, date, update: now }, 'still the running code; the update names the new sha');
    const h = renderVersion(v);
    assert.equal(h, `<span id="nver" class="nver" title="norn 0.7.0 (${sha}, ${date})">v0.7.0<span class="nup" title="restart to run ${now}">update</span></span>`);
    assert.ok(!renderVersion({ ...v, update: null }).includes('nup'));
    assert.equal(renderVersion(null), '<span id="nver" class="nver" hidden></span>', 'not come yet: hidden');
    assert.match(renderVersion({ version: '0.7.0', sha: null, date: null, update: null }), /title="norn 0\.7\.0 \(no git\)"/);
  } finally { await f.done(); }
});
