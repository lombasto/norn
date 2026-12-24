// META-UX-BUILD S1: the Instructions view never blocks the dash - the scan runs in the worker thread (lib/guard-scan.mjs), the last
// view is served at once (kept on disk under the project state, so a restart is not cold), one rebuild at a time per project; the
// first answer is a small summary and each list comes as its own capped part (?part=); the page shows a "refreshing" chip.
// Sandbox only: the shared dash fixture (temp dirs, no real ~/.claude).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import wt from 'node:worker_threads';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { createDashboard } from '../engine/dash/server.mjs';
import { INS_PARTS, INS_CAPS, insSummary, insPart, contextParts } from '../engine/dash/insparts.mjs';
import { renderTab, loadTab, loadParts } from '../engine/dash/ui.mjs';
import { placeOf } from '../engine/lib/advisory.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const VIEW_FILE = 'instructions-view.json';

/** a big synthetic view: every list over its cap */
// the findings, rule advisories and hints carry places (doc-findings-view S2): the server refuses a kept view of the old form
function bigView() {
  const n = k => Array.from({ length: k }, (_, i) => i);
  const rules = ['prose', 'repeated', 'enforced', 'retired'].flatMap(st => n(55).map(i => ({ id: `${st}-${i}`, state: st, text: `rule ${st} ${i}`, homes: n(i % 3 + 1), repeats: i, home: { path: 'C:/r/CLAUDE.md', line: i + 1 } })));
  return { project: 'kestrel', day: '2026-11-14', method: 'm', sessions: 2, total: 10, standing: [], measured: null, checkins: [], managed: { files: 3, open: 300 },
    rows: n(3).map(i => ({ id: `r${i}`, path: `C:/r/F${i}.md`, name: `F${i}.md`, exists: true, tokens: 10, load: 'session' })),
    hints: n(200).map(i => ({ id: 'r0', places: [placeOf('C:/r/F0.md', i + 1)], kind: 'missing-path', text: `h${i}` })),
    suggest: n(700).map(i => ({ id: `S-${i}`, class: 'large', file: 'F0.md', head: 'x', saved_per_day: 700 - i, why: 'w', action: 'a' })),
    findings: n(300).map(i => ({ id: `A-${i}`, check: 3, severity: 'low', surface: 's', places: [placeOf(i % 2 ? 'C:/r/F0.md' : 'C:/r/F1.md', i + 1)], why: 'y', fix: { action: 'f' } })),
    rules: { rules, counts: { prose: 55, repeated: 55, enforced: 55, retired: 55 }, advisories: n(90).map(i => ({ id: `R-${i}`, key: i < 80 ? 'rule-several-homes' : 'rule-drift-path', severity: 'low', places: [placeOf('C:/r/F0.md')], why: 'w', source: 's', fix: { action: 'a' } })), cards: [] },
    evidence: { files: {} }, memory_map: null, audits: null };
}

test('the summary carries no list, only its count; each part is capped at what the page shows + its full count', () => {
  const v = bigView(), s = insSummary(v);
  for (const k of ['rows', 'hints', 'suggest', 'findings', 'rules', 'evidence']) assert.equal(s[k], undefined, `${k} is a part, not in the first answer`);
  assert.deepEqual(s.counts, { files: 3, hints: 200, suggest: 700, findings: 300, rules: 220, advisories: 90 });
  assert.equal(insSummary({ ...v, rows: [...v.rows, { ...v.rows[0], id: 'src', load: 'source' }] }).counts.files, 3, 'the tab Per file counts the files it lists: a source that only generates one is not among them');
  assert.equal(s.managed.open, 300);
  assert.deepEqual(INS_PARTS, ['files', 'repeats', 'findings', 'hints', 'suggest', 'items']);
  assert.equal(insPart(v, 'files').rows.length, 3);
  const sg = insPart(v, 'suggest');
  assert.equal(sg.suggest.length, INS_CAPS.suggest); assert.equal(sg.suggest_n, 700); assert.equal(sg.suggest[0].id, 'S-0');
  const h = insPart(v, 'hints'); assert.equal(h.hints.length, INS_CAPS.hints); assert.equal(h.hints_n, 200);
  const f = insPart(v, 'findings'); assert.equal(f.findings.length, INS_CAPS.findings); assert.equal(f.findings_n, 300);
  // doc-findings-view H3: the ladder left Context (Docs > Rules cuts its own part); the checks page's repeats part is the scan's repeated-correction cards
  assert.deepEqual(insPart(v, 'repeats'), { repeats: { cards: v.rules.cards || [] } });
  assert.throws(() => insPart(v, 'nope'), /unknown part/);
  // context-breakdown S2: a role's items part is cut from the kept view: capped, its full count, and no file read on the request path
  const items = Array.from({ length: 450 }, (_, i) => ({ kind: 'skill', name: `made-up-skill-${i}`, source: 'user', part: 'skills', chars: 40, tokens: 12, loaded_in: 3 }));
  const mv = { ...v, measured: { roles: [], parts: { worker: { run: 'RUN-1', total: 5400, parts: [{ key: 'skills', tokens: 5400, items }] } }, items: { worker: { runs: 3, n: 450, items } } } };
  const o = fs.openSync, rf = fs.readFileSync; let reads = 0;
  fs.openSync = (...a) => { reads++; return o(...a); }; fs.readFileSync = (...a) => { reads++; return rf(...a); };
  let ip, sm; try { ip = insPart(mv, 'items', { role: 'worker' }); sm = insSummary(mv); } finally { fs.openSync = o; fs.readFileSync = rf; }
  assert.equal(reads, 0, 'the summary and the items part read no file (no transcript on a request path)');
  assert.equal(ip.items_worker.items.length, INS_CAPS.items); assert.equal(ip.items_worker.n, 450);
  assert.equal(sm.measured.items, undefined); assert.equal(sm.measured.parts.worker.parts[0].n, 450); assert.equal(sm.measured.parts.worker.parts[0].items, undefined);
  assert.ok(JSON.stringify(insPart(v, 'suggest')).length < JSON.stringify(v.suggest).length / 10);
});

test('the page: a pending first scan shows the refreshing chip (never blank); parts load by themselves and their caps say so', async () => {
  const pend = renderTab('context', { project: 'kestrel', pending: true, refreshing: true });
  assert.match(pend, /id="ins-refreshing"/); assert.match(pend, /first scan/);
  const v = bigView(), s = { ...insSummary(v), at: '2026-11-14T10:00:00.000Z', refreshing: true };
  const first = renderTab('context', { ...s, sub: 'checks', parts_loading: true });   // META-UX-BUILD S4: the lists live on Context's checks page
  assert.match(first, /id="ins-refreshing"/); assert.match(renderTab('context', { ...s, sub: 'file', parts_loading: true }), /id="context-sub-loading"/);
  assert.equal((first.match(/class="small mute inspart">loading/g) || []).length, 2, 'each list part shows its own loading line (the files are in Per file; S5: hints + Tighten are Slop rows)');
  const calls = [];
  const parts = await loadParts('context', 'kestrel', { ...s, sub: 'checks' }, async u => { calls.push(u); return insPart(v, new URL(u, 'http://x').searchParams.get('part')); });
  assert.deepEqual(calls, contextParts('checks').map(k => `/api/instructions?project=kestrel&part=${k}`));
  assert.deepEqual(contextParts('checks'), ['files', 'repeats', 'findings']);
  const html = renderTab('context', { ...s, sub: 'checks', refreshing: false, ...parts });
  assert.doesNotMatch(html, /id="ins-refreshing"/); assert.doesNotMatch(html, /inspart">loading/);
  assert.match(html, /data-go="slop" data-gosub="fix"/, 'S5: Hints + Tighten moved to Slop, one link away');
  assert.match(html, /showing 120 of 300 · Slop lists every one/, 'no page is called the Guard');
  assert.match(html, /id="ins-repeats"/); assert.doesNotMatch(html, /id="ins-ladder"/, 'H3: the ladder (its rules and their findings) left for Docs > Rules');
  // loadTab: the summary; parts already fetched for this view (same project + at) paint at once (S3: a file opens in the Docs reader)
  const got = [];
  const d = await loadTab('context', 'kestrel', async u => { got.push(u); return s; }, { sub: 'checks', parts: { context: { key: `kestrel|${s.at}|checks`, data: parts } } });
  assert.deepEqual(got, ['/api/instructions?project=kestrel']);
  assert.equal(d.parts_loading, false); assert.equal(d.rows.length, 3);
  const d2 = await loadTab('context', 'kestrel', async () => s, { sub: 'checks', parts: { context: { key: 'kestrel|older', data: parts } } });
  assert.equal(d2.parts_loading, true, 'a new view: its parts are fetched again'); assert.equal(d2.rows, undefined);
});

test('GET /api/instructions never scans in the handler: pending at once, the worker lands, parts on request, the view on disk, a restart is warm', { timeout: 180000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: 60000 } });
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n\nRead `docs/missing.md` first.\n\n- {{policy}} <!-- policy:checkin -->\n');
    const a = await f.get('/api/instructions?project=kestrel');   // pending: an answer that had waited for the scan would carry its view
    assert.equal(a.status, 200); assert.equal(a.data.pending, true); assert.equal(a.data.refreshing, true);
    const b = await f.get('/api/instructions?project=kestrel');
    assert.equal(b.data.pending, true, 'still the one rebuild');
    let s = a.data;
    for (let i = 0; s.pending && i < 1200; i++) { await sleep(100); s = (await f.get('/api/instructions?project=kestrel')).data; }
    assert.equal(s.pending, false); assert.equal(s.refreshing, false); assert.ok(Date.parse(s.at));
    assert.equal(s.rows, undefined); assert.ok(s.counts.files >= 1);
    const files = (await f.get('/api/instructions?project=kestrel&part=files')).data;
    const row = files.rows.find(r => r.path.endsWith('/CLAUDE.md') && r.where === 'repo');
    assert.ok(row);
    assert.ok((await f.get('/api/instructions?project=kestrel&part=hints')).data.hints.some(h => /missing\.md/.test(h.text)));
    assert.equal((await f.get('/api/instructions?project=kestrel&part=nope')).status, 400);
    assert.match((await f.get('/api/docs?project=kestrel&part=rules')).data.rules.rules.find(r => /^POLICY/.test(r.text))?.text ?? 'no policy line', /caps 2 Claude \/ 5 Codex/, 'the worker gets the machine budget: the policy line names the caps in force');
    assert.deepEqual((await f.get('/api/instructions?project=kestrel&part=items&role=worker')).data.items_worker, { role: 'worker', runs: 0, n: 0, items: [], use: null }, 'context-breakdown S2+S3: a role\'s items part and its use (none measured here)');
    const one = (await f.get(`/api/docs?project=kestrel&part=file&file=${row.id}`)).data.doc;
    assert.match(one.text, /# Rules/); assert.ok(Array.isArray(one.findings), 'the open file carries its own findings');
    const head = (await f.get('/api/guard?project=kestrel&part=header')).data; assert.deepEqual([head.pending, head.scanned], [false, s.at], 'the header reads the same scan and says when it was made');
    const disk = JSON.parse(fs.readFileSync(path.join(f.pa.state, VIEW_FILE), 'utf8'));
    assert.equal(disk.at, s.at); assert.ok(disk.v.rows.some(r => r.id === row.id));
    // a restart on the same state: content at once from disk, no pending
    const app2 = createDashboard({ projects: [f.pa, f.pb], machine: { home: f.root }, budgetFile: f.budgetFile, platform: {}, insTtlMs: 60000 });
    await new Promise(r => app2.server.listen(0, '127.0.0.1', r));
    try {
      const u2 = `http://127.0.0.1:${app2.server.address().port}`;
      const w = await (await fetch(`${u2}/api/instructions?project=kestrel`)).json();
      assert.equal(w.pending, false); assert.equal(w.at, s.at); assert.equal(w.refreshing, false, 'a fresh view on disk: no rebuild');
      assert.equal((await (await fetch(`${u2}/api/docs?project=kestrel&part=file&file=${row.id}`)).json()).doc.key, row.id, 'the file reader works from the disk view');
    } finally { await app2.close(); }
  } finally { await f.done(); }
});

test('a stale view is served at once while ONE rebuild runs; the rebuild ends with a new view', { timeout: 180000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: -1 } });   // -1, not 0: always stale, a view built in this very millisecond too (INS-RACE)
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n');
    // dash-process P3: a rebuild waits 10 x the last scan of this process; a view kept on disk (no scan yet) is stale on the ttl alone
    fs.mkdirSync(f.pa.state, { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, VIEW_FILE), JSON.stringify({ v: bigView(), paras: [], at: new Date(Date.now() - 1000).toISOString(), hash: 'h0' }));
    const x = (await f.get('/api/instructions?project=kestrel')).data;   // ttl -1: stale -> served at once + a rebuild runs
    assert.equal(x.refreshing, true); assert.equal(x.pending, false); assert.ok(Date.parse(x.at));
    const at0 = x.at, y = (await f.get('/api/instructions?project=kestrel')).data;
    assert.equal(y.refreshing, true); assert.equal(y.at, at0, 'no second rebuild while one runs');
    let z = y;
    for (let i = 0; z.at === at0 && i < 1200; i++) { await sleep(100); z = (await f.get('/api/instructions?project=kestrel')).data; }
    assert.ok(Date.parse(z.at) > Date.parse(at0));
  } finally { await f.done(); }
});

// INS-RACE: the fixture's "always stale" ttl must hold for a view built in this very millisecond too (CI: a GET that landed in
// the view's `at` millisecond started no rebuild). The clock is pinned to the kept view's `at` for that one GET.
test('"always stale": a view built in the same millisecond as the GET is served stale and starts a rebuild', { timeout: 180000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: -1 } });   // -1, not 0: always stale, a view built in this very millisecond too (INS-RACE)
  const at = new Date().toISOString(), now = Date.now;
  try {
    fs.mkdirSync(f.pa.state, { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, VIEW_FILE), JSON.stringify({ v: bigView(), paras: [], at, hash: 'h0' }));
    Date.now = () => Date.parse(at);
    let x;
    try { x = (await f.get('/api/instructions?project=kestrel')).data; } finally { Date.now = now; }
    assert.equal(x.pending, false); assert.equal(x.at, at);
    assert.equal(x.refreshing, true, 'same millisecond as `at`: still stale, a rebuild runs');
  } finally { Date.now = now; await f.done(); }
});

// CI-HANG-B7F6833 R2: close() ends every worker the server started - the instructions worker too, not only the account refresh.
// CI-RED-ADFF31D: a thread has ended at its 'exit' (the thread is joined); an async_hooks destroy comes a loop turn or more
// later (Node's deferred destroy queue), so it is not the oracle. Every Worker the server constructs is tracked through the
// worker_threads export (syncBuiltinESMExports: the server's live import binding sees the subclass).
test('close() ends a running instructions worker: no worker thread is left alive after close', { timeout: 60000 }, async () => {
  const Real = wt.Worker, started = [];
  wt.Worker = class extends Real { constructor(...a) { super(...a); const t = { exited: false }; started.push(t); this.once('exit', () => { t.exited = true; }); } };
  syncBuiltinESMExports();
  const f = await fixture({ dash: { insTtlMs: 60000, accountRefresh: false } });
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n');
    assert.equal((await f.get('/api/instructions?project=kestrel')).data.pending, true, 'a scan is running');
    assert.ok(started.length >= 1, 'the scan runs in a worker thread');
    await f.app.close();
    const alive = started.filter(t => !t.exited).length;
    assert.equal(alive, 0, `${alive} worker thread(s) still alive after close()`);
  } finally { wt.Worker = Real; syncBuiltinESMExports(); await f.done(); }
});
