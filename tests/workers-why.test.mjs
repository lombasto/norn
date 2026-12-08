// header-agents S6 (SPEC-header-agents section 3, the merged S3; DIR-a-94 / DIR-a-88): the Workers box's open list says why work waits -
// each project row's tooltip (its split by kind and why its queue waits: held by a pause, at its max, the pool full, a reserve kept for
// another project), Total's tooltip (the whole computer, own-account executors by name and cap), the phone sheet's visible line under a
// row with queued work, and the foot line (held runs, the outside sessions or why they are unknown); one row per other home. Pure: a
// hand-built headcount, no page, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { workersBox, workersList, waitWhy, rowWhy, totalWhy, footWords, outsideWords, splitOf } from '../engine/dash/widgets.mjs';
import { dashCss } from './helpers/dash-css.mjs';

const AT = '2026-12-01T18:10:00.000Z', NOW = Date.parse(AT), ago = m => new Date(Date.parse(AT) - m * 60e3).toISOString();
const row = (project, x = {}) => ({ project, workers: 0, merge: 0, codex: 0, own: 0, queued: 0, held: 0, pause: null, reserve: 0, ceiling: null, checkin: 0, chat: 0, helpers: 0, ...x });
const ZERO = { workers: 0, merge: 0, codex: 0, own: 0 };
const home = (id, x = {}) => ({ home: id, name: null, running: { ...ZERO, workers: 1 }, queued: 0, by_project: [], polled_at: ago(2), fetched_at: null, fetch_error: null, stale: false, caps: null, ...x });
const hc = (projects, x = {}) => {
  const sum = k => projects.reduce((a, r) => a + r[k], 0);
  return { norn: { workers: { n: sum('workers'), cap: 'cap' in x ? x.cap : 8 }, merge: { n: sum('merge'), cap: 1 }, codex: { n: sum('codex'), cap: 2 }, own: x.own ?? [], queued: sum('queued'), held: sum('held'), projects },
    homes: x.homes ?? [], unsynced: [], outside: 'outside' in x ? x.outside : { claude: 2, codex: 0 } };
};
// the look-check fixture: busy, hemline paused with 3 held, prism at its max with 4 queued
const BUSY = [row('hemline', { pause: 'queue', queued: 3, held: 3 }), row('prism', { workers: 2, ceiling: 2, merge: 1, codex: 1, helpers: 2, chat: 1, queued: 4 }), row('sappers', { workers: 3 })];
const ORDER = BUSY.map(r => r.project);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const optOf = (html, name) => html.match(new RegExp(`<div class="lr[^"]*" role="option"[^>]*data-pick="${name}"[\\s\\S]*?(?=<div class="lr|</div><div class="wnote|</div><div class="wsyncl|</div><div class="wsum)`))[0];
const hhmm = at => { const d = new Date(at); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

test('the reasons, in the fill\'s order: held by a pause, at its max, the pool full, a reserve kept for another; none = no reason', () => {
  const h = hc(BUSY), n = h.norn;
  assert.equal(waitWhy(n, n.projects[0]), 'held by a pause');
  assert.equal(waitWhy(n, n.projects[1]), 'at its max (2)');
  assert.equal(waitWhy(n, n.projects[2]), null, 'nothing queued: no reason');
  const full = hc([row('a', { workers: 4, queued: 2 }), row('b', { workers: 4 })]).norn;
  assert.equal(waitWhy(full, full.projects[0]), 'the pool full (8/8)');
  // 1 slot free, b waits under its reserve of 2 (1 running): the free slot is kept for b
  const kept = hc([row('a', { workers: 6, queued: 2 }), row('b', { workers: 1, reserve: 2, queued: 1 })]).norn;
  assert.equal(waitWhy(kept, kept.projects[0]), 'a reserve kept for b');
  assert.equal(waitWhy(kept, kept.projects[1]), null, "its own reserve is no reason for itself");
  const room = hc([row('a', { workers: 2, queued: 2 }), row('b', { workers: 1, reserve: 2, queued: 1 })]).norn;
  assert.equal(waitWhy(room, room.projects[0]), null, 'room left beyond the reserves: no reason');
  const held = hc([row('a', { workers: 6, queued: 2 }), row('b', { workers: 1, reserve: 2, queued: 1, held: 1, pause: 'queue' })]).norn;
  assert.equal(waitWhy(held, held.projects[0]), null, 'a held project keeps no reserve');
  const nocap = hc([row('a', { workers: 9, queued: 2 })], { cap: null }).norn;
  assert.equal(waitWhy(nocap, nocap.projects[0]), null, 'no machine cap: never the pool full');
});

test('each project row\'s tooltip says its split by kind and why its work waits, in words', () => {
  const h = hc(BUSY), list = workersList(h, { project: 'prism', order: ORDER });
  // header-agents S7: the workers part says the row's n/max in words (its own max, else the machine cap), also at 0
  assert.equal(rowWhy(h.norn, h.norn.projects[1]), 'prism: 2 of 2 workers, 1 merge, 1 Codex, 2 helpers under them, the chat; 4 queued: at its max (2)');
  assert.match(optOf(list, 'prism'), /title="prism: 2 of 2 workers, 1 merge, 1 Codex, 2 helpers under them, the chat; 4 queued: at its max \(2\)"/);
  assert.match(optOf(list, 'hemline'), /title="hemline \(queue held\): 0 of 8 workers; 3 queued: held by a pause"/);
  assert.match(optOf(list, 'sappers'), /title="sappers: 3 of 8 workers"/);
  const nocap = hc(BUSY, { cap: null });
  assert.equal(rowWhy(nocap.norn, nocap.norn.projects[2]), 'sappers: 3 workers', 'no max at all: the bare count');
  assert.equal(rowWhy(nocap.norn, nocap.norn.projects[0]), 'hemline (queue held): nothing running; 3 queued: held by a pause');
  assert.equal(splitOf(row('x', { workers: 1, own: 1, checkin: 1 })), '1 worker, 1 own-account, the check-in');
});

test('Total\'s tooltip: the whole computer, own-account executors by name and cap, each waiting project\'s reason', () => {
  const h = hc(BUSY, { own: [{ name: 'grok', n: 1, cap: 2 }, { name: 'kimi', n: 0, cap: null }] });
  assert.equal(totalWhy(h.norn), 'every project on this computer: 5 of 8 workers, 1 of 1 merge, 1 of 2 Codex, grok 1 of 2, kimi 0, 2 helpers under them, the chat; 7 queued: hemline 3 held by a pause, prism 4 at its max (2)');
  assert.match(optOf(workersList(h, { order: ORDER }), 'all'), /title="Total: every project on this computer: 5 of 8 workers[^"]*grok 1 of 2[^"]*"/);
});

test('the phone sheet shows the same words as visible text under each row with queued work (no hover there; a tap picks)', () => {
  const h = hc(BUSY), list = workersList(h, { project: 'prism', order: ORDER });
  assert.match(optOf(list, 'prism'), /<span class="wwhy">prism: 2 of 2 workers, 1 merge, 1 Codex, 2 helpers under them, the chat; 4 queued: at its max \(2\)<\/span>/);
  assert.match(optOf(list, 'hemline'), /<span class="wwhy">hemline \(queue held\): 0 of 8 workers; 3 queued: held by a pause<\/span>/);
  assert.doesNotMatch(optOf(list, 'sappers'), /wwhy/, 'nothing queued: no line');
  const css = dashCss(), phone = css.slice(css.indexOf('header-agents S5: the Workers box takes a header row of its own'));
  assert.match(css, /\.lr \.wwhy\{display:none\}/, 'above phone width: the tooltip only');
  assert.match(phone, /\.lr \.wwhy\{display:block;grid-column:2\/-1;[^}]*white-space:normal;overflow-wrap:anywhere\}/, 'the phone: a wrapping line under the row');
});

test('the foot line: held runs and the outside sessions, or why they are not known; above + Add a project; wraps on a phone', () => {
  // dash-speed S11: the time is the page's clock at the strip answer (o.now); the headcount carries none (a sample time made every strip new)
  const h = hc(BUSY), at = AT, list = workersList(h, { order: ORDER, now: NOW });
  assert.equal(footWords(h, { now: NOW }), `3 queued are held: hemline is paused · outside Norn: Claude 2, Codex 0 at ${hhmm(at)}`);
  assert.match(list, /<div class="wsum" id="wk-sum">3 queued are held: hemline is paused · outside Norn: Claude 2, Codex 0 at \d\d:\d\d<\/div><div class="wfoot">[\s\S]*\+ Add a project/);
  assert.equal(footWords(hc(BUSY, { outside: { unknown: 'not sampled yet' } }), { now: NOW }), '3 queued are held: hemline is paused · outside Norn: not sampled yet');
  assert.equal(outsideWords({ unknown: 'the sample failed: tasklist timed out' }, { now: NOW }), `outside Norn: sample failed at ${hhmm(at)}: tasklist timed out`);
  assert.equal(outsideWords({ unknown: 'process listing is off in a test' }, { now: NOW }), 'outside Norn: process listing is off in a test');
  assert.equal(footWords(hc([row('a', { workers: 1 })], { outside: null })), 'outside Norn: not counted yet: the dashboard waits for its first count', 'no held runs: the outside part alone');
  const two = [row('a', { pause: 'all', queued: 1, held: 1 }), row('b', { pause: 'queue', queued: 2, held: 2 })];
  assert.match(footWords(hc(two)), /^3 queued are held: a and b are paused · /);
  const css = dashCss();
  assert.match(css, /\.wsum\{[^}]*white-space:normal;overflow-wrap:anywhere/, 'the foot line wraps, never widens the list or scrolls sideways');
  const mine = css.match(/\.wsum\{[^}]*\}|\.lr \.wwhy\{[^}]*\}/g).join('');
  assert.match(mine, /var\(--mute\)/); assert.doesNotMatch(mine, /#[0-9a-f]{3,6}\b|rgba?\(/i, 'palette variables only');
});

test('more than one other home: one row per home in the synced sessions, the busiest first, in the list and in the box', () => {
  const homes = [home('b', { name: 'laptop' }), home('c', { name: 'tower', running: { ...ZERO, workers: 3 }, stale: true, polled_at: ago(50) })];
  const h = hc(BUSY, { homes }), list = workersList(h, { now: NOW, order: ORDER }), box = workersBox(h, { now: NOW, project: 'prism', order: ORDER });
  assert.deepEqual([...list.matchAll(/<button type="button" class="lr fix info wsh"[^>]*><span>[\s\S]*?<span class="nm">([^<]+)<\/span>/g)].map(m => m[1]), ['tower', 'laptop']);
  assert.match(text(list), /tower 50m ago stale 3 0 0 Tower has not published for 50 min: the last known numbers\. laptop 2m ago 1 0 0 Its work on every project\./);
  assert.deepEqual([...box.matchAll(/<button type="button" class="wsh[^"]*" data-home="(\w+)"/g)].map(m => m[1]), ['c', 'b'], 'the box: both homes, the busiest first');
  assert.doesNotMatch(box, /more</, 'two homes: none hidden');
});
