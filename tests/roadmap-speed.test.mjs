// roadmap-speed S1 (RM-b-82): GET /api/roadmap inside its budget (engine/dash/budgets.json: no start, no log read, its KB). Live on
// 6 Dec: 689 KB for 236 rows, 14 ms warm - every Roadmap paint shipped the whole derive (a stage, a span object and a branch's merge
// times per run). The answer now carries what the list draws (routes/roadmap.mjs rmSlim); the drawer's note, drop and a theme's links
// come from ?part=row. The fixture is the live shape at scale, SYNTHETIC: 20 themes of 14 items (300 rows) - most shipped with a merged
// deliverable, some in flight with a stopped run, some planned - 2,000 runs, three items with 150-250 runs (one stage per run) as the
// live tree's heaviest rows.
// reads: engine/dash/routes/roadmap.mjs, engine/lib/roadmap.mjs, engine/dash/index.html
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { rmMatch, renderRmEditor, rmEditBody } from '../engine/dash/pages/roadmap.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'), words = (n, w) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const U = '/api/roadmap?project=kestrel', B = BUDGETS.routes['/api/roadmap'], HEAVY = { 3: 250, 47: 180, 101: 150 };
/** the live shape: 20 themes x 14 items; runs as raw event lines (as the fold reads them), items and deliverables through record() */
function bigRoadmap(f, themes = 20, per = 14) {
  const S = f.pa.state, runsF = path.join(S, 'runs.jsonl'), R = (kind, ev, data, id) => record(S, { kind, ev, id, by: 'controller', data }, { views: false });
  let seq = Math.max(...fs.readFileSync(runsF, 'utf8').trim().split('\n').map(l => JSON.parse(l).seq)), run = 1000;
  const evs = [], t0 = Date.now() - 30 * 864e5;
  const runOf = (lane, stage, t, outcome) => {
    const id = `RUN-${run++}`;
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', project: 'kestrel', lane, stage } });
    evs.push({ ts: iso(t + 40 * 60000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome } });
  };
  for (let t = 0; t < themes; t++) {
    const th = R('item', 'create', { title: `Theme ${t} ${words(4, 'th')}`, kind: 'theme', note: words(30, 'tn') }).id;
    for (let k = 0; k < per; k++) {
      const n = t * per + k, lane = `l${n}`, kind = n % 10 < 7 ? 'past' : n % 10 === 7 ? 'present' : 'future', links = kind === 'future' ? [] : [`lane:${lane}`];
      const runs = HEAVY[n] ?? (kind === 'past' ? 6 : kind === 'present' ? 9 : 0);
      for (let r = 0; r < runs; r++) runOf(lane, HEAVY[n] ? `S${r} ${words(2, 'st')}` : `S${r % 4}`, t0 + (n * 7 + r * 11) * 60000 * (HEAVY[n] ? 1 : 5), kind === 'present' && r === runs - 1 ? 'stopped' : 'done');
      R('item', 'create', { title: `Item ${n} ${words(7, 'title')}`, kind: 'item', parent: th, links, note: words(40, 'note'),
        ...(kind === 'future' ? { horizon: n % 2 ? 'next' : 'later', stages: ['S1 a', 'S2 b'] } : {}), ...(kind === 'present' ? { stages: ['S9 last'] } : {}) });
      if (kind === 'past' && n % 2 === 0) { const d = R('deliverable', 'create', { repo: 'owner/demo', branch: `norn/a/${lane}`, lane, delivers: `the ${lane} door` }).id; R('deliverable', 'merged', { how: 'pr', pr: n + 1 }, d); }
    }
  }
  evs.sort((a, b) => a.ts.localeCompare(b.ts));
  fs.appendFileSync(runsF, evs.map(e => JSON.stringify({ v: 1, seq: ++seq, ...e }) + '\n').join(''));
}
/** the derive in full, as the route's child builds it */
const fullTree = S => { const r = spawnSync(process.execPath, [META, 'road', 'show', '--json', '--state', S], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' } });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
const flat = t => { const out = [], walk = (xs, th) => { for (const x of xs || []) { if (x.kind === 'item') out.push([x, th]); walk(x.children, th ?? x.id); } }; walk(t.themes, null); return out; };
const kb = v => Buffer.byteLength(JSON.stringify(v)) / 1024;

test('GET /api/roadmap on the live shape: inside the byte budget, no process start, no sync log read, warm well inside its time', { timeout: 300000 }, async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    bigRoadmap(f);
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text), full = fullTree(f.pa.state), ms = [];
    assert.ok(flat(d).length + d.themes.length >= 300, `the live size (${flat(d).length} items in ${d.themes.length} themes)`);
    for (let i = 0; i < 6; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    const k = Buffer.byteLength(text) / 1024;
    assert.ok(k <= B.kb, `${k.toFixed(0)} KB > the budget's ${B.kb} KB (the full derive: ${kb(full).toFixed(0)} KB)`);
    assert.ok(k <= kb(full) / 2, `${k.toFixed(0)} KB is not under half the full derive's ${kb(full).toFixed(0)} KB`);
    const sp = (await f.get('/api/speed')).data, c = sp.census?.['/api/roadmap'] ?? {};   // a route with nothing to name has no census row
    assert.ok(sp.census, 'the speed watch counts the answers');
    assert.deepEqual(c.starts ?? [], [], 'no process start in the request');
    assert.deepEqual((c.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], 'no sync log read in the request');
    ms.sort((a, b) => a - b);
    // the budget's p95 is 100 ms on the owner's machine; a CI runner is several times slower: 4x as the bound (NOTES has the local number)
    assert.ok(ms[3] <= B.p95_ms * 4, `warm median ${ms[3].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('the slim rows keep every count, filter and time line the page draws; a present row its last 7 stages and the count of the rest', { timeout: 300000 }, async () => {
  const f = await fixture();
  try {
    bigRoadmap(f, 6);
    const d = (await f.get(U)).data, full = fullTree(f.pa.state), F = flat(full), Sl = new Map(flat(d).map(([x, th]) => [x.id, [x, th]]));
    assert.deepEqual(d.counts, full.counts, 'the top counts'); assert.deepEqual(d.unplaced, full.unplaced);
    assert.deepEqual(d.themes.map(t => [t.id, t.title, t.counts]), full.themes.map(t => [t.id, t.title, t.counts]), 'each theme\'s counts');
    assert.deepEqual([...Sl.keys()], F.map(([x]) => x.id), 'every row, in tree order');
    const br = F.flatMap(([x]) => x.branches).map(b => b.name), filters = [{}, ...['past', 'present', 'future'].map(scope => ({ scope })), { theme: full.themes[2].id },
      ...['shipped', 'building', 'planned', 'waiting'].map(status => ({ status })), { live: true }, { drift: true }, { q: br[0] }, { q: 'lane:l7' }, { q: 'title3 item' }, { q: F[5][0].id }, { q: 'nothing-like-this' }];
    assert.ok(br.length > 20, 'the fixture links merged branches');
    for (const fl of filters) {
      const want = F.filter(([x, th]) => rmMatch(x, fl, th)).map(([x]) => x.id), got = [...Sl.values()].filter(([x, th]) => rmMatch(x, fl, th)).map(([x]) => x.id);
      assert.deepEqual(got, want, `filter ${JSON.stringify(fl)}`);
      const h = renderTab('roadmap', d, { project: 'kestrel', look: 'norn', rm: fl, now: Date.parse(d.generated) });
      if (Object.keys(fl).length) assert.ok(want.length ? h.includes(`showing ${want.length} of ${F.length}`) : /No item matches/.test(h), `the page says it: ${JSON.stringify(fl)}`);
    }
    for (const [x] of F) {
      const [s] = Sl.get(x.id), t0 = Date.parse(x.first);
      assert.deepEqual([s.status, s.phase, s.why, s.title, s.rev, s.links ?? [], s.live ?? [], s.horizon ?? null], [x.status, x.phase, x.why, x.title, x.rev, x.links, x.live, x.horizon], x.id);
      assert.deepEqual(s.spans.map(([run, a, n, st]) => [run, t0 + a * 1e3, n == null ? null : t0 + (a + n) * 1e3, st]), x.spans.map(p => [p.run, Date.parse(p.from), p.to ? Date.parse(p.to) : null, p.state]), `${x.id}: every run stretch`);
      assert.deepEqual((s.branches ?? []).map(b => b.name), x.branches.map(b => b.name), `${x.id}: every branch name (the text filter's)`);
      assert.ok(!('note' in s) && !('dropped' in s) && !('merges' in (s.branches?.[0] ?? {})), `${x.id}: no drawer field in the list`);
      const real = x.stages.filter(g => g.state !== 'planned'), plan = x.stages.filter(g => g.state === 'planned');
      assert.deepEqual((s.stages ?? []).map(g => g.key), [...(x.phase === 'present' ? real.slice(-7) : []), ...plan].map(g => g.key), `${x.id}: the stages the row draws`);
      assert.equal(s.stages_cut ?? 0, x.phase === 'present' ? Math.max(0, real.length - 7) : 0);
    }
    const heavy = F.find(([x]) => x.phase === 'present' && x.stages.length > 8);
    assert.ok(heavy, 'a present row with a long stage history');
    const h = renderTab('roadmap', d, { project: 'kestrel', look: 'norn', rm: {}, now: Date.parse(d.generated) }), row = h.slice(h.indexOf(`id="rm-${heavy[0].id}"`)).split(/class="rmi /)[0];
    assert.match(row, new RegExp(`\\+${heavy[0].stages.filter(g => g.state !== 'planned').length - 7} earlier`));
    assert.match(row, new RegExp(`${heavy[0].spans.length} runs since`), 'the time line counts every run');
  } finally { await f.done(); }
});

test('?part=row is the drawer\'s node in full; a save\'s reply carries the slim tree and that part; the page asks it when the drawer opens', { timeout: 300000 }, async () => {
  const f = await fixture();
  try {
    bigRoadmap(f, 2);
    const d = (await f.get(U)).data, full = fullTree(f.pa.state), [[x]] = flat(full).filter(([n]) => n.phase === 'past' && n.branches.length);
    const r = await f.get(`${U}&part=row&id=${x.id}`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const { children, ...want } = x;
    assert.deepEqual({ ...r.data.row, generated: null }, { ...want, generated: null }, 'the node as the derive has it, no children');
    assert.ok(children.length === 0 && r.data.row.note.length > 100 && r.data.row.branches[0].merges.length, 'note, merges: the drawer\'s detail');
    assert.equal((await f.get(`${U}&part=row`)).status, 400, 'part=row needs its id');
    assert.equal((await f.get(`${U}&part=row&id=RM-9999`)).status, 404);
    const th = (await f.get(`${U}&part=row&id=${d.themes[0].id}`)).data.row;
    assert.match(th.note, /^tn0/, 'a theme\'s note');
    // the drawer: the list's node + its part; without the part no note is there to save over
    const ed = renderRmEditor(d, x.id, { row: r.data.row });
    assert.match(ed, new RegExp(`<textarea data-rme="note" rows="3" maxlength="4000">${r.data.row.note}</textarea>`));
    assert.deepEqual(rmEditBody('edit', d, x.id, { title: x.title, note: r.data.row.note, horizon: '' }, r.data.row), { error: 'Nothing changed.' }, 'the note the part had is no change');
    const e = await f.post('/api/roadmap/edit', { project: 'kestrel', id: x.id, rev: x.rev, note: 'short now' });
    assert.equal(e.status, 200, JSON.stringify(e.data));
    const it = flat(e.data.tree).find(([n]) => n.id === x.id)[0];
    assert.ok(!('note' in it) && Array.isArray(it.spans[0]), 'the reply\'s tree is the list\'s form');
    assert.equal(e.data.row.note, 'short now'); assert.equal(e.data.row.rev, it.rev);
    const html = fs.readFileSync(path.join(HERE, '..', 'engine', 'dash', 'index.html'), 'utf8');
    assert.match(html, /\/api\/roadmap\?project=\$\{encodeURIComponent\(S\.project\)\}&part=row&id=/, 'the drawer asks its node\'s part');
    assert.match(html, /rmEditBody\(act, S\.rmData, RE\.id, vals, RE\.row\)/); assert.match(html, /RE\.row = r\.row/);
  } finally { await f.done(); }
});
