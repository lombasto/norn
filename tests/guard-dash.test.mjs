// META-TEND P6: the Guard on the dashboard - GET /api/guard (a sandboxed fixture: temp HOME, no real ~/.claude) over SloppaChoppa's
// open BLOCK findings, the tests advisories and the instruction scan (a worker, never on the request path); the Guard tab; the chips
// in place on Agents, Docs and Settings; pop-ups ship off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { guardGet, guardRow, guardPage } from './helpers/guard-page.mjs';
import { advisory, placeOf } from '../engine/lib/advisory.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { MORE, renderMore } from '../engine/dash/shell.mjs';
import { guardSummary, guardPart } from '../engine/dash/guardparts.mjs';
import { guardRows, guardView } from '../engine/lib/guardview.mjs';
import { explainOf } from '../engine/lib/slop/check.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { record } from '../engine/lib/records.mjs';
import { refusalsFile, withRefusals } from '../engine/lib/scope.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('GET /api/guard: code, tests and the instruction scan in one ranked list, each with the tab that fixes it; pop-ups off', { timeout: 180000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    fs.mkdirSync(path.join(S, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(S, 'tests', 'advisories.json'), JSON.stringify({ at: new Date().toISOString(), list: [advisory({ phase: 'TESTS', key: 'tests-copy-paste', severity: 'medium', surface: 'test file', places: [placeOf('tests/a.test.mjs')], why: 'copy-paste', source: 't', fix: { tier: 'flag', kind: 'drafts', action: 'look' } })] }));
    let g0 = await guardGet(f, 'header');   // S2b: the rows and counts as the header reads them; the whole row and the page from their parts
    assert.ok(g0.rows.every(r => !r.new), 'while the instruction scan is pending there is no baseline yet: nothing is new');
    await guardGet(f, 'summary');   // dash-process P3: the header asks for no scan; the Slop page's summary does
    for (let i = 0; g0.pending && i < 1200; i++) { await sleep(100); g0 = await guardGet(f, 'header'); }
    assert.equal(g0.pending, false, 'the instruction scan lands from its worker');
    assert.ok(g0.rows.some(r => r.type === 'tests') && g0.rows.every(r => !r.new), 'the first full scan is the baseline: nothing in it is new');
    assert.ok(fs.existsSync(path.join(S, 'advisory', 'guard-baseline.json')));
    await sleep(5);
    fs.mkdirSync(path.join(S, 'slop'), { recursive: true });
    fs.writeFileSync(path.join(S, 'slop', 'holds.json'), JSON.stringify({ 'feat/x': { lane: 'seabed', run: 'RUN-1', base: 'a', head: 'b', at: new Date().toISOString(),
      blocks: [{ rule: 'K2', level: 'BLOCK', file: 'engine/a.mjs', line: 4, msg: 'an empty catch', fp: 'fp1' }] } }));
    const g = await guardGet(f, 'header'), sum = await guardGet(f, 'summary'), types = (await guardGet(f, 'types')).types.rows;
    const code = g.rows.find(r => r.type === 'code');
    assert.deepEqual([code.severity, code.go], ['high', { tab: 'slop', jump: 'slop-S-fp1' }], 'a branch block opens its own Slop row (its run may have ended)');
    assert.equal(code.new, true, 'first seen after the baseline = new');
    assert.deepEqual((await guardRow(f, code.id)).explain, { ...explainOf('K2'), waiver: 'norn rec add waiver --rule K2 --scope fp1 --why "<why it may stay>"' }, 'RM-27: the row explains its rule and names the waiver path');
    assert.equal(g.rows[0].id, code.id, 'the new blocker ranks first');
    assert.ok(g.rows.some(r => r.type === 'tests' && r.go.tab === 'tests' && !r.new), 'a baseline row stays not new on a later scan');
    assert.deepEqual(g.voice, { popups: 'off', daily_cap: 3, mood_colour: true, mood_face: true, mood_frenzy: true, mood_top: 100, mood_uneasy: 25, mood_angry: 50, mood_furious: 75 },
      'pop-ups ship off (DIR-36); the header part carries the mood defaults in voice (RM-b-33)');
    assert.equal(types.find(t => t.type === 'code').open, 1);
    assert.deepEqual(sum.errors, []);
    assert.ok(sum.ledger && Number.isInteger(sum.ledger.prose), 'the rule ledger summary');
    assert.ok(fs.existsSync(path.join(S, 'advisory', 'seen.json')), 'first_seen lives in the one seen store');
    // META-UX-BUILD S2: the page = the summary + one sub-view's part at a time; every sub-view together shows what the one page did
    const html = await guardPage(f);
    // bddb2b4c (ui-spend-slop): no banner (slop-orc / slop-line); the page head and its sub-view switch lead
    for (const id of ['slop-head', 'slop-subs', 'slop-types', 'slop-ledger', 'slop-rows', `slop-${code.id}`]) assert.ok(html.includes(`id="${id}"`), id);
    assert.match(html, /data-go="slop" data-gojump="slop-S-fp1"/);
    for (const s of [explainOf('K2').what, explainOf('K2').why, 'norn rec add waiver --rule K2 --scope fp1']) assert.ok(html.includes(s.replace(/"/g, '&quot;')), `RM-27: the Slop row shows ${s}`);
    // bddb2b4c: the pop-up line and the call / mute menu left the page with the banner; pop-ups stay a Settings row (policy.voice.popups)
    assert.ok(!/Pop-ups:|data-act="orc-/.test(html), 'no pop-up line, no orc menu on the Slop page');
    // a chip in place on the run that owns the block (Runs reads the header part)
    const ag = { ...(await f.get('/api/agents?project=kestrel')).data, top: [], guard: g };
    assert.match(renderTab('runs', ag, { project: 'kestrel' }), /id="node-RUN-1"[^]*?Slop finding/);
    // a chip in place on the Settings class row a model advice is about
    const set = { ...(await f.get('/api/settings?project=kestrel')).data, guard: { rows: [{ id: 'M-1', type: 'models', cls: 'chores', severity: 'medium', why: 'Chores on a top model' }] } };
    assert.match(renderTab('settings', set, { project: 'kestrel' }), /id="grp-executors-routing-chores"[^>]*><div class="sl"><b>Chores<\/b> <button class="lnk gchip" data-go="spend" data-gosub="advice"/);
    assert.equal((await f.get('/api/guard?project=all&part=header')).status, 400, 'one project');
  } finally { await f.done(); }
});

test('Slop sits in More under Health beside Usage, Tests, Code and Context; chips in place on Docs', () => {
  assert.deepEqual(MORE.find(g => g[0] === 'Health')[1], ['spend', 'slop', 'tests', 'code', 'context']);
  assert.match(renderMore('slop', {}), /data-tab="slop" aria-current="page"/);
  // META-UX-BUILD S3: the Docs list carries each file's finding count (the same scan findings the Guard lists)
  const docs = renderTab('docs', { files: 2, groups: [{ id: 'project', label: 'Project docs', n: 2, rows: [{ key: 'doc-0', name: 'Plan', path: 'P', exists: true, findings: 0 }, { key: 'doc-1', name: 'Spec', path: 'S', exists: true, findings: 1 }] }] }, {});
  assert.match(docs, /id="docf-doc-1"[^]*?Spec[^]*?<span class="gchip"[^>]*><span class="chip warn">1 finding<\/span>/);
  assert.ok(!docs.split('id="docf-doc-1"')[0].includes('class="gchip"'), 'no chip on a file without findings');
});

// doc-findings-view S3: a Slop row's places open Docs at the place with the finding pinned (data-gofinding: index.html goTo sets &find=);
// a record place opens the record
test('Slop\'s place links: a file place opens Docs pinned at its line, a record place opens the record', () => {
  const a = advisory({ phase: 'P3', key: 'rule-several-homes', severity: 'medium', surface: 'rule', subject: 'R-1', why: 'the same rule in 3 places', source: 's', fix: { tier: 'card', action: 'keep one', kind: 'drafts' },
    places: [placeOf('C:/r/CLAUDE.md', 19, null, 'copy'), placeOf('C:/r/RULES.md', 7, null, 'home'), placeOf('records:DIR-43')] });
  const g = { ...guardView(guardRows({ ins: { rows: [{ id: 'claude', path: 'C:/r/CLAUDE.md' }], rules: { advisories: [a] } } })), project: 'kestrel', pending: false, slop: true, voice: {}, errors: [] };
  const html = renderTab('slop', { ...guardSummary(g), sub: 'fix', limit: 40, ...guardPart(g, 'fix', 40, 'rule-several-homes|drafts'), parts_loading: false }, { project: 'kestrel' });
  assert.match(html, new RegExp(`<button class="lnk" data-go="docs" data-goins="path:C:/r/CLAUDE\\.md" data-goline="19" data-gofinding="${a.id}">r/CLAUDE\\.md:19</button>, <button class="lnk" data-go="docs" data-goins="path:C:/r/RULES\\.md" data-goline="7" data-gofinding="${a.id}">r/RULES\\.md:7</button>, <a class="rid r-dir" href="#" data-rid="DIR-43" data-project="kestrel">DIR-43</a>`));
});

// RM-27: on a phone the explanation opens under its row and nothing scrolls sideways (the waiver command wraps)
test('the Slop row explains its finding on a phone: what / why / what to do / the waiver path, no sideways scroll', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    const S = f.pa.state;
    fs.mkdirSync(path.join(S, 'slop'), { recursive: true });
    fs.writeFileSync(path.join(S, 'slop', 'holds.json'), JSON.stringify({ 'feat/a-rather-long-branch-name-for-a-phone': { lane: 'seabed', run: 'RUN-1', base: 'a', head: 'b', at: new Date().toISOString(),
      blocks: [{ rule: 'K2', level: 'BLOCK', file: 'engine/lib/some/deep/folder/a-module-with-a-long-name.mjs', line: 4, msg: 'an empty catch', fp: '0123456789abcdef' }] } }));
    await guardGet(f, 'summary');   // the summary asks for the scan (the header does not), as in the test above
    let g = await guardGet(f, 'header');   // the instruction scan lands from its worker first, as in the test above
    for (let i = 0; g.pending && i < 1200; i++) { await sleep(100); g = await guardGet(f, 'header'); }
    assert.ok((await guardRow(f, 'S-0123456789abcdef'))?.explain, 'the API row carries the explanation');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=fix`, 60000);
    assert.ok(await pg.until(`!!document.querySelector('#slop-S-0123456789abcdef .sexplain')`, 60000), 'the row and its explanation are painted');
    // open, read and measure in ONE evaluation: a stream re-render between separate evaluations rebuilds the row with its details
    // closed, and a closed details' text is not in innerText (CI 44730970218, both OSes)
    const { text, width } = JSON.parse(await pg.ev(`(() => { document.querySelectorAll('#slop-sub details').forEach(d => { d.open = true; });
      return JSON.stringify({ text: document.querySelector('#slop-S-0123456789abcdef .sexplain').innerText, width: document.documentElement.scrollWidth }); })()`));
    for (const s of [explainOf('K2').what, explainOf('K2').fix, 'norn rec add waiver --rule K2 --scope 0123456789abcdef']) assert.ok(text.includes(s), s);
    assert.equal(width, 390, 'no sideways scroll on a phone');
  } finally { await pg.close(); await f.done(); }
});

// owner 11-24: a refusal is an open finding only while it can still change something; a lane that moved on keeps it in the run's drawer
test('GET /api/guard: a refusal of a lane that moved on is in no row and no count, still in its run drawer; a live run keeps its row', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, at = new Date().toISOString(), ref = run => JSON.stringify({ at, run, lane: null, tool: 'Write', target: 'C:/x/y.txt', why: 'outside the run' });
    fs.mkdirSync(path.dirname(refusalsFile(S)), { recursive: true });
    fs.writeFileSync(refusalsFile(S), [ref('RUN-1'), ref('RUN-2')].join('\n') + '\n');   // RUN-1: seabed, ended, its lane's last run; RUN-2: render, running
    const refs = g => g.rows.filter(r => r.id.startsWith('R-')).map(r => r.run).sort();
    const g1 = await guardGet(f, 'header'), t1 = (await guardGet(f, 'types')).types.rows;
    assert.deepEqual(refs(g1), ['RUN-1', 'RUN-2'], 'the last unlanded run of a lane and a running run: both open');
    record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'seabed' } });   // seabed moves on
    const g2 = await guardGet(f, 'header'), t2 = (await guardGet(f, 'types')).types.rows;
    assert.deepEqual(refs(g2), ['RUN-2'], 'the moved-on lane\'s refusal left the rows');
    assert.equal(g2.total, g1.total - 1, 'and every count');
    assert.equal(t2.find(t => t.type === 'code').open, t1.find(t => t.type === 'code').open - 1);
    const feed = await withRefusals({ events: [], cursor: {} }, S, 'RUN-1', {});
    assert.deepEqual(feed.events.map(e => e.summary), ['refused by Norn: outside the run'], 'still in RUN-1\'s drawer');
  } finally { await f.done(); }
});

// an archived lane is settled: nothing is fixed on its branch and no run of it resumed. 352 of one project's 682 open findings were about lanes archived up to four weeks before
test('GET /api/guard: a finding on two lines of a held branch is one row with both; once the lane is archived, neither its blocks nor its refused calls are in any row or count, and none is counted as closed', { timeout: 180000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, at = new Date().toISOString(), block = line => ({ rule: 'R2', level: 'BLOCK', file: 'engine/a.mjs', line, msg: '`norn beat` is not a norn command', fp: 'fp1' });
    fs.mkdirSync(path.join(S, 'slop'), { recursive: true });
    fs.writeFileSync(path.join(S, 'slop', 'holds.json'), JSON.stringify({ 'feat/x': { lane: 'seabed', run: 'RUN-1', base: 'a', head: 'b', at, blocks: [block(4), block(9)] } }));
    fs.writeFileSync(path.join(S, 'slop', 'checks.jsonl'), JSON.stringify({ branch: 'feat/x', lane: 'seabed', run: 'RUN-1', base: 'a', head: 'b', at, findings: [block(4), block(9)] }) + '\n');
    fs.mkdirSync(path.dirname(refusalsFile(S)), { recursive: true });
    fs.writeFileSync(refusalsFile(S), JSON.stringify({ at, run: 'RUN-1', lane: 'seabed', tool: 'Write', target: 'C:/x/y.txt', why: 'outside the run' }) + '\n');   // the lane's last run, ended
    const code = async () => { const g = await guardGet(f, 'header'); return [g.rows.filter(r => r.type === 'code').map(r => r.id.replace(/^R-.*/, 'R')), (await guardGet(f, 'types')).types.rows.find(t => t.type === 'code').open, g.total]; };
    await guardGet(f, 'summary'); for (let i = 0; i < 1200 && (await guardGet(f, 'header')).pending; i++) await sleep(100);   // the closed findings are counted once the instruction scan has landed
    const [ids, open, total] = await code(), past = async () => { const { opened7, closed7 } = (await guardGet(f, 'types')).types.hist.types.code ?? { opened7: 0, closed7: 0 }; return [opened7, closed7]; };
    assert.deepEqual(await past(), [1, 0], 'Per type: 7 days: +1 / -0');
    assert.deepEqual([ids, open], [['S-fp1', 'R'], 2], 'one finding, though it stands on two lines, and the refused call');
    assert.deepEqual((await guardRow(f, 'S-fp1')).places, [{ file: 'engine/a.mjs', line: 4 }, { file: 'engine/a.mjs', line: 9 }], 'the row names both lines');
    record(S, { kind: 'lane', ev: 'archive', id: 'L:seabed', by: 'owner', data: { why: 'over', override: 'a test' } });
    assert.deepEqual(await code(), [[], 0, total - 2], 'the archived lane left the rows, its type and the badge');
    assert.deepEqual(await past(), [0, 0], 'its finding left with the branch: nobody fixed it, so it is not a closed one');
  } finally { await f.done(); }
});
