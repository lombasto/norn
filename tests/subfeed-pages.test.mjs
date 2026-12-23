// A run that waits on its foreground subagents reads "delegating (n subagents)", never stalled (owner): the Runs row and document, the
// Lanes row, and the run document's subagent list with its cue to the subagents' feeds; the feed section's subagent bar (a pure paint
// and the stream URL: no browser here, the EventSource wiring is read from the module's source). Synthetic rows only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab } from '../engine/dash/ui.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { runsViewOf } from '../engine/dash/pages/runs.mjs';
import { LANE_SHOW } from '../engine/dash/pages/lanes.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const NOW = Date.parse('2026-11-23T12:00:00Z'), ago = x => new Date(NOW - x * 60000).toISOString();
const DELEG = { line: '2 of 5 items done, delegating (2 subagents)', now: null, done: 2, total: 5, items: [], alarms: [], subagents: { live: 2, waiting: 2, last: ago(1) },
  pace: { state: 'delegating', label: 'delegating (2 subagents)', subagents: 2, elapsed_min: 30, budget_min: 90, words: 'waits on 2 subagents' } };
const KIDS = [{ id: 'a1', kind: 'subagent', agentType: 'Explore', description: 'Find the feed route in the server', foreground: true, state: 'running', first: ago(9), last: ago(1), model: 'claude-opus-5-5' },
  { id: 'a2', kind: 'subagent', agentType: 'general-purpose', description: 'Write the lanes test', foreground: true, state: 'finished', first: ago(8), last: ago(4), model: 'claude-opus-5-5' }];
const runs = () => ({ dwarves: { brokk: { id: 'brokk', name: 'Brokk' } }, tree: [{ id: 'RUN-3', dwarf: 'brokk', kind: 'worker', executor: 'claude', model: 'claude-opus-5-5', lane: 'gen', stage: 'S1', state: 'running',
  started: ago(30), project: 'kestrel', acts: { tools: 40, words: 900, commits: 1 }, children: KIDS, progress: DELEG }], queue: [], plan: { parts: [] } });
const page = (run = null) => renderTab('runs', runs(), { now: NOW, projects: [], runsView: runsViewOf(new URLSearchParams()), run });
const rowOf = (html, id) => html.match(new RegExp(`<tr class="rrow[^"]*" id="node-${id}"[^]*?<!--/row-->`))?.[0] ?? '';
const docOf = html => html.slice(html.lastIndexOf('<article', html.indexOf('id="run-doc"')));

test('a delegating run on Runs: the row and the document say "delegating (2 subagents)" on a calm chip, never bad / warn', () => {
  const r = rowOf(page(), 'RUN-3');
  assert.match(r, /<span class="chip running">delegating \(2 subagents\)<\/span>/, 'the pace chip prints the label, live colour');
  assert.doesNotMatch(r, /class="chip (bad|warn)"|rline small (bad|warn)/, 'not urgent');
  assert.match(r, /2 subagents/, 'the row counts its subagents');
  const d = docOf(page('RUN-3'));
  assert.match(d, /<span class="chip running">delegating \(2 subagents\)<\/span>/, 'the document head chip');
  assert.doesNotMatch(d, /chip (bad|warn)">delegating/);
});

test('the run document lists each subagent (name, description, state, last activity) and cues the subagent feeds', () => {
  const d = docOf(page('RUN-3')), kids = d.match(/<ul class="rd-kids">[^]*?<\/ul>/)?.[0] ?? '';
  assert.match(kids, /Explore[^]*Find the feed route in the server[^]*chip running">running[^]*/, 'a running subagent');
  assert.match(kids, /general-purpose[^]*Write the lanes test[^]*chip ok">finished/, 'a finished one');
  assert.ok(kids.includes(fmtTime(KIDS[0].last, NOW)) && kids.includes(fmtTime(KIDS[1].last, NOW)), 'each one\'s last activity');
  assert.match(d, /2 subagents, 1 running/, 'the pace band counts them');
  assert.match(d, /<button[^>]*data-act="run-feed"[^>]*data-kind="tools"[^>]*>Subagent feeds ›<\/button>/, 'the cue to their feeds');
});

const lane = (name, progress) => ({ name, id: `L:${name}`, project: 'k', state: 'active', data: {}, run: 'RUN-3', run_state: 'running', started: ago(30), budget_min: 90, line: 'Running', said: [], progress,
  st: { lane: name, home: null, state: 'running', reason: 'Running', who: 'Norn', run: 'RUN-3', stage: 'S1', group: 'running', since: null, as_of: null, facts: [], acts: [], valid_until: null } });
const lanes = rows => renderTab('lanes', { lanes: rows }, { project: 'k', now: NOW, laneShow: LANE_SHOW.map(g => g[0]) });

test('a Lanes row: a delegating run says its label; a run with live background subagents shows their count', () => {
  const h = lanes([lane('deleg', DELEG)]);
  assert.match(h, /<span class="pace p-ok"[^>]*>delegating \(2 subagents\)<\/span>/);
  assert.doesNotMatch(h, /p-(bad|warn)/);
  const bg = { ...DELEG, line: '2 of 5 items done', now: { verb: 'editing', item: 3 }, pace: { state: 'on track', label: 'on track', subagents: 0, elapsed_min: 30, budget_min: 90 } };
  const h2 = lanes([lane('bg', bg)]);
  assert.match(h2, /<span class="pace p-ok"[^>]*>on track<\/span>\s*<span class="[^"]*mute[^"]*">2 subagents<\/span>/, 'the count beside the pace');
});

test('the feed of a run that ended goes on in the run its hand-off names, asks again for as long as the next session is being decided, else is closed', async () => {
  const { feedNext } = await import('../engine/dash/pages/runs-feed.mjs'), ho = (phase, run = 'RUN-3') => ({ phase, run });
  assert.deepEqual([0, 19, 20, 500].map(n => feedNext(ho('pending'), 'RUN-3', n)), [{ again: 3000 }, { again: 3000 }, { again: 10000 }, { again: 10000 }], 'the server ends the wait, never a count of tries');
  assert.deepEqual([feedNext(ho('pending'), 'RUN-3', 40, 29), feedNext(ho('pending'), 'RUN-3', 40, 30)], [{ again: 10000 }, {}], 'a server that is gone never ends it: 30 asks in a row with no answer do');
  assert.deepEqual([ho('pending', 'RUN-4'), ho('resumed', 'RUN-4'), ho('resumed'), null, undefined].map(h => feedNext(h, 'RUN-3')), [{ next: 'RUN-4' }, { next: 'RUN-4' }, {}, {}, {}]);
});

test('the feed\'s subagent bar: main + one button per subagent, the shown one pressed; a subagent\'s stream adds &sub=', async () => {
  const { feedSubs, feedUrl } = await import('../engine/dash/pages/runs-feed.mjs');   // named exports this change adds: a missing one fails this test alone
  const subs = [{ id: 'a1', name: 'Explore', description: 'Find the feed route in the server and the head event it sends', state: 'running', last: new Date(Date.now() - 3 * 60000).toISOString() },
    { id: 'a2', name: 'general-purpose', description: 'Write the lanes test', state: 'finished', last: null }];
  const h = feedSubs(subs, 'a1'), b = [...h.matchAll(/<button[^>]*data-feed-sub="([^"]*)"[^>]*aria-pressed="(true|false)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(b, [['', 'false'], ['a1', 'true'], ['a2', 'false']], 'three buttons, the shown one pressed');
  assert.match(h, /title="Find the feed route in the server and the head event it sends"/, 'the whole description in the title');
  assert.match(h, /3 min ago/); assert.match(h, /class="fchips/);
  assert.equal(feedSubs([], null), '', 'no subagents: nothing');
  assert.equal(feedUrl('kestrel', 'RUN-3', 'a1'), '/api/feed?project=kestrel&run=RUN-3&full=1&sub=a1');
  assert.equal(feedUrl('kestrel', 'RUN-3', null), '/api/feed?project=kestrel&run=RUN-3&full=1');
  const mod = fs.readFileSync(path.join(DASH, 'pages', 'runs-feed.mjs'), 'utf8');
  assert.match(mod, /id="feed-subs"/); assert.match(mod, /closest\('\[data-feed-sub\]'\)/, 'one click listener on the box');
  assert.match(mod, /subagent ended · feed closed/);
});
