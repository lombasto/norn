// Runs: the agent and priority columns, the one-tap feed buttons and the compact run drawer (owner list 2026-11-23 item 4; SPEC 4
// R1-R7): Summary / Activity / Feed / Facts on the drawer's head, one section shown, a row tap opening Summary and any other open
// (a &run= load, another page's feed link) Feed; the close button with its Norn art and its classic X. Synthetic rows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab } from '../engine/dash/ui.mjs';
import { runsViewOf, runView, openRunView, RUN_VIEWS } from '../engine/dash/pages/runs.mjs';
import { closeBtn } from '../engine/dash/norn/assets.mjs';
import { alarmWords } from '../engine/lib/progress.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const NOW = Date.parse('2026-11-23T12:00:00Z'), ago = x => new Date(NOW - x * 60000).toISOString();
const items = n => Array.from({ length: n }, (_, i) => ({ n: i + 1, title: `item ${i + 1}`, state: i < 2 ? 'done' : i === 2 ? 'doing' : 'open' }));
const data = () => ({
  tree: [{ id: 'RUN-2', dwarf: { id: 'brokk', name: 'Brokk' }, agent: 'kestrel-implementer', priority: 'P1', kind: 'worker', executor: 'claude', model: 'claude-opus-5-5', effort: 'medium',
    lane: 'gen-water', stage: 'S3', state: 'running', started: ago(41), project: 'kestrel', acts: { tools: 212, words: 3100, commits: 4 }, children: [],
    progress: { line: 'wiring the reporter', items: items(7), done: 2, total: 7, pace: { state: 'on track', label: 'on track', elapsed_min: 41, budget_min: 90, sessions: 2, handoffs: 1 }, alarms: [] } },
  { id: 'RUN-1', kind_word: 'check-in', kind: 'worker', executor: 'claude', lane: 'old', state: 'exited', outcome: 'done', started: ago(90), ended: ago(60), project: 'kestrel', children: [] }],
  queue: [{ id: 'RUN-9', dwarf: { id: 'eitri', name: 'Eitri' }, kind: 'worker', lane: 'gen', stage: 'G2', queued: ago(25), project: 'kestrel' }],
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

test('run-closure S4: the Result block says reviewed, followed, own commits, branch, worktree, and how old the git facts are past 20 min', () => {
  const d = data(), c = { state: 'carried', mark: { shape: 'arrow-ring', tone: 'blue' }, words: '3 commits not on main, carried by RUN-9 (queued)',
    reviewed: { kind: 'acted', by: 'RUN-8', refs: ['DEC-737'] }, followed: { kind: 'later', id: 'RUN-9', words: 'followed by RUN-9 (queued)' },
    own: { n: 3, on_main: 'no', how: null, took: null }, branch: { name: 'norn/old', exists: true, ahead: 7, behind: 0, pr: { number: 12, state: 'open' } },
    worktree: { path: 'C:/wt/old', exists: true, dirty: 0, live: null }, checked_at: { at: ago(35), age_ms: 35 * 60000, stale: true } };
  d.tree[1] = { ...d.tree[1], stop: { ev: 'end', by: 'launcher', why: 'the Scope it read is stale' }, closure: c };
  const doc = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' }));
  const res = doc.match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)[0];
  assert.match(res, /work<\/span><span><span class="closure c-carried"><svg[^]*carried by RUN-9/);
  assert.match(res, /reviewed<\/span><span>reviewed DEC-737/);
  assert.match(res, /followed<\/span><span>followed by <button class="lnk" data-act="run-open" data-run="RUN-9"/);
  assert.match(res, /own commits<\/span><span>3 commits, not on main/);
  assert.match(res, /branch<\/span><span><span class="mono">norn\/old · \+7 \/ -0 · PR #12 \(open\)/);
  assert.match(res, /worktree<\/span><span><span class="mono">C:\/wt\/old · clean/);
  assert.match(res, /checked 35 min ago/);
  const fresh = docOf(renderTab('runs', { ...d, tree: [d.tree[0], { ...d.tree[1], closure: { ...c, checked_at: { ...c.checked_at, stale: false } } }] }, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' }));
  assert.doesNotMatch(fresh, /checked \d/, 'fresh facts: no age line');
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
  assert.match(cards[0], /chip bad">stalled<[^]*measured<\/span><span>no commit, edit or test change for 52 min[^]*compared with<\/span><span>the stall line[^]*may be fine<\/span><span>a long read[^]*You can: open its Feed \/ mail it/);
  const t = cards[1];
  assert.match(t, /measured<\/span><span>69 % of its cache reads are tool output \(test runner 60 %\)/);
  assert.match(t, /compared with<\/span><span>[^<]*its stage peers \(6 ended worker · implementation runs\) spend a median 31 % on tool output: above its peers/);
  assert.match(t, /may be fine<\/span><span>a first read of a big module/);
  assert.match(t, /fixes<\/span><span><ul class="rd-fixes"><li>node --test tests\/a\.test\.mjs \(30 calls, 60 % of the cache reads\): log to a file/);
  assert.match(t, /<caption>by tool<\/caption>[^]*test runner<\/td><td>30 calls<\/td><td>~90k<\/td><td>60 %<\/td>[^]*file read/);
  assert.match(t, /<caption>commands<\/caption>[^]*<td class="mono">node --test tests\/a\.test\.mjs<\/td><td>30 calls<\/td><td>~90k<\/td><td>60 %<\/td>[^]*grep -rn foo engine\//);
  assert.match(t, /<caption>files read<\/caption>[^]*<td class="mono">engine\/lib\/guard\.mjs<\/td><td>3 reads \(2 whole\)<\/td><td>~9k<\/td><td>5 %<\/td>/);
  assert.match(t, /<caption>largest results<\/caption>[^]*<td class="mono">test runner: node --test tests\/a\.test\.mjs<\/td><td>call 12<\/td><td>~41k<\/td>/);
  assert.match(t, /measured when raised, 30 min ago/);
  assert.match(t, /You can: mail it \(norn mail send --to run:RUN-2\)/, 'the move names the run');
  const ended = docOf(renderTab('runs', d, { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run: 'RUN-1' }));
  const c = ended.match(/<div class="rd-alarm[^"]*" role="alert">[^]*?<!--\/look-->/)?.[0] ?? '';
  assert.match(c, /chip warn">dirty work<[^]*measured<\/span><span>2 uncommitted files in C:\/wt\/old, no run uses it[^]*compared with<\/span><span>[^<]+[^]*may be fine<\/span><span>[^<]+[^]*You can: /);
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
