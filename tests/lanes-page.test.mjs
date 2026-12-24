// Stage LANES (SPEC 4.2, Tests): the attention board as the page draws it - every group with its count (Old / Archived as links,
// Parked / Done, last 24 h off until asked), "Needs you" = the lanes the Inbox's isNeed rows name, the run strip (no legend footer: titles and the ? popover), the PR
// track per step, no timer in the page module, and in a private headless browser: 390 px
// with no sideways scroll and 44 px actions in both looks on both grounds. Synthetic rows and the shared dash fixture only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { record } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { LANE_SHOW, LANE_SHOW_DEFAULT, strip, track } from '../engine/dash/pages/lanes.mjs';
import { isNeed } from '../engine/dash/terms.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const ALL = LANE_SHOW.map(g => g[0]);
// a GET /api/lanes row: st is lanestate.mjs's answer as the page reads it (built by hand here; extra.st overrides its fields; lanes-size S1: no
// facts - said has them), line its sentence and who moves it next; a dwarf by its id (the answer's dwarves say who)
// said = st.facts as the row prints them ({ key, tone, words, track }): the fact lines, the work cells and the PR track are read from it
const lane = (name, group, { st = {}, ...extra } = {}) => ({ name, id: `L:${name}`, project: 'k', state: 'active', run: `RUN-${name.length}`, run_state: 'exited', line: 'Finished: S1 landed - Norn archives it by itself', said: [], ...extra,
  st: { state: 'finished', group, reason: 'Finished: S1 landed', who: 'Norn', run: extra.run === undefined ? `RUN-${name.length}` : extra.run, stage: null, acts: [], ...st } });
// a delivery fact with its place on the PR track (lanestate.mjs whereOf: { step, pr, url, install })
const dlvFact = (step, pr, tone, words, install = false) => ({ key: 'delivery', tone, words, track: { step, pr, url: pr == null ? null : `https://example.invalid/pr/${pr}`, install } });
const ROWS = [lane('ask', 'needs', { ask: 'Q-7', st: { state: 'waits-you' } }), lane('go', 'running', { run_state: 'running', line: 'Running claude for 5 min / budget 60 - Norn watches it', started: new Date(Date.now() - 3e5).toISOString(), budget_min: 60, st: { state: 'running' } }),
  lane('halt', 'stopped', { line: 'Stopped: red test - you move it next', st: { state: 'stopped' } }), lane('wait', 'waiting', { run_state: 'queued', line: 'Queued: RUN-4 (stage S1), waits for RUN-3 - Norn resumes it by itself', said: [{ key: 'before', tone: 'muted', words: 'before that: RUN-3 (S0) done, landed as PR #8' }], st: { state: 'held' } }),
  lane('ship', 'land', { said: [dlvFact('pr', 12, 'blue', 'PR #12 open, waits for its checks')], st: { state: 'landing' } }), lane('far', 'away', { id: 'L:a/far', home: 'a', run: null, run_state: null, line: 'At home a: no run of it known here', st: { state: 'away' } }), lane('rest', 'parked', { state: 'parked', st: { state: 'parked' } }),
  lane('fresh', 'today', { st: { acts: ['archive'] } }), lane('dusty', 'old'), lane('gone', 'archived', { state: 'archived', st: { state: 'archived' } })];
// lanes-planned S3: one Planned row (GET /api/lanes planned), so every group of LANE_SHOW has one
const PLANNED = [{ item: 'RM-9', title: 'planned work', parent: null, horizon: 'now', rev: 1, status: 'planned', stage: 'S1', says: 'S1', left: 1, lanes: [], reason: 'no lane yet', startable: true, place: 1, next: true, project: 'k' }];
const page = (show = ALL) => renderTab('lanes', { lanes: ROWS, planned: PLANNED }, { project: 'k', now: Date.now(), laneShow: show });

// lane-live-work C1, as S2b prints it: the track is the delivery fact of the state's own run. A lane whose newer run is queued has no
// delivery fact - the stage before is its `before` line - so its track is empty: no pip, no word, no "last delivery" of an older stage
test('lane-live-work C1: an older delivery lights no pip; the stage before is a fact line, the track only the delivery fact\'s', () => {
  const h = page(), rowOf = n => h.match(new RegExp(`<article class="lrow[^"]*" id="lane-${n}"[^]*?<div class="lexp"`))[0];
  const wait = rowOf('wait'), ship = rowOf('ship');
  assert.ok(wait.includes('<span class="ltrack none"></span>'), 'a queued run after a landed stage: an empty track');
  assert.doesNotMatch(wait, /<i class="on|last delivery|last: /, 'no pip and no word of the older delivery on the track');
  assert.match(wait, /<div class="lfact small mute" data-fact="before">before that: RUN-3 \(S0\) done, landed as PR #8<\/div>/, 'the stage before is said once, as its fact');
  assert.doesNotMatch(wait, /class="lwork/, 'no work or delivery fact: no work cell');
  assert.match(ship, /aria-label="PR track: PR \(PR #12\)"[^]*?<i class="on"><\/i><i class="on at"><\/i><i class=""><\/i>/, 'the delivery fact\'s step: done and PR lit, merged not');
  assert.match(ship, /<div class="lwork small"><span class="closure c-blue">[^]*?<span>PR #12 open, waits for its checks<\/span><\/span><\/div>/, 'the delivery fact in the work cell, with the mark of its tone');
  assert.match(ship, /<a class="btn primary" href="https:\/\/example\.invalid\/pr\/12" target="_blank" rel="noopener">Open PR<\/a>/, 'Open PR is the track\'s url');
});

test('every group from rows: its heading and count in page order; Old and Archived are links with counts; Parked and Done, last 24 h start off', () => {
  const h = page();
  const heads = [...h.matchAll(/<h2 class="lgh" id="lg-(\w+)">([^<]+) <b>(\d+)<\/b>/g)].map(m => `${m[1]}:${m[2]}:${m[3]}`);
  assert.deepEqual(heads, LANE_SHOW.map(([k, w]) => `${k}:${w}:1`), 'one panel per group, in LANE_SHOW order');
  assert.ok(heads.includes('today:Done, last 24 h:1'), 'a lane that finished yesterday evening stands here this morning'); assert.match(h, /<b>Old<\/b> = finished more than 24 h ago, or idle too long\./);
  for (const k of ['old', 'archived']) assert.match(h, new RegExp(`<button class="lnk" data-act="lane-show" data-show="${k}" aria-pressed="true">[^<]+ <b>1</b>`), k);
  for (const k of ['needs', 'running', 'stopped', 'waiting', 'planned', 'land', 'away', 'parked', 'today']) assert.match(h, new RegExp(`<button class="hf" data-act="lane-show" data-show="${k}"`), k);
  assert.deepEqual(LANE_SHOW_DEFAULT, ['needs', 'running', 'stopped', 'waiting', 'planned', 'land'], 'At another home, Parked, Done, last 24 h, Old and Archived are off by default; Planned is on (lanes-planned S3)');
  const d = page(LANE_SHOW_DEFAULT);
  for (const k of ['far', 'rest', 'fresh', 'dusty', 'gone']) assert.ok(!d.includes(`id="lane-${k}"`), `${k} is folded away by default`);
  assert.match(d, /data-show="parked" aria-pressed="false">Parked <b>1<\/b>/, 'a folded group still shows its count');
  assert.match(h, /aria-label="Filter lanes"/, 'the filter box is labelled (A-09)');
  assert.match(h, /<details class="lhelp"><summary aria-label="About this list">\?<\/summary>[^]*LANE records only/, 'the LANE-records note is in the ? popover');
  assert.match(h, /id="lane-wait"[^]*?class="lnow small" title="Queued: RUN-4 \(stage S1\), waits for RUN-3 - Norn resumes it by itself"><span class="prose pinline">[^]*?<\/span><\/div><div class="lfact small mute" data-fact="before">before that: RUN-3 \(S0\) done, landed as PR #8<\/div>/, 'the row\'s line, the run before under it');
  assert.doesNotMatch(h.slice(h.indexOf('id="lane-halt"'), h.indexOf('id="lane-wait"')), /class="lfact /, 'no fact beside the state: no second line');
  assert.match(h, /id="lane-ask"[^]*?<div class="rowacts"><button class="primary" data-act="cw-panel"( data-id="Q-[^"]+")?>Answer<\/button>/, 'Needs you: Answer first, in the accent; X2d: it opens the window\'s inbox panel');
  assert.match(h, /id="lane-fresh"[^]*?<div class="rowacts"><button class="primary" data-act="archive"/, 'st.acts holds archive: Archive first, in the accent');
  assert.match(d, /data-show="away" aria-pressed="false">At another home <b>1<\/b>/, 'another home\'s lanes: a folded group with its count');
  assert.match(h, /id="lane-far"[^]*?class="lnow small" title="At home a: no run of it known here"><span class="prose pinline">At home a: no run of it known here</, 'another home\'s lane says where it runs');
  assert.match(h, /id="lane-halt"[^]*?class="lnow small" title="Stopped: red test - you move it next"><span class="prose pinline">Stopped: red test - you move it next</, 'the now line in plain words');
  for (const r of h.split('<div class="rowacts">').slice(1, -1)) assert.ok((r.split('</div>')[0].match(/<(button|a) /g) ?? []).length <= 3, 'at most 3 actions');
});

// lane-pr-wait (owner, 8 Dec: "says open inbox but no message in inbox"): the Needs you row's first button goes where the owner's
// part is - the lane's question (Answer), else its Inbox row (row.inbox: lanes.mjs laneRows, the world's needs), else the PR that waits
// for approval (Open PR). A lane with neither a row nor a PR draws no Open Inbox: the Inbox would hold nothing of it
test('lane-pr-wait: Needs you draws Open Inbox only on a lane the Inbox holds a row of, on that row; a PR to approve opens the PR', () => {
  const acts = l => { const h = renderTab('lanes', { lanes: [l], planned: [] }, { project: 'k', now: Date.now(), laneShow: ['needs'] }); return h.match(/<div class="rowacts">([^]*?)<\/div>/)[1]; };
  const appr = { line: 'Waits for you: approve PR #12 (RUN-1, S1)', said: [dlvFact('pr', 12, 'blue', 'PR #12 open, awaits your approval')], st: { state: 'waits-you', reason: 'Waits for you: approve PR #12 (RUN-1, S1)', who: 'you' } };
  const bare = acts(lane('bare', 'needs', { st: { state: 'waits-you' } }));
  assert.doesNotMatch(bare, /Open Inbox|cw-panel/, 'no question, no Inbox row: no Open Inbox');
  assert.match(acts(lane('held', 'needs', { inbox: 'DLV-b-9' })), /^<button class="primary" data-act="cw-panel" data-id="DLV-b-9">Open Inbox<\/button>/, 'an Inbox row: Open Inbox first, on that row of the window\'s panel');
  assert.match(acts(lane('ask', 'needs', { ask: 'Q-7', inbox: 'Q-7' })), /^<button class="primary" data-act="cw-panel" data-id="Q-7">Answer<\/button>/, 'a question: Answer, on it');
  const pr = acts(lane('appr', 'needs', appr));
  assert.match(pr, /^<a class="btn primary" href="https:\/\/example\.invalid\/pr\/12" target="_blank" rel="noopener">Open PR<\/a>/, 'a PR waiting for approval: Open PR first');
  assert.doesNotMatch(pr, /Open Inbox|cw-panel/, 'and no Open Inbox: the Inbox has no row of it');
  assert.match(acts(lane('apin', 'needs', { ...appr, inbox: 'Q-3' })), /^<button class="primary" data-act="cw-panel" data-id="Q-3">Open Inbox<\/button>/, 'the same PR with an Inbox row of the lane: Open Inbox on that row');
});

// lane-pr-wait S2: a Parked row leads by the same rule (one helper for both groups): on 9 Dec cache-warm and ctx-1m were parked with no
// question and no Inbox row, and both still led with Open Inbox onto nothing. Such a row offers its Feed and Archive
test('lane-pr-wait S2: a Parked row draws Open Inbox only onto its Inbox row, Answer on its question, else Feed and Archive', () => {
  const acts = l => { const h = renderTab('lanes', { lanes: [l], planned: [] }, { project: 'k', now: Date.now(), laneShow: ['parked'] }); return h.match(/<div class="rowacts">([^]*?)<\/div>/)[1]; };
  const P = { state: 'parked', st: { state: 'parked', who: 'the check-in' } }, bare = acts(lane('rest', 'parked', P));
  assert.doesNotMatch(bare, /Open Inbox|cw-panel/, 'no question, no Inbox row: no Open Inbox');
  assert.deepEqual([...bare.matchAll(/>([^<>]+)<\/(?:button|a)>/g)].map(m => m[1]), ['Feed', 'Archive'], 'its Feed and Archive instead');
  assert.match(acts(lane('rest', 'parked', { ...P, ask: 'Q-7', inbox: 'Q-7' })), /^<button class="primary" data-act="cw-panel" data-id="Q-7">Answer<\/button>/, 'a question: Answer, on it');
  assert.match(acts(lane('rest', 'parked', { ...P, inbox: 'DLV-b-9' })), /^<button class="primary" data-act="cw-panel" data-id="DLV-b-9">Open Inbox<\/button>/, 'an Inbox row only: Open Inbox on that row');
});

test('Needs you = the lanes the Inbox\'s isNeed rows name; its count is never above the badge', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes, items = (await f.get('/api/inbox?project=kestrel')).data.items;
    const named = new Set(items.filter(isNeed).map(i => i.lane).filter(Boolean)), needs = lanes.filter(l => l.st.group === 'needs').map(l => l.name);
    assert.ok(needs.length > 0, 'the fixture has a lane that needs the owner');
    assert.deepEqual(needs.sort(), lanes.filter(l => named.has(l.name)).map(l => l.name).sort());
    assert.ok(needs.length <= items.filter(isNeed).length, 'never more than the badge');
    assert.match(renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now() }), new RegExp(`id="lg-needs">Needs you <b>${needs.length}</b>`));
  } finally { await f.done(); }
});

test('a corrupt roadmap is an error on the Lanes page and a lane\'s page, never "no roadmap"', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    fs.appendFileSync(path.join(f.pa.state, 'roadmap.jsonl'), '{not json\n');
    for (const r of ['/api/lanes?project=kestrel', '/api/lane?project=kestrel&lane=gen']) {
      const x = await f.get(r);
      assert.equal(x.status, 500, `${r}: ${JSON.stringify(x.data)}`); assert.match(x.data.error, /roadmap\.jsonl: line 1 is not JSON/, r);
    }
  } finally { await f.done(); }
});

test('the run strip: by stage oldest left, the hand-off resume joined to the run it continues, a round or a fresh start apart, helpers on the running bead, "!" for an open question, "+n" more; no legend footer (owner 2026-11-20): the words are in the bead titles and the ? popover', () => {
  // beads as lanes.mjs stripsOf builds them (S4a): stage, link ('handoff' | 'round' | null), of, round, min (null while queued)
  const l = { name: 'reef', ask: 'Q-9', runs_total: 6, runs: [{ id: 'RUN-1', stage: 'S1', cls: 'stopped', word: 'STOPPED', min: 3, link: null, of: null, round: 1, helpers: 0 },
    { id: 'RUN-2', stage: 'S1', cls: 'handoff', word: 'HANDOFF', min: 40, link: 'round', of: 'RUN-1', round: 2, helpers: 0 }, { id: 'RUN-3', stage: 'S1', cls: 'running', word: 'running', min: 12, link: 'handoff', of: 'RUN-2', round: 2, helpers: 2 },
    { id: 'RUN-5', stage: 'S2', cls: 'idle', word: 'queued', min: null, link: null, of: null, round: 1, helpers: 0 }] };
  const s = strip(l), beads = [...s.matchAll(/<li class="bd t-(\w+)( cont)?( ask)?"/g)].map(m => m[1] + (m[2] ? '+' : '') + (m[3] ? '?' : ''));
  assert.deepEqual(beads, ['stopped', 'handoff', 'running+', 'idle', 'needs?'], 'by stage, oldest left; only the hand-off resume joins; the question last');
  assert.match(s, /<li class="bmore small mute" title="2 more runs before these">\+2<\/li>/);
  assert.match(s, /title="RUN-2 \(S1\): HANDOFF, 40 min, round 2 of RUN-1"/, 'a later round of its stage, in words');
  assert.match(s, /RUN-3 \(S1\): running, 12 min, the next session of RUN-2, 2 helpers<\/span>[^]*?<b class="hc">2<\/b>/, 'the helper count on the running bead, said in words too');
  assert.match(s, /title="RUN-5 \(S2\): queued"/, 'a queued run has not run: no minutes, and a fresh start says nothing');
  assert.match(s, /^<ol class="lstrip" aria-label="Runs of reef, by stage, oldest first">/);
  const cut = strip({ name: 'x', runs: [{ id: 'RUN-6', cls: 'stopped', word: 'STOPPED', min: 2, link: null, of: null, round: 1 }, { id: 'RUN-8', cls: 'running', word: 'running', min: 1, link: 'handoff', of: 'RUN-7', round: 2 }] });
  assert.doesNotMatch(cut, / cont"/, 'a resume joins only the run it continues, not whichever bead sits before it');
  assert.match(strip({ name: 'x', runs: [] }), /no runs/);
  const h = page(), help = h.slice(h.indexOf('class="lhelp'), h.indexOf('</details>', h.indexOf('class="lhelp')));
  assert.ok(!h.includes('class="llegend'), 'no legend footer');
  for (const w of ['hand-off', 'fresh start', 'open question', 'Dropped work', 'done → PR → merged (→ installed, for a project that installs)']) assert.ok(help.includes(w), `the ? popover: ${w}`);
});

test('the PR track: done -> PR -> merged (-> installed for an install target, c3d33977), the reached steps filled, the current one marked, the PR number linked', () => {
  ['done', 'pr', 'merged', 'installed'].forEach((step, k) => {
    const t = track({ step, install: true, pr: 7, url: 'https://example.invalid/pr/7' });
    assert.equal((t.match(/<i /g) ?? []).length, 4, `${step}: an install target has 4 pips`);
    assert.equal((t.match(/<i class="on/g) ?? []).length, k + 1, `${step}: ${k + 1} filled`);
    assert.equal((t.match(/ at"/g) ?? []).length, 1, `${step}: one current`);
    assert.match(t, new RegExp(`aria-label="PR track: ${['done', 'PR', 'merged', 'installed'][k]} \\(PR #7\\)"`));
    assert.match(t, /<a href="https:\/\/example\.invalid\/pr\/7" target="_blank" rel="noopener">#7<\/a>/);
  });
  const m = track({ step: 'merged', install: false, pr: 7, url: 'https://example.invalid/pr/7' });
  assert.equal((m.match(/<i /g) ?? []).length, 3, 'a main target ends at merged: no fourth pip');
  assert.equal((m.match(/<i class="on/g) ?? []).length, 3, 'merged fills the whole main track');
  assert.match(m, /title="done → PR → merged: merged"/);
  assert.match(track({ step: 'done', pr: null }), />done<\/span><\/span>$/, 'no PR yet: the step word');
  assert.equal(track(null), '<span class="ltrack none"></span>');
  // RM-b-69 S3: a dropped delivery: the word, muted, no pip filled
  const dr = track({ step: 'dropped', install: false, pr: 8, url: 'https://example.invalid/pr/8' });
  assert.equal((dr.match(/<i class="on/g) ?? []).length, 0); assert.match(dr, /aria-label="PR track: dropped"/); assert.ok(dr.includes('<span class="small mute">dropped</span>'));
  // 24 December: "the owner gave this work up" stood on every dropped delivery: a check-in had dropped two of the three on record, the controller the third
  assert.match(dr, / title="dropped: this work was given up - it will not land">/);
  assert.match(page(), /<details class="lhelp">[^]*Dropped work \(given up\) reads dropped[^]*<\/details>/, 'the ? popover');
  // superseded: other work carries it - its own word, never "dropped" (given up) and no merged pip of its own
  const su = track({ step: 'superseded', install: false, pr: null, url: null });
  assert.equal((su.match(/<i /g) ?? []).length, 0); assert.match(su, /aria-label="PR track: superseded" title="superseded: other work carries it[^"]*"><span class="small mute">superseded<\/span>/);
});

// owner list 2026-11-23 item 3 (SPEC 3 L1-L4): every lane with a run shows its priority (faded when the default), the select only
// while its run is live, and a "who" line: the dwarf (or the kind word) · the agent file · the executor and model, Claude included
test('L1-L4 the priority chip on every lane with a run, the select only while live; the who line names the dwarf, the agent and the model', () => {
  const rows = [lane('ended', 'today', { priority: { p: 'P1', dflt: false, live: false }, dwarf: 'brokk', agent: 'kestrel-implementer', executor: 'claude', model: 'claude-opus-5-5', effort: 'medium' }),
    lane('queued', 'waiting', { run: 'RUN-9', run_state: 'queued', priority: { p: 'P1', dflt: false, live: true } }),
    lane('plain', 'today', { priority: { p: 'P2', dflt: true, live: false }, kind_word: 'check-in' }), lane('never', 'today', { run: null, run_state: null, priority: null })];
  const plan = { parts: [{ project: 'k', priorities: ['P0', 'P1', 'P2'], upnext: [{ id: 'RUN-9', priority: 'P1' }, { id: 'RUN-6', priority: 'P1' }] }] };
  const h = renderTab('lanes', { lanes: rows, plan, dwarves: { brokk: { id: 'brokk', name: 'Brokk' } } }, { project: 'k', now: Date.now(), laneShow: ALL }), art = n => h.match(new RegExp(`<article class="lrow[^"]*" id="lane-${n}"[^]*?</article>`))[0];
  assert.match(art('ended'), /<span class="chip idle prio"[^>]*>P1<\/span>/, 'L1 an ended run keeps its priority'); assert.doesNotMatch(art('ended'), /<select/, 'L1 no select once it ended');
  assert.match(art('queued'), /<select class="pl-prio" data-act="prio" data-project="k" data-run="RUN-9"/, 'L2 a queued run: the select');
  assert.match(art('plain'), /<span class="chip idle prio dflt"[^>]*>P2<\/span>/, 'L3 no priority: P2, the default');
  assert.doesNotMatch(art('never'), /class="chip idle prio/, 'no run: no priority');
  assert.match(art('ended'), /<div class="lwho small"> <a class="aname" href="\?tab=dwarves&amp;dwarf=brokk" data-dwarf="brokk">Brokk<\/a> · <span class="mono">kestrel-implementer<\/span> · <span class="chip claude">claude opus-5-5 · medium<\/span><\/div>/, 'L4 dwarf · agent · executor + model, Claude shown');
  assert.match(art('plain'), /<div class="lwho small"> <span class="mute">check-in<\/span>/, 'no dwarf: the kind word');
  assert.doesNotMatch(art('never'), /class="lwho/, 'nobody ran it: no who line');
});

test('the lane drawers close with closeBtn (no text Close)', () => {
  const src = fs.readFileSync(path.join(DASH, 'pages', 'lanes.mjs'), 'utf8');
  assert.doesNotMatch(src, />Close<\/button>/);
  for (const a of ['lane-file-close']) assert.match(src, new RegExp(`closeBtn\\('data-act="${a}"'\\)`), a);
});

test('no timer in the Lanes page module (the elapsed bar is a CSS animation; the three.js grep of engine/dash is in tests/repo-greps.test.mjs)', () => {
  for (const f of ['lanes.mjs', 'lanes-acts.mjs']) assert.ok(!/setInterval|setTimeout|requestAnimationFrame/.test(fs.readFileSync(path.join(DASH, 'pages', f), 'utf8')), f);
  assert.match(page(), /<span class="ebar" role="img" aria-label="\d+ of 60 min"><i style="--from:[\d.]+%;--dur:\d+s"><\/i><\/span>/, 'the bar carries its start and its duration');
});

test('the browser at 390 px: no sideways scroll and every row action at least 44 px tall, in both looks on both grounds', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const look of ['classic', 'norn']) for (const theme of ['light', 'dark']) {
      await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=${theme}`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('.lrow .rowacts button')`, 90000), `${look} ${theme}: rows`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `${look} ${theme}: no sideways scroll`);
      const small = await pg.ev(`[...document.querySelectorAll('.lrow > .rowacts > *, .lrow > .lopen')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent.trim() || b.className)`);
      assert.deepEqual(small, [], `${look} ${theme}: 44 px actions`);
    }
  } finally { await pg.close(); await f.done(); }
});

// ui-pass S3: links keep the place - &lane= (the open lane row), &rec= (a jumped-to record); S.place = { tab, id }. X2e: a question is the window's (#q=Q-n), no page's place
test('S3 the place params: read for their own page only, written by tabUrl and the id-chip jump (no hand-built jump URL)', async () => {
  const { placeOf, placeQs, placeEl } = await import('../engine/dash/pages/lanes-acts.mjs'), q = s => new URLSearchParams(s);
  assert.deepEqual(placeOf('lanes', q('tab=lanes&lane=go')), { tab: 'lanes', id: 'go' });
  assert.deepEqual(placeOf('records', q('tab=records&rec=DEC-7')), { tab: 'records', id: 'DEC-7' });
  assert.equal(placeOf('inbox', q('tab=inbox&q=Q-3')), null, 'no page of questions, no q= place');
  for (const [t, s] of [['runs', 'lane=go'], ['lanes', 'rec=DEC-7'], ['records', 'q=Q-3'], ['lanes', 'lane=']]) assert.equal(placeOf(t, q(s)), null, `${t} ${s}`);
  assert.equal(placeQs('lanes', { tab: 'lanes', id: 'a b' }), '&lane=a%20b');
  assert.equal(placeQs('records', { tab: 'records', id: 'DEC-7' }), '&rec=DEC-7');
  assert.equal(placeQs('inbox', { tab: 'inbox', id: 'Q-3' }), '', 'no page of questions: no q= written');
  assert.equal(placeQs('lanes', { tab: 'records', id: 'DEC-7' }), '', 'a place of another page is not written');
  assert.equal(placeQs('lanes', null), '');
  assert.deepEqual([placeEl({ tab: 'lanes', id: 'go' }), placeEl({ tab: 'records', id: 'DEC-7' }), placeEl(null)], ['lane-go', 'rec-DEC-7', null]);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), rid = html.slice(html.indexOf('function ridGo('), html.indexOf('\n// ui-pass S2: the go-to box'));
  assert.match(html, /const tabUrl = \(\) => `[^\n]*\$\{placeQs\(S\.tab, S\.place\)\}/, 'tabUrl writes the place');
  assert.match(rid, /history\.pushState\(null, '', tabUrl\(\)\)/, 'the jump writes its URL through tabUrl, the found id kept');
  assert.match(rid, /history\.pushState\(null, '', rmUrl\(\)\)/, 'lanes-planned S2: the jump to an item is a new history entry too'); assert.doesNotMatch(rid, /replaceState/, 'a jump never overwrites the page it left');
  // lanes-planned S2: a lane row's item chip writes that lane as the place over the current entry, then jumps with the row's project
  assert.match(html, /if \(lrm\) \{ e\.preventDefault\(\); S\.place = \{ tab: 'lanes', id: lrm\.dataset\.lane \}; history\.replaceState\(null, '', tabUrl\(\)\); ridGo\(lrm\.dataset\.rid, lrm\.dataset\.project\); return; \}/);
  assert.ok(html.indexOf('if (lrm)') < html.indexOf('if (rid) {'), 'before the plain id chip');
  assert.match(rid, /S\.project === 'all' && project \? \{ proj: project \}/, 'under All projects the item carries its project');
  assert.doesNotMatch(rid, /`\?project=/, 'no hand-built jump URL that drops the id');
  assert.match(html, /placeSet\(placeOf\(S\.tab, qs\)\)/, 'the start reads the place'); assert.match(html, /placeSet\(placeOf\(t, q\)\)/, 'Back / Forward reads the place');
});

test('S3 a lane row: opening writes &lane=, closing (chevron or Esc) drops it, with replaceState; a linked lane gets its group shown and its row open', async () => {
  const { acts, laneEsc, laneAt, placeQs } = await import('../engine/dash/pages/lanes-acts.mjs');
  const urls = [], was = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'history', { value: { replaceState: (a, b, u) => urls.push(u) }, configurable: true, writable: true });
  try {
    const S = { tab: 'lanes', place: null, laneOpen: new Set(), laneShow: new Set(['running']), laneType: null };
    const tabUrl = () => `?tab=${S.tab}${placeQs(S.tab, S.place)}`, attr = {}, exp = { hidden: true }, get = () => new Promise(() => {}), lanesRepaint = () => {};
    const row = { querySelector: s => (s === '.lexp' ? exp : b) }, b = { dataset: { act: 'lane-open', project: 'k', lane: 'go' }, closest: () => row, setAttribute: (k, v) => { attr[k] = String(v); }, getAttribute: k => attr[k], focus() {} };
    acts['lane-open'](b, { S, tabUrl, get, lanesRepaint });
    assert.deepEqual([urls.at(-1), S.laneOpen.has('k:go'), attr['aria-expanded'], exp.hidden], ['?tab=lanes&lane=go', true, 'true', false]);
    acts['lane-open'](b, { S, tabUrl, get, lanesRepaint });
    assert.deepEqual([urls.at(-1), S.place, S.laneOpen.size], ['?tab=lanes', null, 0], 'closing drops &lane=');
    acts['lane-open'](b, { S, tabUrl, get, lanesRepaint });
    assert.equal(laneEsc({ target: b }, { S, tabUrl, get, lanesRepaint }), true); assert.equal(urls.at(-1), '?tab=lanes', 'Esc drops &lane= too');
    S.place = { tab: 'lanes', id: 'other' }; acts['lane-open'](b, { S, tabUrl, get, lanesRepaint }); acts['lane-open'](b, { S, tabUrl, get, lanesRepaint });
    assert.equal(urls.at(-1), '?tab=lanes', 'the last opened row is the place; closing it drops it');
    const L = { tab: 'lanes', place: { tab: 'lanes', id: 'halt' }, laneOpen: new Set(), laneShow: new Set(['running']), laneType: 'design' };
    assert.equal(laneAt(L, ROWS), true, 'the board must repaint');
    assert.deepEqual([[...L.laneOpen], L.laneShow.has('stopped'), L.laneType], [['k:halt'], true, null], 'its group shown, its row open, no type filter hiding it');
    assert.equal(laneAt(L, ROWS), false, 'already in place: no repaint');
    assert.equal(laneAt({ ...L, place: { tab: 'lanes', id: 'nope' } }, ROWS), false, 'an unknown lane changes nothing');
    assert.match(renderTab('lanes', { lanes: ROWS }, { project: 'k', now: Date.now(), laneShow: L.laneShow, laneOpen: L.laneOpen }), /id="lane-halt"[^]*?aria-expanded="true"/);
  } finally { if (was) Object.defineProperty(globalThis, 'history', was); else delete globalThis.history; }
});

test('S3 the browser: ?tab=lanes&lane= opens that row in view and a reload keeps it; closing drops &lane=; &rec= and &q= mark their row', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    const name = (await f.get('/api/lanes?project=kestrel')).data.lanes[0].name, open =`document.querySelector('#lane-${name} .lopen')?.getAttribute('aria-expanded') === 'true'`;
    const inView = `(r => r.bottom > 0 && r.top < innerHeight)(document.getElementById('lane-${name}').getBoundingClientRect())`;
    await pg.go(`${f.url}/?project=kestrel&tab=lanes&lane=${name}`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && ${open}`, 90000), 'the linked row is open'); assert.ok(await pg.ev(inView), 'and in view');
    // the old document is marked: reload() returns before the navigation, and the old page already met the wait below, so the close
    // click landed on the page being torn down and the new one opened &lane= again (CI 46746992108; dash-lanes.test.mjs has the long form)
    await pg.ev('window.preReload = true; location.reload()');
    assert.ok(await pg.until(`!window.preReload && document.body.dataset.ready === 'lanes' && ${open}`, 90000), 'a reload keeps it open');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    await pg.ev(`document.querySelector('#lane-${name} .lopen').click()`);
    assert.ok(await pg.until(`!new URLSearchParams(location.search).has('lane')`), 'closing the row drops &lane=');
    await pg.go(`${f.url}/?project=kestrel&tab=records`); await pg.until(`document.body.dataset.ready === 'records' && !!document.querySelector('tr[id^="rec-"]')`, 90000);
    const rec = await pg.ev(`document.querySelector('tr[id^="rec-"]').id.slice(4)`);
    await pg.go(`${f.url}/?project=kestrel&tab=records&rec=${rec}`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'records' && document.getElementById('rec-${rec}')?.classList.contains('hit')`, 90000), '&rec= marks the record');
    await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=Q-1`);   // X2e: a question's link opens the controller window's panel on it
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.querySelector('#cwin .cw-inlist #q-Q-1')?.classList.contains('hit')`, 90000), '#q= marks the question in the panel');
  } finally { await pg.close(); await f.done(); }
});

// lanes-planned S2 (G6, G7): a lane row's item chip opens the Roadmap at that item as a new history entry, and Back shows Lanes with that row
// open (&lane=); under All projects the hash carries the project and the item is scrolled to; a long lane name with the chip stays inside 390 px
test('lanes-planned S2 the browser: the item chip jumps in a new history entry, Back reopens the row; All projects #rm-<project>.<id> scrolled to; 390 px with a long name', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), S = f.pa.state, long = 'a-lane-whose-name-is-long-enough-to-wrap-twice-on-a-phone-of-three-hundred-ninety-px';
  record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: long } });
  const th = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'Phone', kind: 'theme' } }).id;
  const it = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'the seabed item', kind: 'item', parent: th, links: ['lane:seabed', `lane:${long}`] } }).id;
  const pg = await openPage([390, 844]), chip = n => `document.querySelector('#lane-${n} .lhead a.lane-rm[data-rid="${it}"]')`;
  const inView = id => `(e => !!e && (r => r.bottom > 0 && r.top < innerHeight)(e.getBoundingClientRect()))(document.getElementById('${id}'))`;
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!${chip('seabed')}`, 90000), 'the closed seabed row carries its item chip');
    const n = await pg.ev('history.length');
    await pg.ev(`${chip('seabed')}.click()`);
    assert.ok(await pg.until(`document.body.dataset.tab === 'roadmap' && location.hash === '#rm-${it}' && ${inView('rm-' + it)}`, 90000), 'the Roadmap at the item, scrolled to');
    assert.equal(await pg.ev('history.length'), n + 1, 'one new history entry');
    await pg.ev('history.back()');
    assert.ok(await pg.until(`document.body.dataset.tab === 'lanes' && new URLSearchParams(location.search).get('lane') === 'seabed' && document.querySelector('#lane-seabed .lopen')?.getAttribute('aria-expanded') === 'true'`, 90000), 'Back: Lanes with that row open');
    await pg.go(`${f.url}/?project=all&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!${chip('seabed')}`, 90000), 'All projects: the chip');
    await pg.ev(`${chip('seabed')}.click()`);
    assert.ok(await pg.until(`location.hash === '#rm-kestrel.${it}' && ${inView('rm-kestrel.' + it)}`, 90000), 'All projects: #rm-<project>.<id>, that row scrolled to');
    await pg.go(`${f.url}/?project=kestrel&tab=lanes&lane=${long}`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!${chip(long)}`, 90000), 'the long-named row with its chip');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
});

// lanes-planned S3 (red rows of PLAN sec 6 S3): the Planned group in the browser - a 200-character title stays inside 390 px, the Planned chip
// turns the group off and on and is kept in &show=, and the filter box finds a planned row by its title
test('lanes-planned S3 the browser: a planned row with a 200-character title, no sideways scroll at 390 px; the Planned chip in &show=; the filter box finds the row', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), S = f.pa.state, title = 'planned work whose title is long '.repeat(7).slice(0, 200);
  const th = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'Phone', kind: 'theme' } }).id;
  const it = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title, kind: 'item', parent: th, horizon: 'now', stages: ['S1 the rows'] } }).id;
  const pg = await openPage([390, 844]), rowJs = `document.getElementById('plan-kestrel.${it}')`;
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    await f.get('/api/roadmap?project=kestrel');   // the tree with the item
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!${rowJs}`, 90000), 'the planned row is drawn');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with a 200-character title');
    await pg.ev(`document.querySelector('[data-act=lane-show][data-show=planned]').click()`);
    assert.ok(await pg.until(`!${rowJs} && !new URLSearchParams(location.search).get('show').split(',').includes('planned')`, 30000), 'the chip off: no Planned row, planned left out of &show=');
    await pg.ev(`document.querySelector('[data-act=lane-show][data-show=planned]').click()`);
    assert.ok(await pg.until(`!!${rowJs} && new URLSearchParams(location.search).get('show').split(',').includes('planned')`, 30000), 'on again: the row and &show= planned');
    await pg.ev(`(b => { b.value = 'whose title is long'; b.dispatchEvent(new Event('input', { bubbles: true })); })(document.querySelector('[data-filter=lanes]'))`);
    assert.ok(await pg.until(`${rowJs}.style.display === '' && document.getElementById('lane-seabed')?.style.display === 'none'`, 30000), 'the filter box: the planned row by its title, a lane without it hidden');
  } finally { await pg.close(); await f.done(); }
});

// lanes-planned S4 (red row of PLAN sec 6 S4): the horizon select on a planned row is a phone target (>= 44 px at 390 px), and a change
// moves the row into its new horizon's fold through POST /api/roadmap/edit
test('lanes-planned S4 the browser: the horizon select is at least 44 px tall at 390 px, no sideways scroll; later moves the row into the later fold', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), S = f.pa.state;
  const th = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'Phone', kind: 'theme' } }).id;
  const it = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'planned work', kind: 'item', parent: th, horizon: 'now', stages: ['S1 the rows'] } }).id;
  const pg = await openPage([390, 844]), selJs = `document.querySelector('#plan-kestrel\\\\.${it} select.plan-hz')`;
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    await f.get('/api/roadmap?project=kestrel');   // the tree with the item
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!${selJs}`, 90000), 'the select is drawn');
    assert.ok(await pg.ev(`${selJs}.getBoundingClientRect().height`) >= 44, 'at least 44 px tall');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    await pg.ev(`(s => { s.value = 'later'; s.dispatchEvent(new Event('change', { bubbles: true })); })(${selJs})`);
    assert.ok(await pg.until(`!!document.querySelector('details.lplan-fold[data-hz=later] #plan-kestrel\\\\.${it}')`, 30000), 'the row in the later fold');
  } finally { await pg.close(); await f.done(); }
});

// ui-pass S4 (PLAN 2b, A LANE'S WHOLE STORY): the open row reads the whole story in one block - Asked · Ran · Cost · Landed · Decided ·
// Open - with the PR said once (Landed) and the details (GET /api/lane: findings, the plan, outputs) inside that row, never above the board
const STORY = ['Asked', 'Ran', 'Cost', 'Landed', 'Decided', 'Open'];
const READER = lane('pytest-reader', 'today', { run: 'RUN-140', ask: 'Q-81', usd: { total: 4.38, runs: 4, est: 0, no_cost: 0 },
  runs: [{ id: 'RUN-137', stage: 'S1', cls: 'handoff', word: 'HANDOFF', min: 40, link: null, of: null, round: 1 }, { id: 'RUN-138', stage: 'S1', cls: 'done', word: 'DONE', min: 30, link: 'handoff', of: 'RUN-137', round: 1 },
    { id: 'RUN-139', stage: 'S1', cls: 'done', word: 'DONE', min: 5, link: 'round', of: 'RUN-137', round: 2 }, { id: 'RUN-140', stage: 'S1', cls: 'done', word: 'DONE', min: 4, link: 'round', of: 'RUN-137', round: 3 }],
  said: [dlvFact('merged', 350, 'green', 'landed as PR #350')] });
const READER_DET = { project: 'k', lane: 'pytest-reader', dir: '/s/notes/pytest-reader',   // lanes-size S1: the driver comes with the details
  driver: { objective: 'Read pytest output', sources: [{ kind: 'brief', id: 'task-reader-brief', title: 'Read pytest output into the run record', doc: 'brief:task-reader-brief', href: '?tab=docs' }] }, findings: { text: 'The reader parses **every** pytest line.' }, outputs: [], written: [],
  plan: { run: 'RUN-136', title: 'Plan of pytest-reader', open: 1, stages: [{ key: 'S2', title: 'xdist', where: 'not queued yet: Norn queues it when nothing runs on the lane' }] },
  asks: [{ id: 'Q-81', title: 'reader: keep xfail?', open: true, state: 'open' }, { id: 'Q-80', title: 'reader: where the parse lives', open: false, state: 'answered', answer: { choice: 'a', text: 'in lib', by: 'owner', at: '2026-11-30T10:00:00Z' } }],
  prs: [{ number: 350, url: 'https://example.invalid/pr/350', state: 'merged', merged_at: '2026-11-30T12:00:00Z', dlv: 'DLV-b-139', branch: 'norn/b/pytest-reader' }, { number: 349, url: 'https://example.invalid/pr/349', state: 'closed', dlv: 'DLV-b-138', branch: 'norn/b/pytest-reader' }] };
// a lane with no run has no delivery fact (the state's facts are its subject run's): its PR is known from GET /api/lane's list only
const HAND = lane('slop-waiver-b9', 'today', { run: null, run_state: null, runs: [], usd: { total: 0, runs: 0, est: 0, no_cost: 0 } });
const HAND_DET = { project: 'k', lane: 'slop-waiver-b9', dir: '/s/notes/slop-waiver-b9', outputs: [], written: [], asks: [], prs: [{ number: 364, url: 'https://example.invalid/pr/364', state: 'merged', merged_at: '2026-11-30T12:00:00Z', branch: 'norn/b/slop-waiver-b9' }] };
const BARE = lane('bare', 'waiting', { run: null, run_state: null, runs: [] });
const storyOf = (rows, open, det) => renderTab('lanes', { lanes: rows }, { project: 'k', now: Date.parse('2026-12-01T09:00:00Z'), laneShow: ALL, laneOpen: new Set(open.map(n => `k:${n}`)), laneDetail: det ? `k:${open[0]}` : null, laneDet: det ?? null });
const expOf = (h, n) => h.match(new RegExp(`<div class="lexp" id="lx-${n}"[^]*?</article>`))[0];
const lineOf = (x, k) => (x.match(new RegExp(`<div class="ls-${k.toLowerCase()}"><dt>${k}</dt><dd>([^]*?)</dd></div>`)) ?? [])[1] ?? '';

test('S4 the open row: one block, one line each for Asked · Ran · Cost · Landed · Decided · Open; the PR said once; Details inside the row', () => {
  const h = storyOf([READER], ['pytest-reader'], READER_DET), x = expOf(h, 'pytest-reader');
  assert.deepEqual([...x.matchAll(/<dt>(\w+)<\/dt>/g)].map(m => m[1]), STORY, 'the six lines, in order, in one block');
  assert.match(x, /<dl class="lstory" aria-label="The story of pytest-reader">/);
  assert.match(lineOf(x, 'Asked'), /data-go="docs" data-goins="brief:task-reader-brief"[^>]*>brief<\/button> Read pytest output into the run record/, 'Asked: the brief link and its first line');
  const ran = lineOf(x, 'Ran');
  assert.deepEqual([...ran.matchAll(/<b>(RUN-\d+)<\/b>/g)].map(m => m[1]), ['RUN-137', 'RUN-138', 'RUN-139', 'RUN-140'], 'Ran: the flow of runs');
  assert.deepEqual([...ran.matchAll(/<span class="fl-j( cont)?" title="([^"]+)">([^<]+)<\/span>/g)].map(m => `${m[3]}|${m[2]}${m[1] ? '|cont' : ''}`), ['· fresh start|a fresh start: it continues no run before it',
    '⇢ hand-off|the next session of RUN-137|cont', '· round 2 of RUN-137|round 2 of RUN-137', '· round 3 of RUN-137|round 3 of RUN-137'], 'before each run what it continues (S4a): the fresh start, the hand-off, the rounds of its stage');
  assert.match(ran, /^<div class="lflow" aria-label="Lane flow, stage S1"><b class="small mute">S1<\/b>/, 'one line per stage, named');
  assert.doesNotMatch(ran, /ltrack|Q-81/, 'the flow no longer carries the PR track or the open question');
  assert.match(lineOf(x, 'Cost'), /<span class="mono lane-usd"[^>]*>\$4\.38 to date, all Claude runs<\/span>/, 'Cost: the $ to date');
  const landed = lineOf(x, 'Landed');
  assert.match(landed, /^<span class="ltrack"[^>]*aria-label="PR track: merged \(PR #350\)"/, 'Landed: the PR track of the delivery fact');
  assert.match(landed, /<span class="small mute">merged [^<]+<\/span>/, 'the merge time from /api/lane');
  assert.match(landed, /href="https:\/\/example\.invalid\/pr\/349"[^>]*>#349<\/a> <span class="chip idle">closed<\/span>/, 'an earlier PR of the lane, once');
  assert.equal((x.match(/class="ltrack"/g) ?? []).length, 1, 'one PR track in the open row');
  assert.equal(x.split('href="https://example.invalid/pr/350"').length - 1, 1, 'the PR is linked once in the open row: by its track');
  assert.match(x, /<div class="lpath small"><span class="chip ok">landed as PR #350<\/span><\/div>/, 'the path-to-main chip is the delivery fact, in the colour of its tone');
  assert.doesNotMatch(x.replace(/<span class="ltrack"[^]*?<\/span><\/span>/, '').replace(/<div class="lpath small">[^]*?<\/div>/, ''), /#350|PR 350/, 'beside its track and its fact the PR is said nowhere else in the open row');
  assert.doesNotMatch(x, /lane-prs|Pull requests/, 'no second PR list in the details');
  const dec = lineOf(x, 'Decided');
  assert.match(dec, /<a class="rid r-q" href="#" data-rid="Q-80"[^>]*>Q-80<\/a> <span class="prose pinline">reader: where the parse lives<\/span> <span class="mute">→ <span class="prose pinline">\(a\) in lib<\/span><\/span>/, 'Decided: the ruling and its answer');
  assert.doesNotMatch(dec, /Q-81/, 'an open question is not decided');
  const open = lineOf(x, 'Open');
  assert.match(open, /<a class="rid r-q" href="#" data-rid="Q-81"[^>]*>Q-81<\/a> open question/, 'Open: the open question');
  assert.match(open, />Q-81<\/a> open question · 1 plan stage not queued yet$/, 'one question is said once: "Q-81 open question · 1 open ruling" read as two');
  assert.ok(h.indexOf('class="lboard"') < h.indexOf('id="lane-det"'), 'Details no longer renders above the board');
  assert.match(x, /<section class="lane-det" id="lane-det">[^]*id="lane-findings"[^]*every<\/strong> pytest line[^]*id="lane-follow"[^]*Plan of pytest-reader <span class="small mute">\(RUN-136, 1 stage not queued yet\)[^]*S2<\/b> xdist - not queued yet: Norn queues it[^]*id="lane-outputs"/, 'findings, the plan and outputs inside the open row');
  assert.doesNotMatch(x, /Rulings asked on this lane/, 'the rulings are the Decided line, not a second list');
  const css = fs.readFileSync(path.join(DASH, 'css', 'lanes.css'), 'utf8');
  assert.match(css, /\.lrow:has\(>\.lopen\[aria-expanded=true\]\)>\.ltrack\{visibility:hidden\}/, 'the row\'s own track steps back while the story says it');
  assert.match(css, /\.lstory\{display:grid;grid-template-columns:max-content minmax\(0,1fr\)/);
});

test('S4 a lane with no run says so in words: committed by hand once its PRs are loaded (Landed shows the PR and its merge), or nothing built yet', () => {
  const hand = expOf(storyOf([HAND], ['slop-waiver-b9'], HAND_DET), 'slop-waiver-b9');
  assert.deepEqual([...hand.matchAll(/<dt>(\w+)<\/dt>/g)].map(m => m[1]), STORY);
  assert.match(lineOf(hand, 'Ran'), /no run: committed by hand/);
  assert.match(lineOf(hand, 'Landed'), /^<a href="https:\/\/example\.invalid\/pr\/364"[^>]*>#364<\/a> <span class="chip ok">merged<\/span> <span class="small mute">[^<]+<\/span>$/, 'the PR and its merge, from the lane\'s PRs');
  assert.match(lineOf(hand, 'Cost'), /no Claude spend/); assert.match(lineOf(hand, 'Asked'), /no brief/);
  // not loaded: the row states nothing it does not know - no "by hand", no "nothing built", nothing about what landed
  const h = storyOf([HAND, BARE], ['slop-waiver-b9', 'bare']);
  for (const n of ['slop-waiver-b9', 'bare']) {
    const x = expOf(h, n);
    assert.match(lineOf(x, 'Ran'), /^<span class="mute">no run<\/span>$/, n); assert.match(lineOf(x, 'Landed'), /^<span class="mute">not loaded<\/span>$/, n);
    assert.match(lineOf(x, 'Decided'), /data-act="lane-detail"/, `${n}: a row whose details are not loaded offers to load them`);
  }
  const bare = expOf(storyOf([BARE], ['bare'], { ...HAND_DET, lane: 'bare', prs: [] }), 'bare');
  assert.match(lineOf(bare, 'Ran'), /nothing built yet/); assert.match(lineOf(bare, 'Landed'), /^<span class="mute">no pull request on record<\/span>$/, 'loaded, and the records hold none');
  assert.match(lineOf(bare, 'Open'), /nothing open/);
});

// on a plan the server sends a lane no dollars (routes/lanes.mjs lanesWithSpend): every opened lane read "no Claude spend", over the runs that Claude had made
test('S4 Cost on a plan says that dollars are not counted; "no Claude spend" is only said of a lane whose spend was read', () => {
  const cost = usd => lineOf(expOf(storyOf([{ ...READER, usd }], ['pytest-reader']), 'pytest-reader'), 'Cost').replace(/<[^>]+>/g, '');
  assert.deepEqual([undefined, { total: 0, runs: 0, est: 0, no_cost: 0 }].map(cost), ['not counted in dollars on a plan', 'no Claude spend']);
});

test('S4 opening a row loads its story (GET /api/lane) into that row; no close button of its own: the chevron closes the row', async () => {
  const { acts } = await import('../engine/dash/pages/lanes-acts.mjs');
  const was = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'history', { value: { replaceState() {} }, configurable: true, writable: true });
  try {
    const S = { tab: 'lanes', place: null, laneOpen: new Set(), laneDetail: null, laneDet: null, laneFile: null }, asked = [];
    let paints = 0; const row = { querySelector: s => (s === '.lexp' ? {} : b) }, b = { dataset: { act: 'lane-open', project: 'k', lane: 'pytest-reader' }, closest: () => row, setAttribute() {}, getAttribute() {} };
    const c = { S, tabUrl: () => '', lanesRepaint: () => { paints++; }, get: u => { asked.push(u); return Promise.resolve(READER_DET); } };
    acts['lane-open'](b, c); await new Promise(r => setImmediate(r));
    assert.deepEqual(asked, ['/api/lane?project=k&lane=pytest-reader']); assert.equal(S.laneDetail, 'k:pytest-reader'); assert.equal(S.laneDet, READER_DET); assert.ok(paints >= 1);
    acts['lane-open'](b, c); acts['lane-open'](b, c); await new Promise(r => setImmediate(r));
    assert.equal(asked.length, 1, 'a re-open of the loaded row asks nothing again');
    assert.equal(acts['lane-detail-close'], undefined, 'no separate Details panel to close');
  } finally { if (was) Object.defineProperty(globalThis, 'history', was); else delete globalThis.history; }
});

test('S4 the browser at 390 px: a click on the chevron opens the lane\'s story in place, the six lines and the details inside the row; no sideways scroll', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    const name = (await f.get('/api/lanes?project=kestrel')).data.lanes[0].name;
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#lane-${name} .lopen')`, 90000), 'rows');
    await pg.ev(`document.querySelector('#lane-${name} .lopen').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#lane-${name} .lexp:not([hidden]) #lane-det')`, 30000), 'the details load inside the row');
    assert.deepEqual(await pg.ev(`[...document.querySelectorAll('#lane-${name} .lstory dt')].map(x => x.textContent)`), STORY);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the story open');
  } finally { await pg.close(); await f.done(); }
});

// ui-pass S4 round 2: the live trial - a dashboard that has just started has no deliverables answer yet (GET /api/lanes backlog.pending,
// server.mjs deliverablesOf, ~1 min): Landed must not say "nothing landed" / "no PR yet" about work that merged hours before. S2b: Landed
// is the delivery fact of the lane's state, read from the records - it waits for no child's answer, so it is the same while pending
const OUT = { kind: 'code', text: 'code → PR to kestrel/prism' }, QUIET_DET = { project: 'k', lane: 'bare', dir: '/s/notes/bare', outputs: [], written: [], asks: [], prs: [], output: OUT };   // lanes-size S1: the output comes with the details
test('S4 r2 Landed needs no deliverables answer: the delivery fact\'s track while it is pending too; with no such fact and no pull request it says so, never where code would go', () => {
  const merged = lane('stage-landed', 'today', { said: [dlvFact('merged', 374, 'green', 'landed as PR #374')] });
  const quiet = lane('bare', 'waiting', { run: null, run_state: null, runs: [] }), none = lane('typeless', 'waiting', { run: null, run_state: null, runs: [] });
  const at = (rows, backlog, det = null) => renderTab('lanes', { lanes: rows, backlog }, { project: 'k', now: Date.parse('2026-12-01T09:00:00Z'), laneShow: ALL, laneOpen: new Set(rows.map(l => `k:${l.name}`)), laneDetail: det && `k:${det.lane}`, laneDet: det });
  for (const backlog of [{ pending: true }, { pending: false, n: 0, text: 'done, not merged: 0' }]) {
    const h = at([merged, quiet, none], backlog), w = backlog.pending ? 'pending' : 'answered';
    assert.match(lineOf(expOf(h, 'stage-landed'), 'Landed'), /^<span class="ltrack"[^>]*aria-label="PR track: merged \(PR #374\)"/, `${w}: the merged PR, from the delivery fact`);
    assert.equal(lineOf(expOf(at([merged, quiet, none], backlog, QUIET_DET), 'bare'), 'Landed'), '<span class="mute">no pull request on record</span>', `${w}: no delivery fact and no PR - a lane that made no commit read "code → PR to" its repository`);
    assert.equal(lineOf(expOf(at([quiet], backlog, { ...QUIET_DET, prs: [{ on_main: true, dlv: 'DLV-4', branch: 'norn/bare' }] }), 'bare'), 'Landed').replace(/<[^>]+>/g, ''), 'DLV-4 on main, no pull request known', `${w}: git found its work on main, and neither a record nor the scan names a PR. It may have had none: 7 of 43 such merges went to main without one`);
    assert.equal(lineOf(expOf(h, 'typeless'), 'Landed'), '<span class="mute">not loaded</span>', `${w}: no fact, no output, its PRs not loaded - nothing is claimed`);
    for (const n of ['bare', 'typeless']) assert.equal(lineOf(expOf(h, n), 'Ran'), '<span class="mute">no run</span>', `${w} ${n}: by hand or nothing built is not known before its PRs are loaded`);
    assert.doesNotMatch(h, /no PR yet|nothing landed/, `${w}: no row states it, open or closed`);
  }
});

test('S4 r2 the open row says why it is slow once', () => {
  const g = { stage: 'S2', line: '2 of 4 items', items: [{ state: 'done', title: 'red tests' }], pace: { words: '40 min a stage, 2x the usual' }, slow: { line: 'slow: the third round of review on one test' } };
  const x = expOf(storyOf([lane('crawl', 'running', { run_state: 'running', progress: g })], ['crawl']), 'crawl');
  assert.equal(x.split('the third round of review on one test').length - 1, 1, 'the slow line once');
  assert.doesNotMatch(x, /Why slow/);
});

// ui-pass S5 (the owner's Lanes vs Runs split, RM-b-38): an open Lanes row holds its latest run's live feed - the one detached feed of
// pages/runs-feed.mjs, mounted into that row's #run-feed-slot. Only the row whose story is loaded (S.laneDetail: the last opened) has the
// slot, so the page never holds two; the row's Feed opens that row in place instead of changing page
const slots = h => (h.match(/id="run-feed-slot"/g) ?? []).length;
test('S5 the open row holds its latest run\'s feed slot; one slot on the page at most, in the last opened row', () => {
  const det = { project: 'k', asks: [], prs: [] }, two = storyOf(ROWS, ['halt', 'go'], det);
  assert.equal(slots(two), 1, 'two open rows: one feed slot');
  assert.match(expOf(two, 'halt'), /<section id="run-feed-slot" data-project="k" data-run="RUN-4" data-kind="tools" data-seed="lane"><\/section>/, 'in the row whose story is loaded, its latest run');
  assert.equal(slots(expOf(two, 'go')), 0, 'the other open row has none');
  assert.equal(slots(storyOf(ROWS, ['halt'], null)), 0, 'a row opened by a link (no story loaded) has none until it is loaded');
  assert.equal(slots(renderTab('lanes', { lanes: ROWS }, { project: 'k', now: Date.now(), laneShow: ALL, laneOpen: new Set(), laneDetail: 'k:halt', laneDet: det })), 0, 'a closed row: no feed');
  assert.equal(slots(storyOf([lane('far', 'away', { home: 'a', run: null })], ['far'], det)), 0, 'no run: no feed');
  assert.match(page(), /<button data-act="lane-feed" data-project="k" data-lane="halt" data-run="RUN-4" title="Open RUN-4's live feed in this row">Feed<\/button>/, 'Feed names the row it opens');
  const css = fs.readFileSync(path.join(DASH, 'css', 'lanes.css'), 'utf8');
  assert.match(css, /\.lexp \.rd-feed\{[^}]*min-width:0/, 'the feed in a row never widens it (390 px)');
});

test('S5 the row\'s Feed opens that row with its story and feed in place: no page change, the last opened row takes the feed', async () => {
  const { acts } = await import('../engine/dash/pages/lanes-acts.mjs');
  const urls = [], was = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'history', { value: { replaceState: (a, b, u) => urls.push(u) }, configurable: true, writable: true });
  try {
    const S = { tab: 'lanes', place: null, laneOpen: new Set(), laneDetail: null, laneDet: null, laneFile: null }, asked = [], went = [];
    let paints = 0; const c = { S, tabUrl: () => `?tab=lanes&lane=${S.place?.id ?? ''}`, lanesRepaint: () => { paints++; }, get: u => { asked.push(u); return Promise.resolve({ project: 'k', asks: [], prs: [] }); }, feedGo: (p, r) => went.push(r) };
    acts['lane-feed']({ dataset: { act: 'lane-feed', project: 'k', lane: 'halt', run: 'RUN-4' } }, c); await new Promise(r => setImmediate(r));
    assert.deepEqual([went, S.laneOpen.has('k:halt'), S.laneDetail, urls.at(-1)], [[], true, 'k:halt', '?tab=lanes&lane=halt'], 'the row opens in place, its story loads, the link keeps it');
    assert.ok(paints >= 1, 'a repaint mounts the feed');
    const n = paints; acts['lane-feed']({ dataset: { act: 'lane-feed', project: 'k', lane: 'halt', run: 'RUN-4' } }, c);
    assert.ok(S.laneOpen.has('k:halt') && paints > n, 'Feed on an open row keeps it open (never a close) and repaints');
    acts['lane-feed']({ dataset: { act: 'lane-feed', project: 'k', lane: 'go', run: 'RUN-2' } }, c); await new Promise(r => setImmediate(r));
    assert.equal(S.laneDetail, 'k:go', 'another row takes the one feed');
    const row = { querySelector: s => (s === '.lexp' ? {} : b) }, b = { dataset: { act: 'lane-open', project: 'k', lane: 'go' }, closest: () => row, setAttribute() {}, getAttribute() {} };
    const p0 = paints; acts['lane-open'](b, c);
    assert.ok(!S.laneOpen.has('k:go') && paints > p0, 'closing the row that holds the feed repaints: the feed stops');
  } finally { if (was) Object.defineProperty(globalThis, 'history', was); else delete globalThis.history; }
});

test('S5 the browser at 390 px: a row\'s Feed opens the live feed inside that row on the Lanes page; one feed on the page; no sideways scroll', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#main [data-act="lane-feed"]')`, 90000), 'a lane row with a Feed button');
    const [name, run] = await pg.ev(`(b => [b.dataset.lane, b.dataset.run])(document.querySelector('#main [data-act="lane-feed"]'))`);
    await pg.ev(`document.querySelector('#main [data-act="lane-feed"]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#lane-${name} .lexp:not([hidden]) #run-feed #feed-head')?.textContent.includes('${run}')`, 30000), 'the feed inside the row');
    assert.equal(await pg.ev('document.body.dataset.tab'), 'lanes', 'no page change');
    assert.equal(await pg.ev(`document.querySelectorAll('#run-feed, #run-feed-slot').length`), 1, 'one feed on the page');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the feed open');
  } finally { await pg.close(); await f.done(); }
});
