// RM-34 on the dashboard: each Lanes row says why the lane exists (its objective + source links, or the 'no recorded driver' chip),
// the Docs reader opens a lane's brief, and each Runs row carries its lane (lane · stage; "check-in" for a check-in) on the line
// under the session's id + name. MAIL-29: each row's type word (its tooltip = the deciding signal), the output words in
// the open row, and the type filter beside the groups (URL &type=). Sandbox only: the shared dash fixture (temp dirs) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { LANE_SHOW } from '../engine/dash/pages/lanes.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// gen: a roadmap item links it and its run ran a brief; render: a directive scoped to it; seabed: nothing -> the finding
function drivers(f) {
  const S = f.pa.state, briefs = path.join(S, 'briefs');
  fs.mkdirSync(briefs, { recursive: true });
  const theme = record(S, { kind: 'item', ev: 'create', by: 'owner', data: { title: 'Maps', kind: 'theme' } }, { views: false }).id;
  const rm = record(S, { kind: 'item', ev: 'create', by: 'owner', data: { title: 'Relief maps for every survey', kind: 'item', parent: theme, horizon: 'now', links: ['lane:gen'] } }, { views: false }).id;
  fs.writeFileSync(path.join(briefs, 'task-gen-S1-brief.md'), `# task gen S1 (${rm}) - relief maps the owner can read at a glance\n\nbody\n`);
  record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1', brief: path.join(briefs, 'task-gen-S1-brief.md') } });
  const dir = record(S, { kind: 'directive', ev: 'create', by: 'owner', data: { text: '## 2. Render the seabed in colour\nmore words', scope: ['render'], via: 'cli' } }).id;
  return { rm, dir };
}

test('the Lanes rows: an RM source, a DIR source and none (the finding); the brief opens in the Docs reader, nothing outside briefs_dir does', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const { rm, dir } = drivers(f);
    // lanes-size S1: the row names its roadmap items (rm); the driver comes with the lane's details (GET /api/lane), drawn in its open row
    const { data } = await f.get('/api/lanes?project=kestrel'), det = {};
    for (const n of ['gen', 'render', 'seabed']) det[n] = (await f.get(`/api/lane?project=kestrel&lane=${n}`)).data;
    const by = n => det[n];
    assert.deepEqual(data.lanes.find(l => l.name === 'gen').rm, [rm]); assert.equal(data.rm_titles[rm], 'Relief maps for every survey');
    assert.equal(by('gen').driver.objective, 'Relief maps for every survey');
    assert.deepEqual(by('gen').driver.sources.map(s => s.kind + ':' + s.id), [`rm:${rm}`, 'brief:task-gen-S1-brief.md']);
    assert.deepEqual(by('render').driver.sources.map(s => s.kind + ':' + s.id), [`dir:${dir}`]);
    assert.equal(by('render').driver.objective, 'Render the seabed in colour');
    assert.deepEqual(by('seabed').driver, { objective: null, sources: [], finding: 'no recorded driver' });
    const row = n => renderTab('lanes', data, { project: 'kestrel', now: Date.now(), laneOpen: new Set([`kestrel:${n}`]), laneDetail: `kestrel:${n}`, laneDet: det[n] }).match(new RegExp(`id="lane-${n}"[^]*?</article>`))[0];
    assert.match(row('gen'), /<details class="lane-why"><summary title="Relief maps for every survey">Relief maps for every survey<\/summary>/);
    assert.match(row('gen'), new RegExp(`<a class="lane-src" data-rid="${rm}" href="\\?project=kestrel&amp;tab=roadmap#rm-${rm}"`));
    assert.match(row('gen'), /data-go="docs" data-goins="brief:task-gen-S1-brief.md"[^>]*>brief</);
    assert.match(row('render'), new RegExp(`data-rid="${dir}"[^>]*>${dir}</a>`));
    assert.match(row('seabed'), /class="lane-why"><span class="chip[^"]*">no recorded driver/);
    const doc = await f.get('/api/docs?project=kestrel&part=file&file=' + encodeURIComponent('brief:task-gen-S1-brief.md'));
    assert.equal(doc.status, 200); assert.match(doc.data.doc.text, /relief maps the owner can read/);
    for (const bad of ['brief:..\\kestrel.json', 'brief:../x.md', 'doc:../../etc/passwd']) assert.notEqual((await f.get('/api/docs?project=kestrel&part=file&file=' + encodeURIComponent(bad))).status, 200, bad);
  } finally { await f.done(); }
});

// MAIL-29: a planner lane (design, documents to its notes) next to gen (build, code)
function sketch(f) {
  const S = f.pa.state;
  record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'sketch' } });
  record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'sketch', stage: 'plan', agent: 'planner', notes: path.join(S, 'notes', 'sketch', 'NOTES.md') } });
  return () => { fs.mkdirSync(path.join(S, 'notes', 'sketch'), { recursive: true }); fs.writeFileSync(path.join(S, 'notes', 'sketch', 'PLAN.md'), '# plan\n'); };
}

test('the Lanes rows: a type chip naming its signal and the output in words; the type filter', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    drivers(f); const writes = sketch(f);
    const { data } = await f.get('/api/lanes?project=kestrel'), by = n => data.lanes.find(l => l.name === n), det = async n => (await f.get(`/api/lane?project=kestrel&lane=${n}`)).data;   // lanes-size S1: the output comes with the lane's details
    const empty = await det('sketch'); writes(); const sketchDet = await det('sketch'), genDet = await det('gen');
    assert.deepEqual(by('sketch').lane_type, { type: 'design', signal: `${by('sketch').run}: agent planner` });
    assert.equal(sketchDet.output.kind, 'documents');
    assert.match(sketchDet.output.text, /^documents → (.+\/)?notes\/sketch\/ \(not in git; backed up only if the ledger is on\)$/);
    assert.equal(by('gen').lane_type.type, 'build');
    // where the output goes, never whether it is merged (that is the lane's state, its delivery fact): no "· no PR yet" after it
    assert.match(genDet.output.text, /^code → PR to [^·]+$/);
    assert.equal(by('seabed').lane_type.type, null, 'a run with no stage, brief, item or commit: no type');
    // a row's story is drawn open with its details loaded
    const lanes = data.lanes, dets = { gen: genDet, sketch: sketchDet };
    const ALL = LANE_SHOW.map(g => g[0]), html = renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now(), laneShow: ALL });
    const row = n => renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now(), laneShow: ALL, laneOpen: new Set([`kestrel:${n}`]), laneDetail: `kestrel:${n}`, laneDet: dets[n] ?? null }).match(new RegExp(`id="lane-${n}"[^]*?</article>`))?.[0];
    // the type is a quiet word by the name (its signal the title); "no type" shows once, as a filter count (SPEC 4.2 item 4)
    assert.match(row('gen'), /<span class="ltype small mute" title="type from RUN-\d+: stage S1">build<\/span>/);
    // ui-pass S4: the story's Landed line = the PR track of the state's delivery fact when it has one (the PR said once), else the folder its
    // documents are in; gen has no deliverable record and no PR, and says that - where its code would go is not what landed
    assert.ok(!by('gen').said.some(x => x.key === 'delivery'), 'gen delivered nothing yet');
    assert.match(row('gen'), /<div class="ls-landed"><dt>Landed<\/dt><dd><span class="mute">no pull request on record<\/span><\/dd>/);
    dets.sketch = empty; assert.match(row('sketch'), /<dt>Landed<\/dt><dd><span class="mute">no pull request on record<\/span><\/dd>/, 'no document written yet: none landed'); dets.sketch = sketchDet;
    assert.match(row('sketch'), /title="type from RUN-\d+: agent planner">design<\/span>[^]*<span class="lane-out">documents → [^<]*notes\/sketch\/ \(not in git; backed up only if the ledger is on\)<\/span>/);
    assert.doesNotMatch(row('seabed'), /no type/, 'no amber "no type" chip on the row');
    assert.match(html, /data-type="no type" aria-pressed="false">no type <b>2<\/b>/, 'seabed and render, counted once in the filter');
    assert.match(html, /aria-label="Lane type"><button class="hf" data-act="lane-type" data-type="build" aria-pressed="false">build <b>1<\/b><\/button><button class="hf" data-act="lane-type" data-type="design" aria-pressed="false">design <b>1<\/b>/);
    const only = renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now(), laneShow: ALL, laneType: 'design' });
    assert.ok(only.includes('id="lane-sketch"') && !only.includes('id="lane-gen"') && !only.includes('id="lane-seabed"'), 'the filter keeps one type');
    assert.match(only, /data-type="design" aria-pressed="true">design <b>1<\/b>/);
    const none = renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now(), laneShow: ['needs'], laneType: 'audit' });
    assert.match(none, /data-type="audit" aria-pressed="true">audit <b>0<\/b>/, 'a picked type with no row keeps its chip, so a tap can clear it');
    assert.match(none, /No lanes under these filters\./);
  } finally { await f.done(); }
});

test('the Runs page: a row\'s lane - a worker (lane · stage, linked to its row), a MERGE, a check-in; the agent cell holds the dwarf (else the kind word)', () => {
  const tree = [
    { id: 'RUN-7', dwarf: 'oin', kind_word: null, kind: 'worker', state: 'running', executor: 'claude', lane: 'gen', stage: 'S1', project: 'kestrel', started: new Date().toISOString(), children: [], helpers: { n: 1, running: 0, tokens: 1200 } },
    { id: 'RUN-8', dwarf: null, kind_word: 'merge', kind: 'worker', state: 'exited', outcome: 'done', executor: 'claude', lane: 'gen', stage: 'MERGE', project: 'kestrel', started: new Date().toISOString(), children: [] },
    { id: 'RUN-9', dwarf: null, kind_word: 'check-in', kind: 'checkin', state: 'exited', outcome: 'done', executor: 'claude', lane: 'checkin', project: 'kestrel', started: new Date().toISOString(), children: [] },
  ];
  const dwarves = { oin: { id: 'oin', name: 'Óin' } }, html = renderTab('runs', { tree, dwarves }, { project: 'kestrel', now: Date.now() }), node = id => html.split('id="node-').find(x => x.startsWith(`${id}"`));
  // a8b060ac: Runs is one table again (a row's cells are <td>), and the run document is the drawer of the picked row (ctx.run)
  assert.match(node('RUN-7'), /<td class="rlane" data-label="lane"><a class="lanelink" data-act="rid" data-rid="L:gen" href="\?project=kestrel&tab=lanes&show=needs,running,stopped,waiting,planned,land,away,parked,today,old,archived">gen<\/a> · S1<\/td>/);
  // ff1f96e9 (R1): the run cell holds the id (ui-pass S5: and its Feed cue), the agent cell the dwarf
  assert.match(node('RUN-7'), /<td class="rwho" data-label="run"><span class="id">RUN-7<\/span> <button class="lnk rcue" data-act="run-feed"[^>]*>Feed ›<\/button> <\/td>\s*<td class="ragent" data-label="agent"> <a class="aname" href="\?tab=dwarves&amp;dwarf=oin" data-dwarf="oin">Óin<\/a><\/td>/);
  assert.match(node('RUN-8'), /<td class="rwho" data-label="run"><span class="id">RUN-8<\/span> <button class="lnk rcue" data-act="run-feed"[^>]*>Feed ›<\/button> <\/td>\s*<td class="ragent" data-label="agent"> <span class="mute">merge<\/span><\/td>/, 'no dwarf: the kind word');
  assert.match(renderTab('runs', { tree, dwarves }, { project: 'kestrel', now: Date.now(), run: 'RUN-7' }), /id="run-doc" data-run="RUN-7"[^]*?<span class="mute">helpers<\/span><span>1, 1,200 tok<\/span>/, 'the helpers in the run document');
  assert.match(node('RUN-8'), /<span class="chip done">done<\/span>[^]*?<td class="rlane" data-label="lane"><a [^>]*>gen<\/a> · MERGE<\/td>/);
  assert.match(node('RUN-9'), /<td class="rlane" data-label="lane">check-in<\/td>/);
  // runs-size S2c: a row's lane card is the answer's lane_cards (by project and lane), put back with the row's stage; a check-in has none,
  // and a card on the row itself is no answer's shape: not read
  const gen = { lane: 'gen', objective: 'relief maps', type: 'build', last: null, next: null }, cardHtml = renderTab('runs', { tree, dwarves, lane_cards: { kestrel: { gen } } }, { project: 'kestrel', now: Date.now() });
  const cnode = id => cardHtml.split('id="node-').find(x => x.startsWith(`${id}"`));
  assert.match(cnode('RUN-7'), /<td class="rlane" data-label="lane"><span class="lhov"><a class="lanelink"[^>]*>gen<\/a> · S1<div class="lcard" role="dialog" aria-label="Lane gen">/, 'the lane\'s card on its row');
  assert.match(cnode('RUN-9'), /<td class="rlane" data-label="lane">check-in<\/td>/, 'a check-in: no card');
  const own = renderTab('runs', { tree: [{ ...tree[0], lane_card: gen }], dwarves }, { project: 'kestrel', now: Date.now() });
  assert.ok(!own.includes('class="lcard"'), 'a card on the row itself is not read');
});

test('the browser at 390 px: Lanes (objective + links, type + output, the type filter) and Runs (the lane on a row\'s second line) never scroll sideways', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    drivers(f);
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a very long objective that keeps going and going so that the row would be far wider than a phone if it did not truncate on the page', scope: ['seabed'], via: 'cli' } });
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#lane-seabed .lopen')`, 90000), 'Lanes shows seabed');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Lanes at 390 px');
    assert.equal(await pg.ev(`document.querySelector('#lx-seabed').hidden`), true, 'the row starts closed (A-08: rows stay short)');
    await pg.ev(`document.querySelector('#lane-seabed .lopen').click()`);
    // lanes-size S1: the objective comes with the lane's details (GET /api/lane), which the open row loads
    assert.ok(await pg.until(`document.querySelector('#lx-seabed')?.hidden === false && document.querySelector('#lane-seabed .lopen').getAttribute('aria-expanded') === 'true' && !!document.querySelector('#lane-seabed .lane-why summary')`, 30000), 'the chevron opens it, the objective in it');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the row open');
    await pg.ev(`document.querySelector('#lane-seabed .lane-why summary').click()`);
    assert.equal(await pg.ev(`document.querySelector('#lane-seabed .lane-why').open`), true, 'a tap opens it in full');
    // CI-44965808552: a stream repaint (the hello render, a record appended) keeps the open objective open, as S.laneOpen keeps the row
    await pg.ev(`document.querySelector('#lane-seabed').dataset.was = '1'`);
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a record that repaints Lanes', scope: ['render'], via: 'cli' } });
    assert.ok(await pg.until(`!!document.querySelector('#lane-seabed') && !document.querySelector('#lane-seabed').dataset.was`, 30000), 'the record repaints Lanes');
    assert.equal(await pg.ev(`document.querySelector('#lane-seabed .lane-why').open`), true, 'a repaint keeps the objective open');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'still no sideways scroll with the objective open');
    // MAIL-29: the type filter - a tap keeps one type and writes it to the URL; still no sideways scroll
    assert.ok(await pg.until(`!!document.querySelector('[data-act="lane-type"][data-type="build"]')`, 30000), 'the type chips show');
    await pg.ev(`document.querySelector('[data-act="lane-type"][data-type="build"]').click()`);
    assert.ok(await pg.until(`location.search.includes('&type=build') && !document.querySelector('#lane-seabed') && document.querySelector('#lane-gen .ltype')?.textContent === 'build'`, 30000), 'the filter keeps build lanes, in the URL');   // ui-pass S4: the output words moved into the story's Landed line, so the kept row is known by its type
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the type line and the filter');
    await pg.go(`${f.url}/?project=kestrel&tab=runs`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs' && !!document.querySelector('#node-RUN-3 .rlane a')`, 90000), 'a Runs row shows its lane');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Runs at 390 px');
    const below = await pg.ev(`(() => { const n = document.querySelector('#node-RUN-3'); return n.querySelector('.rlane').getBoundingClientRect().top >= n.querySelector('.rwho').getBoundingClientRect().bottom - 1; })()`);
    assert.equal(below, true, 'the lane sits on the row\'s second line on the phone');
  } finally { await pg.close(); await f.done(); }
});
