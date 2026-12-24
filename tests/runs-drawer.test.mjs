// Runs: the agent and priority columns, the one-tap feed buttons and the compact run drawer (owner list 2026-11-23 item 4; SPEC 4
// R1-R7): Summary / Activity / Feed / Facts on the drawer's head, one section shown, a row tap opening Summary and any other open
// (a &run= load, another page's feed link) Feed; the close button with its Norn art and its classic X. Synthetic rows only.
// reads: engine/dash/routes/runs.mjs, engine/dash/prose.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab } from '../engine/dash/ui.mjs';
import { runsViewOf, runView, openRunView, RUN_VIEWS } from '../engine/dash/pages/runs.mjs';
import { closeBtn } from '../engine/dash/norn/assets.mjs';
import { alarmWords } from '../engine/lib/progress.mjs';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const NOW = Date.parse('2026-11-23T12:00:00Z'), ago = x => new Date(NOW - x * 60000).toISOString();
const items = n => Array.from({ length: n }, (_, i) => ({ n: i + 1, title: `item ${i + 1}`, state: i < 2 ? 'done' : i === 2 ? 'doing' : 'open' }));
const data = () => ({
  tree: [{ id: 'RUN-2', dwarf: 'brokk', agent: 'kestrel-implementer', priority: 'P1', kind: 'worker', executor: 'claude', model: 'claude-opus-5-5', effort: 'medium',
    lane: 'gen-water', stage: 'S3', state: 'running', started: ago(41), project: 'kestrel', acts: { tools: 212, words: 3100, commits: 4 }, children: [],
    progress: { line: 'wiring the reporter', items: items(7), done: 2, total: 7, pace: { state: 'on track', label: 'on track', elapsed_min: 41, budget_min: 90, sessions: 2, handoffs: 1 }, alarms: [] } },
  { id: 'RUN-1', kind_word: 'check-in', kind: 'worker', executor: 'claude', lane: 'old', state: 'exited', outcome: 'done', started: ago(90), ended: ago(60), project: 'kestrel', children: [] }],
  dwarves: { brokk: { id: 'brokk', name: 'Brokk' }, eitri: { id: 'eitri', name: 'Eitri' } },
  queue: [{ id: 'RUN-9', dwarf: 'eitri', kind: 'worker', lane: 'gen', stage: 'G2', queued: ago(25), project: 'kestrel' }],
  plan: { parts: [{ project: 'kestrel', priorities: ['P0', 'P1', 'P2'], upnext: [{ id: 'RUN-9', position: 1, status: 'waiting', priority: 'P1', estimate: { word: '~40 min' } }] }] },
});
const page = (run = null) => renderTab('runs', data(), { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run });
const rowOf = (html, id) => html.match(new RegExp(`<tr class="rrow[^"]*" id="node-${id}"[^]*?<!--/row-->`))?.[0] ?? '';
const cell = (row, label) => row.match(new RegExp(`<td[^>]*data-label="${label}"[^]*?</td>`))?.[0] ?? '';
const docOf = html => html.slice(html.lastIndexOf('<article', html.indexOf('id="run-doc"')));   // the drawer, from its <article>
const shown = doc => [...doc.matchAll(/<div class="rd-view" data-view="(\w+)"( hidden)?>/g)].filter(m => !m[2]).map(m => m[1]);

test('R1 the columns: agent and priority after run; the run cell holds the id, the agent cell the dwarf and the agent file', () => {
  const h = page(), heads = [...h.matchAll(/<th>([^<]*)<\/th>/g)].map(m => m[1]);
  assert.deepEqual(heads, ['state', 'run', 'agent', 'priority', 'lane · stage', 'ahead / behind', 'work', 'model', 'age', 'tools', 'words', 'commits', 'pace']);
  const r = rowOf(h, 'RUN-2');
  assert.doesNotMatch(cell(r, 'run'), /Brokk/, 'the dwarf left the run cell'); assert.match(cell(r, 'run'), /RUN-2/);
  assert.match(cell(r, 'agent'), /Brokk[^]*kestrel-implementer/, 'the dwarf and the agent file');
  assert.match(cell(rowOf(h, 'RUN-1'), 'agent'), /check-in/, 'no dwarf: the kind word');
  assert.match(cell(r, 'priority'), /class="chip idle prio"[^>]*>P1</, 'the run priority as a chip');
  assert.match(cell(rowOf(h, 'RUN-1'), 'priority'), /class="chip idle prio dflt"[^>]*>P2</, 'no priority: the default P2, faded');
  assert.match(cell(rowOf(h, 'RUN-9'), 'agent'), /Eitri/, 'a queued row: its dwarf (the agent arrives with the queue entry)');
});

test('R2 a queued row: the priority select in the priority cell, none in pace', () => {
  const q = rowOf(page(), 'RUN-9');
  assert.match(cell(q, 'priority'), /<select class="pl-prio" data-act="prio" data-project="kestrel" data-run="RUN-9"[^>]*>[^]*<option selected>P1<\/option>/);
  assert.doesNotMatch(cell(q, 'pace'), /<select/); assert.match(cell(q, 'pace'), /~40 min/, 'pace keeps the estimate');
});

test('R3 tools / words / commits are one-tap buttons to the feed of that kind; a row tap is run-open', () => {
  const r = rowOf(page(), 'RUN-2');
  for (const [k, v] of [['tools', '212'], ['words', '3,100'], ['commits', '4']]) assert.match(cell(r, k), new RegExp(`<button class="lnk rfeed" data-act="run-feed" data-run="RUN-2" data-project="kestrel" data-kind="${k}"[^>]*>${v}</button>`), k);
  assert.match(r, /^<tr class="rrow[^"]*" id="node-RUN-2" data-act="run-open" data-run="RUN-2" data-project="kestrel" tabindex="0"/);
  assert.doesNotMatch(r, /data-feed=/, 'data-feed is left to the other pages (they open Feed)');
  assert.match(cell(rowOf(page(), 'RUN-1'), 'tools'), /<span class="mute">-<\/span>/, 'none read: a dash, no button');
});

test('R4 R5 the drawer: 4 view buttons, one section shown; Feed for a &run= load, Summary after a row tap, the tapped kind seeds the feed', () => {
  runView.run = null;
  const load = docOf(page('RUN-2'));
  assert.deepEqual([...load.matchAll(/<button class="hf" data-act="run-view" data-view="(\w+)" aria-pressed="(\w+)">([^<]+)</g)].map(m => `${m[1]}:${m[2]}:${m[3]}`),
    RUN_VIEWS.map(([k, t]) => `${k}:${k === 'feed'}:${t}`), 'Summary · Activity · Feed · Facts, Feed pressed');
  assert.deepEqual(RUN_VIEWS.map(v => v[1]), ['Summary', 'Activity', 'Feed', 'Facts']);
  assert.deepEqual(shown(load), ['live'], 'Feed: the live section alone');
  assert.match(load, /<article class="rdoc drawer" id="run-doc" data-run="RUN-2" data-project="kestrel" data-view="feed"/);
  assert.match(load, /id="run-feed-slot" data-project="kestrel" data-run="RUN-2" data-kind="tools" data-seed="\d+"/, 'tools by default');
  openRunView('RUN-2', 'summary');
  const sum = docOf(page('RUN-2'));
  assert.deepEqual(shown(sum), ['summary']); assert.match(sum, /data-view="summary" aria-pressed="true"/);
  assert.match(sum, /id="run-feed-slot"/, 'the feed slot stays in the page: the stream never reconnects on a view switch');
  assert.match(sum, /item 1[^]*item 2[^]*item 3/); assert.doesNotMatch(sum.match(/<ol class="rd-items">[^]*?<\/ol>/)[0], /item 4/, 'the checklist folds to 3');
  assert.match(sum, /<summary class="small">4 more<\/summary>/);
  assert.match(sum, /41 min/, 'the pace band');
  openRunView('RUN-2', 'facts'); assert.deepEqual(shown(docOf(page('RUN-2'))), ['facts']);
  openRunView('RUN-2', 'activity'); const act = docOf(page('RUN-2'));
  assert.deepEqual(shown(act), ['live']); assert.match(act, /data-view="activity"/, 'Activity: the same live section, the event list hidden by the view');
  const s0 = runView.seq; openRunView('RUN-2', 'feed', 'commits');
  assert.match(docOf(page('RUN-2')), new RegExp(`data-kind="commits" data-seed="${s0 + 1}"`), 'a count tap: Feed with only that kind, a fresh seed');
  assert.match(docOf(page('RUN-1')), /data-view="feed" aria-pressed="true"/, 'another run opened from outside: Feed');
  runView.run = null;
});

test('R6 the feed: Activity details start closed (F.keep seeded), the kind toggles start with the seeded kind alone, no reconnect on a seed', () => {
  const mod = fs.readFileSync(path.join(DASH, 'pages', 'runs-feed.mjs'), 'utf8');
  assert.match(mod, /d\.open = F\.keep\.get\(d\.dataset\.k\) \?\? false/, 'a details the owner never opened is closed');
  assert.doesNotMatch(mod, /aria-pressed="true"/, 'no kind starts pressed in the markup');
  assert.match(mod, /kinds\(\[kind\]\)/, 'the seeded kind alone');
  const css = fs.readFileSync(path.join(DASH, 'css', 'runs.css'), 'utf8');
  assert.match(css, /\.rdoc\[data-view="activity"\] #feed-list/); assert.match(css, /\.rdoc\[data-view="feed"\] #feed-act/);
});

test('R7 closeBtn: the button with its label, the Norn art and the classic X; the run drawer uses it', () => {
  const b = closeBtn('data-act="runs-close"');
  assert.match(b, /^<button class="xclose" aria-label="Close \(Esc\)" title="Close \(Esc\)" data-act="runs-close">/);
  assert.match(b, /<img class="art xc-art" alt="" data-asset="icon-close-16" src="data:image\/svg\+xml,[^"]+"/);
  assert.match(b, /<svg class="xc-svg"[^>]*>[^]*style="stroke:var\(--bad\)"/);
  assert.doesNotMatch(b, />Close</, 'no text Close');
  assert.match(docOf(page('RUN-2')), /<button class="xclose"[^>]*data-act="runs-close"/);
  assert.match(docOf(page('RUN-404')), /<button class="xclose"[^>]*data-act="runs-close"/, 'the missing-run drawer too');
  const css = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8');
  assert.match(css, /:root\.norn \.xclose \.xc-svg\{display:none\}/); assert.match(css, /:root:not\(\.norn\) \.xclose \.xc-art\{display:none\}/);
  assert.match(fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), /href="\/norn\/norn\.css"/, 'norn.css loads in both looks');
});

test('run-closure S2: an ended row leads with its Done check, never "no checklist"; a stated "not done" is warn, its why in the drawer', () => {
  const d = data(), sk = [...items(4).map(x => ({ ...x, state: 'done', stated: true })), { n: 5, title: 'item 5', state: 'skipped', evidence: 'moved to S3', stated: true }];
  d.tree[1] = { ...d.tree[1], dod: { ok: true, tests: [] } };
  d.tree.push({ id: 'RUN-3', kind: 'worker', executor: 'claude', lane: 'gen', state: 'exited', outcome: 'done', started: ago(90), ended: ago(60), project: 'kestrel', children: [], dod: { ok: true, tests: [] },
    progress: { line: '4 of 5 · 1 not done', items: sk, done: 4, total: 5, skipped: 1, unstated: 0, pace: { state: 'on track', label: 'on track', elapsed_min: 30, budget_min: 60, sessions: 1, handoffs: 0 }, alarms: [] } });
  const h = renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()) }), one = cell(rowOf(h, 'RUN-1'), 'pace'), three = cell(rowOf(h, 'RUN-3'), 'pace');
  assert.match(one, /class="chip ok"[^>]*>Done ✓/); assert.doesNotMatch(one, /no checklist|ritems/, 'no declared checklist: the Done check alone');
  assert.match(three, /Done ✓[^]*4 of 5 · <span class="warn">1 not done<\/span>/);
  assert.match(cell(rowOf(h, 'RUN-2'), 'pace'), /2 of 7/, 'a live row keeps its count');
  const doc = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-3' }));
  assert.match(doc, /<li class="it-skipped"><span class="small mute">not done<\/span> item 5 <span class="small">- moved to S3<\/span><\/li>/);
});

// runs-size S2b: the row is cut (the closed row's closure keys); own commits, branch, worktree and the check time come with the details (runDet)
test('run-closure S4: the Result block says reviewed, followed, own commits, branch, worktree, and how old the git facts are past 20 min', () => {
  const d = data(), c = { state: 'carried', mark: { shape: 'arrow-ring', tone: 'blue' }, words: '3 commits not on main, carried by RUN-9 (queued)',
    reviewed: { kind: 'acted', by: 'RUN-8', refs: ['DEC-737'] }, followed: { kind: 'later', id: 'RUN-9', words: 'followed by RUN-9 (queued)' },
    own: { n: 3, on_main: 'no', how: null, took: null }, branch: { name: 'norn/old', exists: true, ahead: 7, behind: 0, pr: { number: 12, state: 'open' } },
    worktree: { path: 'C:/wt/old', exists: true, dirty: 0, live: null }, checked_at: { at: ago(35), age_ms: 35 * 60000, stale: true } };
  const cut = { state: c.state, mark: c.mark, words: c.words, reviewed: c.reviewed, followed: c.followed, branch: { exists: true, ahead: 7, behind: 0 } };
  d.tree[1] = { ...d.tree[1], stop: { ev: 'end', by: 'launcher', why: 'the Scope it read is stale' }, closure: cut };
  const det = cl => ({ key: 'kestrel|RUN-1', v: { run: { ...d.tree[1], closure: cl }, dwarves: {} } });
  const doc = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1', runDet: det(c) }));
  const res = doc.match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)[0];
  assert.match(res, /work<\/span><span><span class="closure c-carried"><svg[^]*carried by RUN-9/);
  assert.match(res, /reviewed<\/span><span>reviewed by RUN-8 \(names DEC-737\)</);
  assert.match(res, /followed<\/span><span>followed by <button class="lnk" data-act="run-open" data-run="RUN-9"/);
  assert.match(res, /own commits<\/span><span>3 commits, not on main/);
  assert.match(res, /branch<\/span><span><span class="mono">norn\/old · \+7 \/ -0 · PR #12 \(open\)/);
  assert.match(res, /worktree<\/span><span><span class="mono">C:\/wt\/old · clean/);
  assert.match(res, /checked 35 min ago/);
  const fresh = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1', runDet: det({ ...c, checked_at: { ...c.checked_at, stale: false } }) }));
  assert.doesNotMatch(fresh, /checked \d/, 'fresh facts: no age line');
  // RUN-b-2568, killed, its 6 commits merged from norn/b/usage-context, read "branch: none": "none" is a run whose worktree stood on no branch, 127 of 202 that said it
  const on = detached => docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1', runDet: det({ ...c, branch: null, detached }) })).match(/<span class="mute">branch<\/span><span>([^<]*)</)[1];
  assert.deepEqual([on(true), on(false)], ['none', 'not recorded']);
  assert.match(docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1', runDet: det({ ...c, own: { n: null, on_main: 'unknown' } }) })), /own commits<\/span><span>not known</, 'git was asked and could not tell, or no commit is on record');
  // while the details load: the row's work / reviewed / followed and the loading line, nothing drawn from a key the row does not carry
  const wait = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' })).match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)[0];
  assert.match(wait, /reviewed<\/span><span>reviewed by RUN-8 [^]*followed<\/span><span>followed by[^]*rd-loading/);
  assert.deepEqual(['undefined', 'own commits', 'worktree', '>branch<', 'checked'].filter(x => wait.includes(x)), [], 'loading: none of the loaded facts');
});

// the drawer of RUN-2079 said "reviewed RUN-2079": the ids its review names, read as the runs it reviewed, and the reviewer was never named
test('reviewed says who did it and what else that review names: never the run itself, nor what the followed words name', () => {
  const said = (by, refs, followed = { kind: 'later', id: 'RUN-9', words: 'followed by RUN-9 (done)' }) => { const d = data();
    d.tree[1] = { ...d.tree[1], closure: { state: 'closed', mark: null, words: '1 commit on main', reviewed: { kind: 'acted', by, refs }, followed, own: { n: 1, on_main: 'yes' }, branch: null, worktree: null } };
    return docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' })).match(/<span class="mute">reviewed<\/span><span>([^<]*)</)[1].replace('&#39;', "'"); };
  assert.equal(said('launcher', ['RUN-1']), "reviewed by Norn's rule", 'the end of a routine run');
  assert.equal(said('RUN-8', ['RUN-1', 'RUN-7', 'RUN-9']), 'reviewed by RUN-8 (names RUN-7)');
  assert.equal(said('RUN-8', ['DEC-7'], { kind: 'ruling', id: 'DEC-7', words: 'ruled in DEC-7' }), 'reviewed by RUN-8');
  assert.deepEqual([said('controller', ['DEC-7']), said('checkin', [])], ['reviewed by the controller (names DEC-7)', 'reviewed by a check-in']);
  // no word of what followed (a DONE run): the row's line ends with the review, the drawer has no "followed"
  const d = data(); d.tree[1] = { ...d.tree[1], closure: { state: 'closed', mark: null, words: '1 commit on main', reviewed: { kind: 'acted', by: 'controller', refs: [] }, followed: { kind: 'nothing', id: null, words: '' }, own: { n: 1, on_main: 'yes' }, branch: null, worktree: null } };
  const h = renderTab('runs', d, { ...S4_CTX, run: 'RUN-1' });
  assert.equal(cell(rowOf(h, 'RUN-1'), 'pace').replace(/<[^>]+>/g, '').trim(), 'reviewed by the controller'); assert.doesNotMatch(docOf(h), />followed</);
});

// runs-size S2b round 2: the row's children are cut to { id, kind, state }; a loaded drawer's Facts list each subagent's words from the details
test('runs-size S2b: a loaded drawer lists each subagent\'s type, description and last line from the details', () => {
  const d = data(), kid = { id: 'a1', kind: 'subagent', state: 'done' };
  d.tree[1] = { ...d.tree[1], children: [kid] };
  const runDet = { key: 'kestrel|RUN-1', v: { run: { ...d.tree[1], children: [{ ...kid, agentType: 'Explore', description: 'find the readers', last: ago(65) }] }, dwarves: {} } };
  const facts = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1', runDet })).match(/<div class="kv small rd-facts">[^]*?<\/section>/)?.[0] ?? '';
  assert.match(facts, /<ul class="rd-kids"><li><b>Explore<\/b> <span class="mute">find the readers<\/span>/);
});

// runs-look S1 (DIR-a-112): the owner could not tell from "69 % of its cache reads are tool output (Bash 64 %)" whether that was the
// work or a problem - the drawer's Summary says, for every reason a run needs a look, what was measured, against what, why it may be
// fine and what to do; a tool-spam alarm its classes, commands, files and largest results, its stage peers and the fixes
test('runs-look S1: the drawer explains each look reason - a tool-spam alarm with its breakdown, peers and fixes; a stalled pace; an ended run\'s dirty work', () => {
  const d = data(), detail = { tool_share: 0.69, limit_pct: 40, result_k: 36, cache_read: 9e6,
    classes: [{ key: 'test runner', calls: 30, tokens: 90000, share: 0.6 }, { key: 'file read', calls: 12, tokens: 20000, share: 0.07 }],
    commands: [{ key: 'test runner', cmd: 'node --test tests/a.test.mjs', calls: 30, tokens: 90000, reread: 5.4e6, share: 0.6 }, { key: 'search', cmd: 'grep -rn foo engine/', calls: 4, tokens: 8000, reread: 4e5, share: 0.044 }],
    files: [{ file: 'engine/lib/guard.mjs', reads: 3, whole: 2, tokens: 9000, share: 0.05 }],
    largest: [{ tool: 'test runner', what: 'node --test tests/a.test.mjs', tokens: 41000, at: 12 }], peers: { group: 'worker · implementation', n: 6, median_share: 0.31 }, verdict: 'above its peers',
    fixes: ['node --test tests/a.test.mjs (30 calls, 60 % of the cache reads): log to a file and print the tail or the failures'] };
  const spam = { id: 'GRD-7', state: 'open', ...alarmWords({ cls: 'tool-spam', why: '69 % of its cache reads are tool output (test runner 60 %)', detail, at: ago(30) }) };
  const look = { cls: 'stalled', words: 'no move for 52 min', numbers: 'no commit, edit or test change for 52 min', against: 'the stall line: 30 min with no move and no test running', fine: 'a long read', fixes: [], act: ['open its Feed', 'mail it'] };
  d.tree[0] = { ...d.tree[0], guard: [{ id: 'GRD-7', cls: 'tool-spam', why: 'x', state: 'open' }], progress: { ...d.tree[0].progress, pace: { ...d.tree[0].progress.pace, state: 'stalled', label: 'stalled' }, look, alarms: [spam] } };
  d.tree[1] = { ...d.tree[1], closure: { state: 'dirty', mark: { shape: 'square', tone: 'amber' }, words: '2 uncommitted files in C:/wt/old, no run uses it', reviewed: { kind: 'none', refs: [] },
    followed: { kind: 'none', id: null, words: 'nothing followed' }, own: { n: 0, on_main: 'none' }, branch: null, worktree: { path: 'C:/wt/old', exists: true, dirty: 2, live: null } } };
  const doc = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-2' }));
  const sec = doc.match(/<section class="rd-sec rd-alarms">[^]*?<\/section>/)?.[0] ?? '';
  assert.match(sec, /<h3>Needs a look/);
  const cards = [...sec.matchAll(/<div class="rd-alarm[^"]*" role="alert">[^]*?<!--\/look-->/g)].map(m => m[0]);
  assert.equal(cards.length, 2, 'the pace and the alarm, one card each');
  // readable-text S4: measured / compared with / fixes go through the renderer - their words read as text here (txt), the marks in the S4 rows
  const txt = h => h.replace(/<button[^>]*class="pcopy"[^>]*>[\s\S]*?<\/button>/g, '').replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
  assert.match(txt(cards[0]), /stalled[^]*measuredno commit, edit or test change for 52 min[^]*compared withthe stall line[^]*may be finea long read[^]*You can: open its Feed \/ mail it/);
  const t = cards[1];
  assert.match(txt(t), /measured69 % of its cache reads are tool output \(test runner 60 %\)/);
  assert.match(txt(t), /compared with[^]*its stage peers \(6 ended worker · implementation runs\) spend a median 31 % on tool output: above its peers/);
  assert.match(t, /may be fine<\/span><span>a first read of a big module/);
  assert.match(t, /fixes<\/span><span><ul class="rd-fixes"><li><span class="prose pinline">/); assert.match(txt(t), /node --test tests\/a\.test\.mjs \(30 calls, 60 % of the cache reads\): log to a file/);
  assert.match(t, /<caption>by tool<\/caption>[^]*test runner<\/td><td>30 calls<\/td><td>~90k<\/td><td>60 %<\/td>[^]*file read/);
  assert.match(t, /<caption>commands<\/caption>[^]*<td class="mono">node --test tests\/a\.test\.mjs<\/td><td>30 calls<\/td><td>~90k<\/td><td>60 %<\/td>[^]*grep -rn foo engine\//);
  assert.match(t, /<caption>files read<\/caption>[^]*<td class="mono">engine\/lib\/guard\.mjs<\/td><td>3 reads \(2 whole\)<\/td><td>~9k<\/td><td>5 %<\/td>/);
  assert.match(t, /<caption>largest results<\/caption>[^]*<td class="mono">test runner: node --test tests\/a\.test\.mjs<\/td><td>call 12<\/td><td>~41k<\/td>/);
  assert.match(t, /measured when raised, 30 min ago/);
  assert.match(t, /You can: mail it \(norn mail send --to RUN-2 --subject S --body B\)/, 'the move names the run by its mail address, with what mail send needs');
  assert.doesNotMatch(t, /--to run:/, 'run:RUN-n is no mail address: mail send refuses it');
  const ended = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' }));
  const c = ended.match(/<div class="rd-alarm[^"]*" role="alert">[^]*?<!--\/look-->/)?.[0] ?? '';
  assert.match(c, /chip warn">dirty work<[^]*may be fine<\/span><span>[^<]+[^]*You can: /);
  assert.match(txt(c), /measured2 uncommitted files in …\/wt\/old, no run uses it[^]*compared with\S/, 'the worktree a path chip (its tail shown)');
});

test('ui-pass S5 a Runs row shows that a click opens its feed: a Feed cue in the run cell opens the drawer on Feed; one feed slot on the page', () => {
  runView.run = null;
  const h = page(), r = rowOf(h, 'RUN-2');
  assert.match(cell(r, 'run'), /<button class="lnk rcue" data-act="run-feed" data-run="RUN-2" data-project="kestrel" data-kind="tools" title="Open RUN-2's live feed">Feed ›<\/button>/, 'the cue, visible in the row');
  assert.doesNotMatch(cell(rowOf(h, 'RUN-9'), 'run'), /rcue/, 'a queued run has no feed yet: no cue');
  assert.equal((page('RUN-2').match(/id="run-feed-slot"/g) ?? []).length, 1, 'the drawer holds the one slot');
  assert.equal((h.match(/id="run-feed-slot"/g) ?? []).length, 0, 'no drawer: no feed');
  runView.run = null;
});

// readable-text S4 (PLAN section 5, RM-b-30): the run document's own texts go through the one renderer (prose.mjs) - the run's summary line
// (once only a lane's Details had it) and its why in the Result block across the drawer's width; the closure line, the alarm cards'
// measured / compared with / fixes and a refusal's why carry chips, values and path chips. The texts are of this home's records (RUN-b-432, RUN-b-1693)
const S4_SUM = 'RM-b-9 contract: meta->norn shims + compat.json deleted, K16 31->0, tests green except launch-args/dod (also red on main); pushed bc77b18';
const S4_WHY = 'norn slop check (82c09cda..HEAD): 1 BLOCK K10, an import cycle guard-scan -> instructions -> setup. setup.mjs\'s doctor line imports insViewFile from guard-scan.mjs. Smallest fix: move insViewFile into ctxitems.mjs and change every caller, which '
  + 'touches guard-scan.mjs and engine/bin/norn.mjs, both outside Scope (owner/coordinator to approve). Also: 2 reds in the named tests, unconfirmed (dash-speedwatch loop_max 274>250 '
  + 'under heavy load; the second file is not known); the rerun was refused because the test budget was spent. Details in NOTES ## S7 / RUN-b-1693.';   // 565 characters
const S4_CTX = { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), prose: { kestrel: { lanes: ['wo-routes'], repo: 'o/r' } } };
test('readable-text S4: the Result block shows the run\'s own summary and its why through the renderer, across the drawer; a live run has no Result', () => {
  const d = data();
  d.tree[1] = { ...d.tree[1], outcome: 'stopped', summary: S4_SUM, stop: { ev: 'end', by: 'launcher', why: S4_WHY } };
  const doc = docOf(renderTab('runs', d, { ...S4_CTX, run: 'RUN-1' })), res = doc.match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)[0];
  const said = res.match(/<div class="rd-said small">([^]*?)<div class="kv small">/)?.[1] ?? '';
  const sum = said.match(/<div class="rd-text"><span class="mute">summary<\/span>([^]*?)<\/div><!--\/text-->/)?.[1] ?? '', why = said.match(/<div class="rd-text"><span class="mute">why<\/span>([^]*?)<\/div><!--\/text-->/)?.[1] ?? '';
  assert.match(sum, /^<div class="prose/, 'the summary: a prose block'); assert.match(why, /^<div class="prose/, 'the why: a prose block');
  assert.match(sum, /<a class="rid r-rm" href="#" data-rid="RM-b-9" data-project="kestrel">RM-b-9<\/a>/, 'RM-b-9 a chip of its project');
  assert.match(sum, /<span class="pba" title="before → after"><span class="pv">31<\/span><span class="parr">→<\/span><span class="pv">0<\/span><\/span>,/, '31 -> 0 a pair, the comma outside');
  assert.match(sum, /<span class="ppath" data-path="compat\.json" data-project="kestrel">/, 'compat.json a path chip');
  assert.match(sum, /pushed <a class="rid r-sha" href="https:\/\/github\.com\/o\/r\/commit\/bc77b18"/, 'the sha a commit link');
  assert.match(why, /guard-scan <span class="parr">→<\/span> instructions <span class="parr">→<\/span> setup/, 'the cycle as one chain');
  assert.match(why, /data-path="guard-scan\.mjs"/); assert.match(why, /pclamp/, '565 characters: clamped, "more" on the phone');
  assert.doesNotMatch(res.match(/<div class="kv small">[^]*$/)[0], /<span class="mute">why<\/span>/, 'the why left the two-column grid');
  assert.doesNotMatch(docOf(renderTab('runs', d, { ...S4_CTX, run: 'RUN-2' })), /id="run-result"|rd-said/, 'a live run: no Result, no summary');
  const bare = docOf(renderTab('runs', data(), { ...S4_CTX, run: 'RUN-1' }));
  assert.doesNotMatch(bare, /rd-said/, 'no summary and no why: no block');
});

test('readable-text S4: the closure line, the alarm cards\' measured / compared with / fixes and a refusal\'s why carry chips, values and path chips', () => {
  const d = data(), c = { state: 'carried', mark: { shape: 'arrow-ring', tone: 'blue' }, words: '3 commits not on main', reviewed: { kind: 'acted', by: 'RUN-8', refs: ['DEC-737'] },
    followed: { kind: 'later', id: 'RUN-9', words: 'followed by RUN-9 (queued)' }, own: { n: 3, on_main: 'no' }, branch: null, worktree: null };
  d.tree[1] = { ...d.tree[1], closure: c, stop: { ev: 'end', by: 'launcher', why: 'tests/dash-latency.test.mjs:82 red on main, 2 !== 1' },
    refused: [{ ts: ago(70), guard: 'scope', words: 'out of scope', why: 'engine/dash/server.mjs is lane wo-routes\' (DEC-b-231)' }] };
  const look = { cls: 'stalled', words: 'no move for 52 min', numbers: 'no commit for 52 min in engine/lib/guard.mjs', against: 'the stall line of DEC-b-12: 30 min', fine: 'a long read', fixes: ['log node --test tests/a.test.mjs to a file'], act: ['open its Feed'] };
  d.tree[0] = { ...d.tree[0], progress: { ...d.tree[0].progress, pace: { ...d.tree[0].progress.pace, state: 'stalled', label: 'stalled' }, look } };
  const h = renderTab('runs', d, S4_CTX), line = cell(rowOf(h, 'RUN-1'), 'pace');
  assert.match(line, /<span class="prose pinline"><span class="ppath" data-path="tests\/dash-latency\.test\.mjs" data-project="kestrel" data-line="82">/, 'the why: a path chip with its line');
  assert.match(line, /<span class="pop pmono">!==<\/span>/, '2 !== 1 as written');
  assert.match(line, /<span class="mute"><span class="prose pinline">reviewed by <a class="rid r-run"[^>]*>RUN-8<\/a> \(names <a class="rid r-dec" href="#" data-rid="DEC-737" data-project="kestrel">DEC-737<\/a>\)<\/span><\/span>/, 'reviewed: who did it and the record, a chip each');
  assert.match(line, /followed by <button class="lnk" data-act="run-open" data-run="RUN-9"/, 'what followed keeps its run button');
  const card = docOf(renderTab('runs', d, { ...S4_CTX, run: 'RUN-2' })).match(/<div class="rd-alarm[^"]*" role="alert">[^]*?<!--\/look-->/)?.[0] ?? '';
  assert.match(card, /measured<\/span><span><span class="prose pinline">no commit for <span class="pv">52\u00a0min<\/span> in <span class="ppath" data-path="engine\/lib\/guard\.mjs"/);
  assert.match(card, /compared with<\/span><span><span class="prose pinline">the stall line of <a class="rid r-dec" href="#" data-rid="DEC-b-12" data-project="kestrel">DEC-b-12<\/a>: <span class="pv">30\u00a0min<\/span>/);
  assert.match(card, /<ul class="rd-fixes"><li><span class="prose pinline">log node --test <span class="ppath" data-path="tests\/a\.test\.mjs"/);
  const facts = docOf(renderTab('runs', d, { ...S4_CTX, run: 'RUN-1' })).match(/<div class="kv small rd-facts">[^]*?<\/section>/)?.[0] ?? '';
  assert.match(facts, /refused: out of scope<\/span> <span class="mute">[^<]* - <span class="prose pinline"><span class="ppath" data-path="engine\/dash\/server\.mjs"[^]*<a class="rid r-l" href="#" data-rid="L:wo-routes" data-project="kestrel">wo-routes<\/a>(?:'|&#39;)[^]*data-rid="DEC-b-231"/, 'a refusal\'s why: path, lane and record chips');
});

// runs-size S2d: the outcome line says its outcome once (the chip); a word the chip does not carry stays (a paused run's end outcome)
test('runs-size S2d: the Result\'s outcome line holds the outcome word once, for a done and a stopped run; a paused run keeps its end outcome', () => {
  const line = n => { const d = data(); d.tree[1] = { ...d.tree[1], ...n };
    return docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' })).match(/<span class="mute">outcome<\/span><span>([^]*?)<\/span>\s*<span class="mute">ran/)?.[1] ?? ''; };
  const words = h => h.replace(/<[^>]*>/g, ' ').trim().split(/\s+/);
  assert.deepEqual(words(line({ outcome: 'done' })), ['done'], 'done: the chip alone');
  assert.deepEqual(words(line({ outcome: 'stopped', stop: { ev: 'end', by: 'launcher', why: 'red' } })), ['stopped'], 'stopped: the chip alone');
  assert.deepEqual(words(line({ outcome: 'handoff', stop: { ev: 'pause', by: 'owner' } })), ['paused', 'handoff'], 'paused: the chip, then the end outcome it does not say');
});

// runs-size S2d, the browser: the Result's values hold still when the details load (one label column for every state), and at 390 the
// close box stays clear of the tabs with a title of one line and of two
test('runs-size S2d, the browser at 1440 and 390 px: the outcome value\'s x is the same loading and loaded; at 390 the close box is 8 px clear of every tab', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), S = f.pa.state;
  const run = dwarf => { const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', ...(dwarf ? { dwarf } : {}) } }).id;
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }); return id; };
  const one = run(null), two = run('thorgrimmund-ironbellows-deepforge');
  const X = `(() => { const o = [...document.querySelectorAll('#run-result .kv > span.mute')].find(e => e.textContent === 'outcome'); return o?.nextElementSibling.getBoundingClientRect().left ?? null; })()`;
  // the smallest gap between the close box and a tab: the larger of the x and the y gap of the two boxes
  const GAP = `(() => { const x = document.querySelector('#run-doc .rd-title .xclose').getBoundingClientRect(); return { w: x.width, h: x.height, lines: document.querySelector('#run-doc .rd-title').getBoundingClientRect().height,
    gap: Math.min(...[...document.querySelectorAll('#run-doc .rd-views button')].map(e => e.getBoundingClientRect()).map(b => Math.max(b.left - x.right, x.left - b.right, b.top - x.bottom, x.top - b.bottom))) }; })()`;
  try { for (const [w, h] of [[1440, 900], [390, 844]]) {
    const pg = await openPage([w, h]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
      const open = async (id, wait) => { await pg.go(`${f.url}/?project=kestrel&tab=runs&window=12h&run=${id}`, 60000); assert.ok(await pg.until(wait, 60000), `${id} at ${w}: ${wait}`);
        await pg.ev(`(document.querySelector('#run-doc [data-act="run-view"][data-view="summary"]').click(), true)`); };
      await pg.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/run?*' }] });   // GET /api/run held: the drawer stays loading
      await open(one, `!!document.querySelector('#run-doc #run-result .rd-loading')`);
      const before = await pg.ev(X);
      await pg.send('Fetch.disable');
      await open(one, `!!document.querySelector('#run-doc #run-result') && !document.querySelector('#run-doc[data-need], #run-doc .rd-loading') && /own commits/.test(document.querySelector('#run-result').textContent)`);
      const after = await pg.ev(X);
      assert.ok(Number.isFinite(before) && Math.abs(after - before) <= 1, `${w}: the outcome value at x ${before} loading, ${after} loaded`);
      if (w === 390) for (const [id, lines] of [[one, 'one line'], [two, 'two lines']]) {
        await open(id, `document.querySelector('#run-doc')?.dataset.run === ${JSON.stringify(id)} && !document.querySelector('#run-doc[data-need], #run-doc .rd-loading')`);
        const g = await pg.ev(GAP);
        assert.ok(g.gap >= 8, `390, a title of ${lines} (${g.lines} px): the close box ${g.gap} px from the nearest tab`); assert.deepEqual([g.w, g.h], [44, 44], 'the close box stays a 44 px touch target');
      }
    } finally { await pg.close(); }
  } } finally { await f.done(); }
});

test('readable-text S4, the browser at 390 px: the drawer\'s Summary with a 565-character why and its summary scrolls nothing sideways', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    const S = f.pa.state, id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen' } }).id;
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: S4_WHY, summary: S4_SUM } });
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=runs&window=12h&run=${id}`, 60000);
    assert.ok(await pg.until(`document.querySelector('#run-doc')?.dataset.run === ${JSON.stringify(id)}`, 60000), 'the drawer opens on the run');
    await pg.ev(`document.querySelector('#run-doc [data-act="run-view"][data-view="summary"]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#run-result .rd-said .prose .ppath')`, 30000), 'the Summary shows the why through the renderer');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the why and the summary');
  } finally { await pg.close(); await f.done(); }
});
