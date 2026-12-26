// The Slop page: its three views from what Norn has stored (lib/slop/view.mjs), the parts of GET /api/slop, the chop's three buttons (POST /api/slop/chop: the
// command `norn slop chop` in a child, a stand-in here), and the header part, which carries the warnings that other pages show in place (lib/pagechips.mjs).
// The rule table: slop-ruleset.test; the picking of a chop: chop.test; the limit in the queue: growth-limit.test. Sandbox only (the shared dashboard fixture).
// reads: engine/dash/routes/slop.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pageChips, openRefusals } from '../engine/lib/pagechips.mjs';
import { weeksOf, growthView, structureOf, chopsView } from '../engine/lib/slop/view.mjs';
import { writeGrowth } from '../engine/lib/slop/growth.mjs';
import { record } from '../engine/lib/records.mjs';
import { refusalsFile, withRefusals } from '../engine/lib/scope.mjs';
import { advisory, placeOf } from '../engine/lib/advisory.mjs';
import { renderTab, loadTab, healthStates } from '../engine/dash/ui.mjs';
import { MORE, renderMore } from '../engine/dash/shell.mjs';
import { acts } from '../engine/dash/pages/slop-acts.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

process.env.TZ = 'UTC';   // the page prints the reader's own days: pin the zone these expectations are written in
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const page = (sub, part, o = {}) => renderTab('slop', { project: 'kestrel', slop: true, sub, [sub]: part, ...o }, { project: 'kestrel' });
const LIMIT = { slop: { growth_per_week: 3000, chops_per_week: 3 } };
const pt = (day, code_net, branch = 'norn/x') => ({ day, code_net, branch, sha: day });
const reading = (net, landings = []) => ({ since: '2026-12-19', day: '2026-12-25', net, landings });
const OVER = reading(4200, [{ day: '2026-12-20', net: 900, subject: 'Merge pull request #41 from owner/norn/small' }, { day: '2026-12-21', net: 3600, subject: 'Merge pull request #42 from owner/norn/big' }, { day: '2026-12-22', net: 0, subject: 'docs' }, { day: '2026-12-23', net: -300, subject: 'a hand commit' }]);

// ---------- Growth ----------
test('week by week: this week as the limit reads it, the ones before from the stored landings; a week that began before the first stored day is left out', () => {
  const pts = [pt('2026-12-04', 70), pt('2026-12-05', 100), pt('2026-12-11', -40), pt('2026-12-12', 500), pt('2026-12-18', 7), pt('2026-12-19', 9999)];
  assert.deepEqual(weeksOf(reading(4200), pts), [{ from: '2026-12-05', to: '2026-12-11', net: 60 }, { from: '2026-12-12', to: '2026-12-18', net: 507 }, { from: '2026-12-19', to: '2026-12-25', net: 4200 }]);
  assert.deepEqual(weeksOf(reading(5), []), [{ from: '2026-12-19', to: '2026-12-25', net: 5 }], 'nothing stored yet: this week alone');
  assert.equal(weeksOf(reading(5), [pt('2026-01-01', 1)]).length, 12, 'twelve weeks at most');
});

test('Growth: over the limit it says by how much, what moved it and which runs wait; under it the room; with no limit how to set one', () => {
  const g = growthView(OVER, LIMIT, [pt('2026-12-12', 500)]), over = page('growth', { ...g, held: [{ id: 'RUN-7', label: 'panels S2' }], structure: null });
  assert.deepEqual([g.n, g.moved.map(l => l.net)], [4, [3600, 900, -300]], 'the biggest first, a landing that changed no code is none');
  assert.match(text(over), /lines of code main gained, 12-19 to 12-25[^]*\+4,200 of 3,000 1,200 over the limit change the limit New code waits until there is room\. Repairs, chops and work that has begun go on\. 1 run waiting for room RUN-7 panels S2/);
  assert.match(text(over), /What moved it most 4 landings in all \+3,600 #42 norn\/big 12-21 \+900 #41 norn\/small 12-20 -300 a hand commit 12-23/, 'GitHub\'s merge subject as its number and branch');
  assert.match(over, /data-act="open-setting" data-setting="policy\.slop\.growth_per_week"/);
  assert.match(text(over), /Week by week lines of code main gained · the mark is the limit 12-19 to 12-25 \+4,200 · over 12-12 to 12-18 \+500/);
  const none = held => text(page('growth', { ...g, held, structure: null }));
  assert.match(none([]), /No queued run waits for it now\./); assert.match(none(null), /Which runs wait is not known yet: the queue is being read\./);
  const under = text(page('growth', { ...growthView(reading(1200), LIMIT, []), held: [], structure: null }));
  assert.match(under, /\+1,200 of 3,000 room for 1,800/); assert.doesNotMatch(under, /waiting for room|New code waits|Week by week/); assert.match(under, /No landing changed the code in these days\./);
  const free = page('growth', { ...growthView(OVER, {}, []), held: [], structure: null });
  assert.match(text(free), /\+4,200 No limit is set, so nothing holds new code back\. Set a limit/); assert.doesNotMatch(free, /class="wmeter|over the limit/);
  assert.match(text(page('growth', { ...growthView(null, LIMIT, []), held: [], structure: null })), /Main is not counted yet: the next tick does it\./);
  assert.match(text(page('growth', { ...growthView(reading(-800), LIMIT, []), held: [], structure: null })), /-800 of 3,000 room for 3,800/, 'code taken out makes room');
});

const structDays = () => ({ '2026-11-15': { loc: {} }, '2026-11-16': { loc: {}, structure: { sha: 'a', functions: 6387, over: { complexity: 200, lines: 30, depth: 20, params: 9 }, over_any: 222, excess: 6350, files_over: [{ file: 'engine/norn.mjs', lines: 2337 }], tests_per_code: 1.05 } },
  '2026-12-06': { loc: {}, structure: { sha: 'b', functions: 16974, over: { complexity: 443, lines: 49, depth: 35, params: 14 }, over_any: 488, excess: 11268, files_over: [{ file: 'engine/dash/routes/runs.mjs', lines: 1681 }], tests_per_code: 1.14 } } });
test('RM-42 S2: Growth carries the structure series as one chart, one line a cap, and the last day in numbers; a project with no JavaScript function says so', () => {
  const S = structureOf(structDays()), of = structure => page('growth', { ...growthView(reading(5), LIMIT, []), held: [], structure });
  assert.deepEqual(S.days, ['2026-11-16', '2026-12-06'], 'only the days with a structure point');
  assert.deepEqual(S.series.map(s => [s.key, s.points.map(p => p.y)]), [['st-over_any', [222, 488]], ['st-complexity', [200, 443]], ['st-lines', [30, 49]], ['st-depth', [20, 35]], ['st-params', [9, 14]]]);
  assert.match(of(S), /id="slop-structure"[^]*id="slop-structure-now">2026-12-06: 488 of 16,974 functions over a cap · summed excess 11,268 · files over 1,500 code lines: <span class="mono">routes\/runs\.mjs<\/span> 1,681 · test lines per code line 1\.14 \(non-blank lines\)</);
  assert.equal(structureOf({ '2026-11-15': { loc: {} } }), null); assert.match(of(null), /No point yet: the next daily report stores one\./);
  assert.match(of({ error: 'Unexpected token' }), /could not be read: Unexpected token/);
  const zero = { functions: 0, over: { complexity: 0, lines: 0, depth: 0, params: 0 }, over_any: 0, excess: 0, files_over: [], tests_per_code: 1.47 };
  assert.equal(structureOf({ ...structDays(), '2026-11-14': { structure: zero } }).days[0], '2026-11-16', 'a day that measured no function is no point of the line');
  const none = of(structureOf({ '2026-11-15': { structure: zero }, '2026-11-16': { loc: { totals: { code: 70896, tests: 104187 } }, structure: null } }));
  assert.match(none, /Not measured: this counts the functions of JavaScript code files, and this project has none\. Test lines per code line on 2026-11-16: 1\.47 \(non-blank lines\)\./); assert.doesNotMatch(none, /id="slop-structure"|id="slop-structure-now"/);
});

// ---------- Chops ----------
const NOW = Date.parse('2026-12-25T12:00:00Z'), at = d => `2026-12-${d}T08:00:00Z`;
const target = { kind: 'copies', key: 'start git', words: 'git is started directly from 57 places in 38 files' };
const world = (...items) => ({ items: Object.fromEntries(items.map(i => [i.id, i])), dlvs: [], home: null, now: NOW });
const chop = (chops, o = {}) => chopsView({ next: null, started: [], skipped: [], ...chops }, o.pol ?? LIMIT, { world: o.world ?? world(), lanes: o.lanes ?? [], points: o.points ?? [] });
test('the next chop: not looked for yet, none found, or the target with Start, Skip and Look again; what could not look says so', () => {
  const none = page('chops', chop({})); assert.match(text(none), /Next chop up to 3 in 7 days start by themselves[^]*Norn has not looked for one yet: the next daily report does\. Look now/); assert.doesNotMatch(none, /slop-chops-card/);
  assert.match(text(page('chops', chop({ next: { at: at(24), target: null, why: ['copies: the code graph has no answer yet'] } }))), /none found at the look of 2026-12-24\. Look again Not looked at: copies: the code graph has no answer yet/);
  const html = page('chops', chop({ next: { at: at(24), target, why: [] } }));
  assert.match(text(html), /Same job in many places git is started directly from 57 places in 38 files It starts by itself with the next daily report\. Start now Skip Look again/);
  for (const act of ['start', 'skip']) assert.match(html, new RegExp(`data-act="slop-chop" data-do="${act}" data-target="start git"`)); assert.match(html, /data-act="slop-chop" data-do="find">/, 'a look has no target');
  assert.match(text(page('chops', chop({ next: { at: at(24), target, why: [], refused: 'no model is set for the class' } }))), /not started no model is set for the class/);
  assert.match(text(page('chops', chop({ next: { at: at(24), target, why: [] } }, { pol: {} }))), /Next chop none starts by itself[^]*It waits:/);
  const doing = page('chops', { ...chop({ next: { at: at(24), target, why: [] } }), acting: 'start' });
  assert.match(text(doing), /starting \.\.\. Skip Look again/, 'an act under way'); assert.equal(doing.match(/data-act="slop-chop"[^>]* disabled>/g).length, 3, 'no second one meanwhile');
});

test('one chop at a time: while one is on its way there is no Start; each one says what became of it, and the lines it took out', () => {
  const start = { ev: 'start', at: at(20), by: 'tick', lane: 'chop-a', run: 'RUN-1', kind: 'never', key: 'lib/dead.mjs', words: '`lib/dead.mjs` has never run' };
  const lane = { id: 'L:chop-a', kind: 'lane', state: 'active', created: at(20), updated: at(20), data: { branch: 'norn/chop-a' }, history: [] };
  const run = (state, end) => ({ id: 'RUN-1', kind: 'run', state, created: at(20), updated: at(20), data: { lane: 'chop-a', executor: 'claude', kind: 'worker' }, history: [], ...(end ? { end } : {}) });
  const busy = chop({ next: { at: at(24), target, why: [] }, started: [start] }, { world: world(lane, run('running')) }), html = page('chops', busy);
  assert.equal(busy.busy, true); assert.match(text(html), /It waits: chop-a is still on its way, and chops go one at a time\. Skip Look again/); assert.doesNotMatch(html, /data-do="start"/);
  const done = chop({ started: [start], skipped: [{ ev: 'skip', at: at(21), by: 'owner', kind: 'fixes', key: 'lib/x.mjs', words: '`lib/x.mjs` needs a fix a week', why: 'a rewrite is planned' }] },
    { world: world(lane, run('exited', { outcome: 'done', summary: 'DONE: it is gone, nothing called it' })), points: [{ ...pt('2026-12-21', -240), branch: 'norn/chop-a' }, pt('2026-12-21', 900)] }), t = text(page('chops', done));
  assert.deepEqual([done.started[0].net, done.started[0].said], [-240, 'DONE: it is gone, nothing called it']);
  assert.match(t, /Chops so far 1 started · 1 skipped[^]*has never run 240 lines of code out Never runs · started 2026-12-20 · chop-a RUN-1 DONE: it is gone/);
  assert.match(t, /Skipped \(1\)[^]*needs a fix a week Keeps needing fixes · skipped 2026-12-21 by owner: a rewrite is planned/);
});

test('the page: three views, one part each, no list of findings; SloppaChoppa off leaves the Rules and says how to switch it on', async () => {
  const asked = [], get = async u => { asked.push(u); return { project: 'kestrel', slop: true, chops: chop({}) }; };
  const d = await loadTab('slop', 'kestrel', get, { sub: 'chops' });
  assert.deepEqual([asked, d.sub], [['/api/slop?project=kestrel&part=chops'], 'chops']);
  assert.equal((await loadTab('slop', 'kestrel', get, { sub: 'fix' })).sub, 'growth', 'an old link opens the first view');
  const html = renderTab('slop', d, { project: 'kestrel' });
  assert.deepEqual([...html.matchAll(/data-act="sub" data-sub="(\w+)"/g)].map(m => m[1]), ['growth', 'chops', 'rules']);
  const off = page('growth', null, { slop: false }); assert.match(off, /id="slop-off"[^]*data-setting="policy\.slop\.enabled"/); assert.doesNotMatch(off, /slop-growth-card/);
  assert.match(page('rules', { ledger: null, table: [], files: null, linters: null }, { slop: false }), /id="slop-ledger-card"/);
});

test('Slop is one of the Health pages; its dot is red over the limit, green under it, and not known with no limit or no count', () => {
  assert.deepEqual(MORE.find(g => g[0] === 'Health')[1], ['spend', 'slop', 'tests', 'code', 'context']); assert.match(renderMore('slop', {}), /data-tab="slop" aria-current="page"/);
  const of = growth => healthStates({ usage: null, head: { growth, warn: { tests: null, context: null } } }).slop;
  const [over, under, ...unknown] = [{ net: 3001, limit: 3000 }, { net: 3000, limit: 3000 }, { net: 9, limit: 0 }, { net: null, limit: 3000 }].map(of);
  assert.notEqual(over, under); assert.deepEqual(unknown, [healthStates({ usage: null, head: null }).slop, healthStates({ usage: null, head: null }).slop]);
});

// ---------- the warnings other pages show in place ----------
const adv = o => advisory({ source: 'test', key: 'a-check', fix: { tier: 'flag', action: 'look' }, why: 'a finding', surface: 'x', severity: 'medium', places: [placeOf('a.md', 1)], ...o });
test('pageChips: a held branch and a refused call go to their run, an open model advice to its class; a page\'s dot asks for a warning, never a low finding', () => {
  const v = pageChips({ holds: [{ branch: 'feat/x', run: 'RUN-9', blocks: [{ rule: 'K2', msg: 'an empty catch', fp: 'f1' }] }],
    refusals: [{ run: 'RUN-2', tool: 'Write', why: 'outside the Scope' }, { run: 'RUN-2', tool: 'Write', why: 'outside the Scope' }, { run: 'RUN-3', tool: 'Bash', rule: 'PH-x', why: 'no stash', watch: true }],
    advice: { cards: [{ key: 'k1', id: 'chores', severity: 'medium', title: 'Chores on a top model' }, { key: 'k2', id: 'docs', severity: 'low', title: 'gone', decided: true }] } });
  assert.deepEqual(v.chips, [{ run: 'RUN-9', severity: 'high', why: 'K2: an empty catch' }, { run: 'RUN-2', severity: 'medium', why: 'refused Write: outside the Scope' },
    { run: 'RUN-3', severity: 'medium', why: 'would have stopped Bash (PH-x): no stash' }, { cls: 'chores', severity: 'medium', why: 'Chores on a top model' }], 'the same call refused twice is one chip, a decided card none');
  assert.deepEqual(pageChips().warn, { tests: null, context: null }, 'a view that is not there is not known, never clean');
  const warn = (a, b) => pageChips({ ins: { findings: a, rules: { advisories: b } }, tests: { advisories: { list: a } } }).warn;
  assert.deepEqual([warn([adv({ severity: 'low' })], []), warn([adv()], []), warn([], [adv({ severity: 'high' })])], [{ tests: false, context: false }, { tests: true, context: true }, { tests: false, context: true }]);
});

// owner 11-24: a scope refusal is an open finding only while its decision can still change something - its run is live, or it is its
// lane's last run and that work has not landed. The rest is history: in the run's drawer (scope.mjs refusalFeed), on no chip.
test('openRefusals: only a live run or the last unlanded run of its lane keeps its refusals open', () => {
  const run = (id, state, lane, created) => ({ id, kind: 'run', state, created, data: { lane } });
  const runs = [run('RUN-1', 'running', 'kelp', '2026-03-01T10:00:00Z'), run('RUN-2', 'exited', 'reef', '2026-03-01T10:00:00Z'),
    run('RUN-3', 'exited', 'tide', '2026-03-01T10:00:00Z'), run('RUN-4', 'exited', 'tide', '2026-03-02T10:00:00Z'),
    run('RUN-5', 'exited', 'shoal', '2026-03-01T10:00:00Z'), run('RUN-6', 'withdrawn', 'dune', '2026-03-01T10:00:00Z'),
    run('RUN-7', 'exited', 'cove', '2026-03-01T10:00:00Z'), run('RUN-8', 'withdrawn', 'cove', '2026-03-02T10:00:00Z'),
    run('RUN-9', 'exited', null, '2026-03-01T10:00:00Z'), run('RUN-10', 'running', 'tide', '2026-03-01T09:00:00Z')];
  const refs = ['RUN-1', 'RUN-2', 'RUN-3', 'RUN-4', 'RUN-5', 'RUN-6', 'RUN-7', 'RUN-9', 'RUN-10'].map(r => ({ at: '2026-03-01T11:00:00Z', run: r, tool: 'Write', target: 'x', why: 'outside' }));
  assert.deepEqual(openRefusals(refs, runs, { landed: l => l === 'shoal' }).map(r => r.run), ['RUN-1', 'RUN-2', 'RUN-4', 'RUN-7', 'RUN-10'],
    'running (RUN-1, RUN-10 though older) and the last unlanded run (RUN-2, RUN-4; RUN-7: a withdrawn later run is no later run) stay; a lane that moved on (RUN-3), landed (RUN-5), a withdrawn run (RUN-6) and an ended run with no lane (RUN-9) are history');
});

// ---------- the dashboard ----------
const jsonl = (file, ...rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, rows.map(r => (typeof r === 'string' ? r : JSON.stringify(r)) + '\n').join('')); };
const block = { rule: 'K2', level: 'BLOCK', file: 'engine/a.mjs', line: 4, msg: 'an empty catch', fp: 'fp1' };
const hold = S => { fs.mkdirSync(path.join(S, 'slop'), { recursive: true }); fs.writeFileSync(path.join(S, 'slop', 'holds.json'), JSON.stringify({ 'feat/x': { lane: 'seabed', run: 'RUN-1', base: 'a', head: 'b', at: new Date().toISOString(), blocks: [block] } })); };

test('GET /api/slop: one part a call, for one project; the header part carries the growth, his settings and the chips; a run that holds a branch says so on its row and in its drawer', { timeout: 120000 }, async () => {
  const f = await fixture({ project: { policy: { lanes: {}, ...LIMIT } } });
  try {
    const S = f.pa.state, get = (part, q = 'project=kestrel') => f.get(`/api/slop?${q}${part ? `&part=${part}` : ''}`), refusal = run => ({ at: new Date().toISOString(), run, tool: 'Write', target: 'C:/x/y.txt', why: 'outside the run' });
    for (const [q, p] of [['project=kestrel', ''], ['project=kestrel', 'fix'], ['project=kestrel', 'constructor'], ['project=all', 'header']]) assert.equal((await get(p, q)).status, 400, `${q} ${p}`);
    assert.match((await get('fix')).data.error, /part is one of header, growth, chops, rules/);
    const h0 = (await get('header')).data; assert.deepEqual([h0.slop, h0.growth, h0.chips.filter(c => c.run)], [true, { net: null, limit: 3000 }, []]); assert.deepEqual([h0.voice.popups, h0.voice.mood_furious], ['off', 100]);
    hold(S); jsonl(refusalsFile(S), refusal('RUN-1'), refusal('RUN-2')); writeGrowth(S, OVER); jsonl(path.join(S, 'slop', 'landings.jsonl'), pt('2026-12-12', 500));
    const chips = async () => (await get('header')).data.chips.filter(c => c.run).map(c => [c.run, c.severity, c.why]), refused = 'refused Write: outside the run';
    assert.deepEqual(await chips(), [['RUN-1', 'high', 'K2: an empty catch'], ['RUN-1', 'medium', refused], ['RUN-2', 'medium', refused]]);
    assert.deepEqual((await get('header')).data.growth, { net: 4200, limit: 3000 });
    const G = (await get('growth')).data; assert.deepEqual([G.slop, G.growth.net, G.growth.weeks.length, G.growth.structure], [true, 4200, 2, null]);
    assert.ok(renderTab('slop', { ...G, sub: 'growth' }, { project: 'kestrel' }).includes('1,200 over the limit'));
    // the run's row and its drawer
    const ag = { ...(await f.get('/api/agents?project=kestrel')).data, top: [], chips: (await get('header')).data.chips };
    assert.match(renderTab('runs', ag, { project: 'kestrel' }), /id="node-RUN-1"[^]*?2 findings/); assert.match(text(renderTab('runs', ag, { project: 'kestrel', run: 'RUN-1', drawer: 'RUN-1' })), /2 findings[^]*Findings holds its merge K2: an empty catch refused Write: outside the run/);
    // a lane that moved on keeps the refusal in its run's drawer alone; an archived one asks for nothing
    const later = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'seabed' } }).id;
    assert.deepEqual((await chips()).filter(c => c[2] === refused).map(c => c[0]), ['RUN-2']);
    assert.deepEqual((await withRefusals({ events: [], cursor: {} }, S, 'RUN-1', {})).events.map(e => e.summary), ['refused by Norn: outside the run']);
    fs.writeFileSync(refusalsFile(S), '{ torn\n' + JSON.stringify(refusal('RUN-404')) + '\n'); assert.deepEqual((await chips()).map(c => c[0]), ['RUN-1', 'RUN-404'], 'the log rewritten, a torn line in it: the next answer has it');
    record(S, { kind: 'run', ev: 'end', id: later, by: 'launcher', data: { exit: 0, outcome: 'done' } }); record(S, { kind: 'lane', ev: 'archive', id: 'L:seabed', by: 'owner', data: { why: 'over', override: 'a test' } });
    assert.deepEqual((await chips()).map(c => c[0]), ['RUN-404'], 'its blocks left with the lane');
    fs.rmSync(refusalsFile(S)); assert.deepEqual(await chips(), [], 'the log removed');
    // the rule table counts what a check handed to an author, and the answer
    const m1 = async () => (await get('rules')).data.rules.table.find(r => r.id === 'M1').handed, log = name => path.join(S, 'slop', name), when = new Date().toISOString();
    jsonl(log('checks.jsonl'), { branch: 'norn/b-1', base: 'a', head: 'h1', hash: 'x', at: when, voice_routed: true, asks: ['fp1'], findings: [{ rule: 'M1', fp: 'fp1', file: 'a.mjs', line: 1, msg: 'm', voice: true }] });
    assert.deepEqual(await m1(), { n: 1, fixed: 0, answered: 0, open: 1 });
    jsonl(log('answers.jsonl'), { fp: 'fp1', rule: 'M1', branch: 'norn/b-1', why: 'right as it is', at: when }); assert.deepEqual(await m1(), { n: 1, fixed: 0, answered: 1, open: 0 });
  } finally { await f.done(); }
});

test('POST /api/slop/chop: each button is the command itself, one at a time; its refusal is said, and a dashboard that is not the machine\'s own starts nothing', async () => {
  const calls = []; let answer = { code: 0, out: '', err: '' }, hold = null;
  const f = await fixture({ dash: { chopCli: async a => { calls.push(a); await hold; return answer; } } }), g = await fixture();
  try {
    const post = b => f.post('/api/slop/chop', { project: 'kestrel', ...b }), tail = ['--project', f.pa.file, '--as', 'owner'];
    for (const b of [{}, { act: 'burn' }, { act: 'constructor', target: 'x' }, { act: ['start'], target: 'x' }, { act: 'skip', target: 'x' }, { act: 'skip', target: 'x', why: '  ' }, { act: 'start' }]) assert.equal((await post(b)).status, 400, JSON.stringify(b));
    assert.equal(calls.length, 0);
    for (const b of [{ act: 'find' }, { act: 'start', target: 'start git' }, { act: 'skip', target: 'start git', why: ' it stays ' }]) assert.equal((await post(b)).status, 200, JSON.stringify(b));
    assert.deepEqual(calls, [['slop', 'chop', ...tail], ['slop', 'chop', '--start', '--target', 'start git', ...tail], ['slop', 'chop', '--skip', 'it stays', '--target', 'start git', ...tail]]);
    answer = { code: 3, out: '', err: 'norn slop chop ...\nrefused: not started: the next chop is another one now: `lib/x.mjs` never runs\n' };
    const no = await post({ act: 'start', target: 'start git' }); assert.deepEqual([no.status, no.data.error], [409, 'not started: the next chop is another one now: lib/x.mjs never runs']);
    answer = { code: 0, out: '', err: '' }; let free; hold = new Promise(r => { free = r; });
    const acting = async () => (await f.get('/api/slop?project=kestrel&part=chops')).data.chops.acting;
    const first = post({ act: 'find' }), n = calls.length; while (calls.length === n) await new Promise(r => setTimeout(r, 5));
    const under = await acting(), second = await post({ act: 'find' }); free(); assert.deepEqual([under, second.status, (await first).status, await acting()], ['find', 409, 200, null], 'one at a time, and the page is told which');
    const own = await g.post('/api/slop/chop', { project: 'kestrel', act: 'find' }); assert.equal(own.status, 409); assert.match(own.data.error, /not the machine's own/);
  } finally { await f.done(); await g.done(); }
});

test('the page\'s buttons: Start asks first, Skip asks why, a refused act reads the page again, says so and gives the button back', async t => {
  const sent = [], said = []; let ok = true, why = 'it stays', fails = false;
  const was = [globalThis.confirm, globalThis.prompt]; t.after(() => { [globalThis.confirm, globalThis.prompt] = was; });
  globalThis.confirm = m => { said.push(m); return ok; }; globalThis.prompt = () => why;
  const tap = async (act, target) => { const b = { dataset: { do: act, target }, textContent: act, disabled: false };
    await acts['slop-chop'](b, { S: { project: 'kestrel' }, err: m => said.push(m), render: async () => { said.push('read'); }, post: async (u, x) => { sent.push([u, x]); if (fails) throw new Error('no'); } }); return b; };
  await tap('start', 'k1'); assert.deepEqual(sent.pop(), ['/api/slop/chop', { project: 'kestrel', act: 'start', target: 'k1' }]); assert.match(said[0], /queues one run[^]*Undo: Stop in its run/);
  await tap('skip', 'k1'); assert.deepEqual(sent.pop()[1], { project: 'kestrel', act: 'skip', target: 'k1', why: 'it stays' });
  await tap('find'); assert.deepEqual(sent.pop()[1], { project: 'kestrel', act: 'find' });
  ok = false; why = '  '; await tap('start', 'k1'); await tap('skip', 'k1'); assert.deepEqual(sent, [], 'not confirmed, no reason: nothing sent');
  fails = true; const b = await tap('find'); assert.deepEqual([b.disabled, b.textContent, ...said.slice(-2)], [false, 'find', 'read', 'no'], 'the reason last: a paint clears the line');
});

test('a phone: a link lands on its view, a tap changes it, Back returns; each view paints without an error and nothing scrolls sideways; a refused Start keeps its reason over the stream\'s repaints', { skip: skipWhy, timeout: 180000 }, async () => {
  let free; const hold = new Promise(r => { free = r; }), log = (...rows) => jsonl(path.join(f.pa.state, 'slop', 'chops.jsonl'), ...rows);
  const chopCli = async () => { await hold; log({ ev: 'next', at: at(25), target: { kind: 'never', key: 'k2', words: 'another one' }, why: [] }); return { code: 3, out: '', err: 'refused: not started: the next chop is another one now' }; };
  const f = await fixture({ project: { policy: { lanes: {}, ...LIMIT } }, dash: { chopCli, streamPollMs: 50, streamPulseMs: 50 } }), S = f.pa.state; let pg = null;
  try {
    fs.mkdirSync(path.join(S, 'slop'), { recursive: true }); fs.writeFileSync(path.join(S, 'slop', 'series.json'), JSON.stringify({ days: structDays() })); writeGrowth(S, OVER); jsonl(path.join(S, 'slop', 'landings.jsonl'), pt('2026-12-12', 500));
    const words = '`engine/lib/some/deep/folder/a-module-with-a-rather-long-name.mjs` and `engine/lib/another/deep/folder/a-second-module-with-a-long-name.mjs` hold the same 14 functions';
    jsonl(path.join(S, 'slop', 'chops.jsonl'), { ev: 'skip', at: at(20), by: 'owner', kind: 'never', key: 'k0', words, why: 'it stays' }, { ev: 'next', at: at(24), target: { kind: 'copies', key: 'k1', words }, why: [] });
    pg = await openPage([390, 844]); await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    // one evaluation reads a view: a stream render between two reads may repaint it
    const shows = async (sub, sel) => { const got = await pg.until(`document.querySelector('#slop-sub[data-sub=${sub}] ${sel}') && document.querySelector('#slop-subs [aria-pressed=true]')?.dataset.sub === '${sub}' && JSON.stringify([document.documentElement.scrollWidth, document.querySelector('#error').textContent, new URLSearchParams(location.search).get('sub')])`, 60000);
      assert.ok(got, `${sub}: painted`); const [w, error, inUrl] = JSON.parse(got); assert.deepEqual([w, error], [390, ''], sub); return inUrl; };
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=chops`); assert.equal(await shows('chops', '#slop-target'), 'chops');
    const btn = act => `document.querySelector('[data-act=slop-chop][data-do=${act}]')`, line = `document.querySelector('#error').textContent`;
    await pg.ev(`window.confirm = () => true, ${btn('start')}.click()`);
    assert.equal(await pg.until(`${btn('skip')}.disabled && ${btn('start')}.textContent`), 'starting ...', 'the stream painted the card again while the start runs: it offers nothing');
    free(); assert.equal(await pg.until(`document.querySelector('#slop-target').textContent.includes('another one') && ${line}`), 'not started: the next chop is another one now');
    log({ ev: 'skip', at: at(25), by: 'owner', kind: 'never', key: 'k3', words, why: 'it stays too' });
    assert.equal(await pg.until(`document.querySelector('#slop-skipped summary').textContent === 'Skipped (2)' && !${btn('start')}.disabled && ${line}`), 'not started: the next chop is another one now', 'a repaint of the stream leaves it');
    await pg.ev(`document.querySelector('#slop-sub-growth').click()`); await shows('growth', '#slop-structure-now');
    await pg.ev(`document.querySelector('#slop-sub-rules').click()`); assert.equal(await shows('rules', '#slop-ruletable'), 'rules');
    await pg.ev('history.back()'); await shows('growth', '#slop-moved');
  } finally { await pg?.close(); await f.done(); }
});
