// RM-46 S3 (multi-home SPEC 4.7, sec. 8 S3): the combined views. Kestrel of the shared dash fixture is a synced project (home a, the bare
// home) with a synthetic copy from home b (dash-fixture homeCopy): Roadmap / Records / Inbox / Lanes / Runs show b's rows with an "on b"
// chip (runs and deliverables read-only), an answer on b's question is a pending event in a's own log, and the Ledger page carries the
// Homes and Claims blocks (a temp ledger repo with synthetic refs). Sandbox only: temp dirs, a fixture git repo, a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readEvents, recordsFile, record } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { homesOf } from '../engine/dash/widgets.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { fixture, homeShipped } from './helpers/dash-fixture.mjs';
import { main } from '../engine/bin/norn.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, args, input) => execFileSync('git', args, { env: { ...GENV, GIT_DIR: dir }, input, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const NOW = Date.now(), iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
// a ledger bare repo as the fetch leaves it: b's fetched home ref (under refs/sync/home/) and refs/sync/claims (b's work claim on slop, stale on a's clock; a's merge leader)
function ledgerRepo(L, stateRoot) {
  execFileSync('git', ['init', '-q', '--bare', L], { env: GENV, windowsHide: true });
  const tree = files => git(L, ['mktree'], Object.entries(files).map(([n, v]) => typeof v === 'string' ? `040000 tree ${v}\t${n}` : `100644 blob ${git(L, ['hash-object', '-w', '--stdin'], JSON.stringify(v))}\t${n}`).join('\n') + '\n');
  const work = { v: 1, kind: 'work', project: 'kestrel', home: 'b', lane: 'slop', branch: 'norn/b/slop', items: ['RM-b-2'], scope: ['engine/lib/slop/**'], touched: [], run: 'RUN-b-1',
    nonce: 'n-1', n: 4, claimed_at: iso(NOW - 3 * 3600e3), renewed_at: iso(NOW - 3 * 3600e3), lease_s: 3600 };
  const leader = { v: 1, kind: 'leader', role: 'merge', project: 'kestrel', home: 'a', nonce: 'n-2', n: 9, claimed_at: iso(NOW - 600e3), renewed_at: iso(NOW - 60e3), lease_s: 3600 };
  const claims = tree({ work: tree({ kestrel: tree({ b: tree({ 'slop.json': work }) }) }), leader: tree({ kestrel: tree({ 'merge.json': leader }) }),
    homes: tree({ 'b.json': { v: 1, kind: 'home', id: 'b', branch: 'home/b', projects: ['kestrel'], joined_at: iso(NOW - 864e5) } }) });
  git(L, ['update-ref', 'refs/sync/claims', git(L, ['commit-tree', claims, '-m', 'claims'])]);
  git(L, ['update-ref', 'refs/sync/home/' + 'b', git(L, ['commit-tree', tree({ 'x.json': { v: 1 } }), '-m', 'home/b: publish'])]);
  fs.writeFileSync(path.join(L, 'sync-fetch.json'), JSON.stringify({ fetched_at: iso(NOW - 30e3), fetch_error: null, failed_at: null, gone: [] }));
  // the observer's clock: this acquisition of b's claim seen at n=4 for 3 h on a (lease 1 h + grace = stale)
  fs.mkdirSync(path.join(stateRoot, 'kestrel', 'sync'), { recursive: true });
  fs.writeFileSync(path.join(stateRoot, 'kestrel', 'sync', 'claims-seen.json'), JSON.stringify({ 'work/kestrel/b/slop.json': { nonce: work.nonce, n: work.n, first_seen_ms: NOW - 3 * 3600e3 } }));
  return L;
}
// the synced fixture + its ledger repo (the fixture's machine.json ledger points at <root>/ledger.git; the dash reads it per request)
async function fx() { const f = await fixture({ synced: true }); ledgerRepo(f.ledgerDir, path.dirname(f.pa.state)); return f; }
// stuck-rule S4a (RM-37): b's slop lane gets one ended run priced $12, copied as the fetch does: b's item RM-b-2 then shows its $ on the Roadmap row
function homePriced(f) {
  const B = path.join(f.root, 'home-b', 'kestrel'), R = e => record(B, e, { views: false });
  const id = R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'slop' } }).id;
  R({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', cost_usd: 12 } });
  fs.copyFileSync(path.join(B, 'runs.jsonl'), path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl'));
}
const has = (html, re, what) => assert.ok(re.test(html), `${what} (${re})`);   // never the whole page in the failure

test('rows, chips and pending: Inbox, Lanes, Runs, Records, Roadmap and Deliverables carry b\'s rows with an "on b" chip; runs and DLVs are read-only', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const inbox = (await f.get('/api/inbox?project=kestrel')).data, q = inbox.items.find(i => i.id === 'Q-b-1');
    assert.equal(q?.home, 'b', 'the foreign question is in the inbox with its home');
    assert.equal(inbox.items.find(i => i.id === 'Q-1')?.home ?? null, null, 'an own (bare) question has no home chip');
    has(inboxPanel('needs', inbox, { now: Date.now() }), /id="q-Q-b-1"[\s\S]*?class="chip onhome"[^>]*>on b</, 'the inbox card shows "on b"');

    const lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes, l = lanes.find(x => x.id === 'L:b/slop');
    assert.equal(l?.home, 'b', JSON.stringify(lanes.map(x => [x.id, x.home])));
    assert.deepEqual([l.st.state, l.st.reason, l.st.group], ['away', 'At home b: 1 run running there', 'needs'], 'its open question Q-b-1 names it: Needs you first');
    // the row as the server sends it once nothing is asked: its state's group (lanestate.mjs LANE_WORDS), At another home
    const away = { ...l, ask: null, st: { ...l.st, group: 'away' } };
    const lh = renderTab('lanes', { lanes: [...lanes.filter(x => x !== l), away] }, { now: Date.now(), laneShow: ['needs', 'running', 'stopped', 'waiting', 'land', 'away', 'parked', 'today', 'old', 'archived'] });
    has(lh, /class="chip onhome"[^>]*>on b</, 'the lane row shows "on b"');
    has(lh, /id="lg-away"[\s\S]*?class="lnow small" title="At home b: 1 run running there - home b moves it next"><span class="prose pinline">/, 'its group and its line');

    const ag = (await f.get('/api/agents?project=kestrel&window=24h')).data, r = ag.tree.find(n => n.id === 'RUN-b-1');
    assert.ok(r, 'the foreign run is in the Runs tree: ' + JSON.stringify(ag.tree.map(n => n.id)));
    assert.deepEqual([r.home, r.readonly, r.state, r.lane], ['b', true, 'running', 'b/slop']);
    const runsHtml = renderTab('runs', ag, { now: Date.now() });
    has(runsHtml, /id="node-RUN-b-1"[\s\S]*?class="chip onhome"[^>]*>on b</, 'the run row shows "on b"');
    assert.doesNotMatch(runsHtml.match(/<tr class="rrow [^"]*" id="node-RUN-b-1"[^>]*>/)[0], /data-feed/, 'a foreign run opens no live feed (read-only)');

    const dl = (await f.get('/api/deliverables?project=kestrel')).data, d = dl.rows.find(x => x.id === 'DLV-b-1');
    assert.deepEqual([d?.home, d?.readonly, d?.lane], ['b', true, 'b/slop'], JSON.stringify(dl.rows));

    record_dir_b(f);
    const rec = (await f.get('/api/records?project=kestrel')).data, dir = rec.directives.find(x => x.id === 'DIR-b-1');
    assert.equal(dir?.home, 'b', JSON.stringify(rec.directives.map(x => x.id)));
    has(renderTab('records', rec, { now: Date.now() }), /class="chip onhome"[^>]*>on b</, 'the records row shows "on b"');

    const rm = (await f.get('/api/roadmap?project=kestrel')).data, it = rm.themes.flatMap(t => t.children).find(n => n.id === 'RM-b-2');
    assert.equal(it?.home, 'b', JSON.stringify(rm.themes.map(t => t.id)));
    assert.equal(it.status, 'building', `derive() reads b's copied run (live on b/slop): ${it.status} - ${it.why}`);
    has(renderTab('roadmap', rm, { now: Date.now(), project: 'kestrel' }), /class="chip onhome"[^>]*>on b</, 'the roadmap row shows "on b"');
  } finally { await f.done(); }
});
// home b's controller writes its lanes bare too: a decision on its lane twin stood in the list as "lane twin", counted and filtered with this home's own twin, and its drawer linked that one; of the lanes that
// cite a record this home's own read "a/twin", a link to no row (25 December)
test('Records: a decision of another home is on its own lane, in the row, the lane filter and the drawer; a lane that cites a record goes by the name this home types', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const A = f.pa.state, B = path.join(f.root, 'home-b', 'kestrel'), R = (S, e) => record(S, { by: 'controller', ...e }, { views: false }).id, get = async q => (await f.get('/api/record' + q)).data;
    const dec = S => R(S, { kind: 'decision', ev: 'create', data: { lane: 'twin', question: 'how small', choice: 'as DIR-1 says', why: 'w' } });
    const twin = S => { const id = R(S, { kind: 'lane', ev: 'create', data: { name: 'twin' } }); R(S, { kind: 'lane', ev: 'park', id, data: { why: 'until DIR-1 is over' } }); return id; };
    assert.deepEqual([twin(B), twin(A)], ['L:b/twin', 'L:a/twin']);
    const theirs = dec(B), own = dec(A);
    fs.copyFileSync(path.join(B, 'records.jsonl'), path.join(A, 'homes', 'b', 'records.jsonl'));
    const d = await get('s?project=kestrel'), only = async l => (await get(`s?project=kestrel&lane=${l}`)).decisions.map(x => x.id);
    assert.deepEqual([theirs, own].map(id => d.decisions.find(x => x.id === id)?.data.lane), ['b/twin', 'twin'], theirs);
    assert.deepEqual([d.counts.lane.twin, d.counts.lane['b/twin']], [1, 1]);
    assert.deepEqual([await only('twin'), await only('b/twin')], [[own], [theirs]]);
    assert.equal((await get(`?project=kestrel&id=${theirs}`)).record.data.lane, 'b/twin', 'the drawer links the lane of the home that decided');
    assert.deepEqual((await get('?project=kestrel&id=DIR-1')).record.weight.by.lanes, ['b/twin', 'twin']);
  } finally { await f.done(); }
});
// 25 December, on the live records: 84 lanes of this PC and 85 of the other showed no roadmap item or a wrong one, as their link was compared the way its item's home had typed it
test('Lanes: a lane carries the roadmap items that link it as this home reads them: b\'s item on its own lane is b\'s lane\'s, an own item in the older form lane:a/x is this home\'s', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const A = f.pa.state, B = path.join(f.root, 'home-b', 'kestrel'), R = (S, kind, data) => record(S, { by: 'controller', ev: 'create', kind, data }, { views: false }).id;
    for (const S of [A, B]) R(S, 'lane', { name: 'twin' });
    const item = (S, title, link) => R(S, 'item', { title, kind: 'item', parent: R(S, 'item', { title: 'T', kind: 'theme' }), links: [link] }), theirs = item(B, 'their twin', 'lane:twin'), own = item(A, 'own twin', 'lane:a/twin');
    for (const x of ['records.jsonl', 'roadmap.jsonl']) fs.copyFileSync(path.join(B, x), path.join(A, 'homes', 'b', x));
    const d = (await f.get('/api/lanes?project=kestrel')).data, rm = l => d.lanes.find(x => x.lane === l || x.id === 'L:' + l)?.rm;
    assert.deepEqual([rm('a/twin'), rm('b/twin')], [[own], [theirs]]);
    const why = async l => (await f.get('/api/lane?project=kestrel&lane=' + encodeURIComponent(l))).data.driver?.objective;
    assert.deepEqual([await why('twin'), await why('b/twin')], ['own twin', 'their twin'], 'the opened row says what the lane is for');
  } finally { await f.done(); }
});
// 22 December: home a was paused for ten days, its waiting stages had run here, and the Runs page still listed them as its queued runs - with a start time
// the branch rows were built without the home id: on home b every lane L:b/x read "has runs but no LANE record" (22 December, this home)
test('GET /api/branches on home b: a branch belongs to its own lane L:b/x, which runs', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, R = e => record(S, e, { views: false });
    fs.writeFileSync(path.join(S, 'home.json'), JSON.stringify({ id: 'b' }));
    R({ kind: 'lane', ev: 'create', id: 'L:b/x', by: 'controller', data: { name: 'x', branch: 'norn/b/x' } });
    const id = R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'x' } }).id;
    fs.mkdirSync(path.join(S, 'hb'), { recursive: true }); fs.writeFileSync(path.join(S, 'hb', id + '.hb'), '{}');
    const tip = { sha: 'd'.repeat(40), last: NOW, author: 't', subject: 'feat: x' };
    fs.writeFileSync(path.join(S, 'branches.json'), JSON.stringify({ at: iso(NOW), main: 'main', refs: [{ name: 'norn/b/x', local: tip, remote: null, merged: false, how: null, ahead: 1, behind: 0 }], worktrees: [], prs: [], memo: {} }));
    const r = (await f.get('/api/branches?project=kestrel')).data.rows.find(x => x.name === 'norn/b/x');
    assert.deepEqual([r?.state, r?.lane?.name, r?.lane?.state], ['in progress', 'x', 'active'], r?.why);
  } finally { await f.done(); }
});

// the list held every home's open lanes by their record id, and each pick was an HTTP 500: a lane's folder goes by its own name (49 lanes, 45 of them another home's, 24 December)
test('Tests > Impact offers this home\'s open lanes by their own name; one whose folder no rule names is refused in words, never an HTTP error', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const R = e => record(f.pa.state, e, { views: false }), at = async q => { const r = await f.get('/api/tests?project=kestrel&part=impact' + q); return [r.status, r.data]; };
    for (const name of ['x', 'done']) R({ kind: 'lane', ev: 'create', by: 'controller', data: { name } });
    R({ kind: 'lane', ev: 'archive', id: 'L:a/done', by: 'controller', data: { why: 'landed' } });
    assert.deepEqual((await at(''))[1].lanes, ['gen', 'render', 'seabed', 'x'], 'its lanes from before the homes (L:gen) and since (L:a/x); not the archived one, not b/slop');
    const [status, { picked }] = await at('&lane=x');
    assert.equal(status, 200); assert.equal(picked.lane, 'x'); assert.match(picked.error, /^kestrel has no lane_defaults\.worktree in its project\.json: add one/);
  } finally { await f.done(); }
});

test('a run that waits at home b is a row with the time it was queued; once this home has run its stage it is no row, and the header counts it apart', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const B = path.join(f.root, 'home-b', 'kestrel'), data = { kind: 'worker', executor: 'claude', lane: 'slop', stage: 'S9' };
    const id = record(B, { kind: 'run', ev: 'queue', by: 'launcher', data }, { views: false, now: () => new Date(Date.now() - 600e3) }).id;
    fs.copyFileSync(path.join(B, 'runs.jsonl'), path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl'));
    const row = async () => (await f.get('/api/agents?project=kestrel&window=24h')).data.tree.find(n => n.id === id), q = await row();
    const head = async () => { const h = homesOf((await f.get('/api/strip?project=kestrel')).data.headcount).find(x => x.home === 'b'); return [h.queued, h.taken]; }, [waits] = await head();
    assert.deepEqual([q?.home, q?.state, Number.isFinite(Date.parse(q?.queued)), q?.started], ['b', 'queued', true, undefined]);
    record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data });
    assert.equal(await row(), undefined, 'its stage ran here since');
    assert.deepEqual(await head(), [waits - 1, 1], 'no longer among the queued ones there, and said to be left out');
    // the copy still says that a run of b goes on whose stage this home has started since: none of the queued ones, so it is not counted as one of them
    record(B, { kind: 'run', ev: 'start', by: 'launcher', data: { ...data, stage: 'S8' } }, { views: false, now: () => new Date(Date.now() - 600e3) });
    fs.copyFileSync(path.join(B, 'runs.jsonl'), path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl')); record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { ...data, stage: 'S8' } });
    assert.deepEqual(await head(), [waits - 1, 1]);
  } finally { await f.done(); }
});

test('away-lanes S2: b\'s lane whose work is on main reads landed there under Old (row and drawer); one not on main stays At another home', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const before = (await f.get('/api/lanes?project=kestrel')).data.lanes.find(x => x.name === 'gen');
    homeShipped(f);
    const lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes, by = id => lanes.find(x => x.id === id);
    const ship = by('L:b/ship'), wait = by('L:b/wait'), slop = by('L:b/slop');
    assert.deepEqual([ship?.home, ship?.st.state, ship?.st.reason, ship?.st.group], ['b', 'away', 'At home b: landed there as PR #51', 'old'], JSON.stringify(ship?.st));
    assert.deepEqual([wait?.st.state, wait?.st.group], ['away', 'away'], 'b\'s lane with nothing on main still runs at home b');
    assert.equal(slop?.st.group, 'needs', 'b/slop keeps its open question Q-b-1');
    assert.deepEqual(lanes.find(x => x.name === before.name), before, 'an own lane\'s row is as before');
    const d = (await f.get('/api/lane?project=kestrel&lane=b/ship')).data;
    assert.deepEqual([d.st?.reason, d.line], [ship.st.reason, ship.line], JSON.stringify(d.st));
    assert.deepEqual([d.home, d.dir, d.outputs, d.findings, d.output, d.saved], ['b', null, [], null, null, null], 'its notes and its cost are at home b: no folder of this PC is named, no reading of its runs');
    // 114 of 148 lanes of another home carried the warning "no recorded driver" over "Asked: at home a, not read here" (24 December)
    assert.equal(d.driver, null, 'why it exists is kept at home b: that nothing here says so is no finding');
    const B = path.join(f.root, 'home-b', 'kestrel'), order = (S, text, lane) => record(S, { kind: 'directive', ev: 'create', by: 'owner', data: { text, scope: [lane], via: 'chat' } }, { views: false }).id;
    const here = order(f.pa.state, 'home b keeps the slop door small', 'b/slop'), there = order(B, 'one slop door is enough', 'slop'); fs.copyFileSync(path.join(B, 'records.jsonl'), path.join(f.pa.state, 'homes', 'b', 'records.jsonl'));
    assert.deepEqual((await f.get('/api/lane?project=kestrel&lane=b/slop')).data.driver?.sources.map(x => x.id), ['RM-b-2', there, here], 'a reason that the shared records do name is shown: b\'s roadmap item, the order given there and the one given here');
  } finally { await f.done(); }
});
// a directive written on b (DIR-b-1), copied as the fetch does: Records lists it
function record_dir_b(f) {
  const B = path.join(f.root, 'home-b', 'kestrel'), t = iso(NOW - 1800e3);
  fs.appendFileSync(path.join(B, 'records.jsonl'), JSON.stringify({ seq: readEvents(path.join(B, 'records.jsonl')).at(-1).seq + 1, ts: t, kind: 'directive', ev: 'create', id: 'DIR-b-1', by: 'owner', run: null, data: { text: 'keep the slop door small', via: 'chat' } }) + '\n');
  fs.copyFileSync(path.join(B, 'records.jsonl'), path.join(f.pa.state, 'homes', 'b', 'records.jsonl'));
}

test('an answer on a foreign Q is a pending event in the own log ("answered on a, pending b"); a second answer is refused', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const need = async () => { const x = (await f.get('/api/inbox?project=kestrel')).data; return [needsYou(x.items), x.items.find(i => i.id === 'Q-b-1')?.type]; }, [asks, was] = await need();
    const r = await f.post('/api/answer', { project: 'kestrel', id: 'Q-b-1', choice: 'a', text: '(a) one door' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const own = readEvents(recordsFile(f.pa.state, 'question')).filter(e => e.id === 'Q-b-1');
    assert.deepEqual(own.map(e => e.ev), ['answer'], 'the answer is in a\'s own log');
    assert.equal(readEvents(path.join(f.pa.state, 'homes', 'b', 'records.jsonl')).filter(e => e.ev === 'answer').length, 0, 'the copy is never edited');
    const inbox = (await f.get('/api/inbox?project=kestrel')).data, q = inbox.items.find(i => i.id === 'Q-b-1');
    assert.deepEqual(q?.pending?.map(p => [p.ev, p.home]), [['answer', 'a']], JSON.stringify(q));
    // 24 December: it stayed among the open ones as "Q-b-1 open" beside "answered on a, pending b", and counted as one that needs the owner
    assert.deepEqual([[was, asks], await need()], [['question', asks], [asks - 1, 'resolved']], 'answered: it asks nobody any more, though its home has not written it yet');
    assert.doesNotMatch(inboxPanel('needs', inbox, { now: Date.now() }), /Q-b-1/, 'it left the open questions');
    const card = inboxPanel('resolved', inbox, { now: Date.now() }).match(/<article class="q" id="qr-Q-b-1">[\s\S]*?<\/article>/)?.[0] ?? '';
    for (const [re, what] of [[/Q-b-1 answered</, 'its state'], [/answered on a, pending b/, 'where the answer waits'], [/<b>\(a\)<\/b>.*one door/, 'the answer'], [/home b applies it at its next sync/, 'what follows']]) has(card, re, what);
    const again = await f.post('/api/answer', { project: 'kestrel', id: 'Q-b-1', choice: 'b', text: '(b) two doors' });
    assert.equal(again.status, 409, 'a second answer is refused (SPEC 3.8)');
  } finally { await f.done(); }
});

// 24 December: every idle lane here stood under "waits for this answer" to a question of b's controller, which moves b's lanes only - and until b had written the answer, minutes to days after the owner had given it
test('a question of b\'s controller about what runs next holds no idle lane here, one of this home\'s controller does; b\'s counts until it is answered here', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const S = f.pa.state, B = path.join(f.root, 'home-b', 'kestrel'), R = e => record(S, e, { views: false });
    R({ kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'done' } }); R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'free' } });
    const ask = S1 => record(S1, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'What runs next', lane: 'ops', options: [{ key: 'a', text: 'this' }, { key: 'b', text: 'that' }] } }, { views: false, now: () => new Date(Date.now() + 5e3) }).id, q = ask(B);
    fs.copyFileSync(path.join(B, 'records.jsonl'), path.join(S, 'homes', 'b', 'records.jsonl'));
    const said = async (id = q) => { const { lanes } = (await f.get('/api/lanes?project=kestrel')).data, { questions } = (await f.get('/api/strip?project=kestrel')).data.strip; return { held: lanes.filter(l => l.st.halt?.id === id).map(l => l.name), row: renderTab('lanes', { lanes }, { now: Date.now(), project: 'kestrel' }).includes('What runs next'), questions }; };
    const was = await said(); assert.deepEqual([was.held, was.row], [[], false]);
    assert.equal((await f.post('/api/answer', { project: 'kestrel', id: q, choice: 'a', text: '(a) this' })).status, 200);
    assert.deepEqual(await said(), { held: [], row: false, questions: was.questions - 1 });
    const own = await said(ask(S)); assert.ok(own.row && own.held.includes('free') && own.questions === was.questions, JSON.stringify(own));
  } finally { await f.done(); }
});

test('the Ledger page: a Homes block (head, last fetch, lag, clock) and a Claims block (active, stale + take over, the leader)', { timeout: 120000 }, async () => {
  const f = await fx();
  try {
    const d = (await f.get('/api/ledger?project=kestrel')).data;
    assert.equal(d.homes?.home, 'a', JSON.stringify(d.homes));
    const b = d.homes.rows.find(x => x.home === 'b');
    assert.ok(b && /^[0-9a-f]{40}$/.test(b.head), JSON.stringify(d.homes));
    assert.ok(Date.parse(b.newest_at) <= Date.now(), 'the newest record time (the page counts the lag)');
    assert.ok('ahead_s' in b, 'the clock offset field');
    assert.ok(d.homes.fetched_at, 'the last fetch');
    const w = d.claims?.work?.find(c => c.key === 'work/kestrel/b/slop.json');
    assert.deepEqual([w?.home, w?.lane, w?.stale], ['b', 'slop', true], JSON.stringify(d.claims));
    assert.equal(d.claims.leader?.home, 'a');
    const html = renderTab('ledger', d, { now: Date.now(), project: 'kestrel' });
    has(html, /id="ledger-homes"[\s\S]*?on b/, 'the Homes block');
    has(html, /id="ledger-claims"[\s\S]*?data-act="claim-take"[^>]*data-lane="b\/slop"/, 'a stale claim has a Take over button');
    has(html, /merge leader[\s\S]*?\ba\b/, 'the leader');
    has(html, /id="ledger-lines"/, 'the ledger lines stay on the same page (blocks, no new tab)');
  } finally { await f.done(); }
});

test('norn runs --homes: b\'s run from its copy, "on b", lane in this home\'s form; without --homes only the own runs', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const run = argv => { const o = []; const code = main(['runs', '--state', f.pa.state, ...argv], process.env, s => o.push(s), s => o.push(s)); return { code, lines: o }; };
    const all = run(['--homes']), own = run([]);
    assert.equal(all.code, 0, all.lines.join('\n'));
    assert.ok(all.lines.some(l => /^RUN-b-1\s.*b\/slop.*\bon b$/.test(l)), all.lines.join('\n'));
    assert.ok(!own.lines.some(l => l.startsWith('RUN-b-1')), 'a foreign run only with --homes');
    const js = run(['--homes', '--json']);
    assert.equal(JSON.parse(js.lines.join('\n')).find(i => i.id === 'RUN-b-1')?.home, 'b');
  } finally { await f.done(); }
});

test('the browser: Roadmap, Runs, Ledger, Lanes and the sheet\'s inbox panel show "on b" and do not scroll sideways at 390 px; the Roadmap row\'s $ (S4a) too', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fx();
  homePriced(f); await f.restart();   // a fresh dashboard: its first tree has the priced run
  const pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const tab of ['roadmap', 'runs', 'ledger', 'lanes']) {
      await pg.go(`${f.url}/?project=kestrel&tab=${tab}`);
      assert.ok(await pg.until(`document.body.dataset.ready === '${tab}' && [...document.querySelectorAll('.chip.onhome')].some(x => x.textContent === 'on b')`, 90000), `${tab} shows "on b"`);
      if (tab === 'roadmap') assert.ok(await pg.ev(`[...document.querySelectorAll('.rmi .mute span[title]')].some(x => x.textContent === '$12' && x.title.startsWith('$12 over 1 ended run'))`), 'b\'s item shows its $ (S4a)');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `no sideways scroll on ${tab} at 390 px`);
      // the chip once shared the class "home" with the Home page grid, which made every chip (and its row) a screen tall
      assert.ok(await pg.ev(`Math.max(...[...document.querySelectorAll('.chip.onhome')].map(x => x.getBoundingClientRect().height))`) < 40, `the "on b" chip is one line high on ${tab}`);
    }
    // X2e: b's question is a card of the controller window's inbox panel (no Inbox page): the phone header's needs button opens the sheet on it
    await pg.ev(`document.querySelector('#needs-btn').click(), true`);
    assert.ok(await pg.until(`[...document.querySelectorAll('#cwin .cw-inlist #q-Q-b-1 .chip.onhome')].some(x => x.textContent === 'on b')`, 30000), 'the sheet\'s inbox card of b shows "on b"');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the sheet\'s inbox open at 390 px');
    assert.ok(await pg.ev(`Math.max(...[...document.querySelectorAll('#cwin .cw-inlist .chip.onhome')].map(x => x.getBoundingClientRect().height))`) < 40, 'the "on b" chip is one line high in the sheet\'s inbox');
  } finally { await pg.close(); await f.done(); }
});
