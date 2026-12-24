// held-reply S1 (DIR-b-39, RM-b-84 S3): the owner's typed words on a question whose lane is held. A check-in skips a held lane, so the
// Inbox line must name the holder and the hold's end and say the holder answers (never "Waiting for a check-in to start"), and
// `norn status` and the digest list the reply for the holder (question id, lane, who holds it, minutes waiting). Not held / hold
// ended = the line as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { record, loadState, heldReplies, holdOnLane, holdWho } from '../engine/lib/records.mjs';
import { answererOf, replyParts } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { buildStatus } from '../engine/lib/status.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const MIN = 60000, T0 = Date.parse('2026-12-01T15:00:00Z'), at = ms => () => new Date(ms);
const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const rec = (s, ev, now = T0) => record(s, ev, { now: at(now), views: false });
const DUE = iso(T0 + 37 * MIN), STALE = 10 * MIN;
// a project with lane water, Q-1 open on it, the owner's typed words at T0 + 1 min; held = the controller chat holds water until T0 + 60 min
function setup({ held = true } = {}) {
  const s = mkTmp('held-reply-', 'p');
  rec(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water' } });
  const q = rec(s, { kind: 'question', ev: 'create', by: 'checkin', data: { lane: 'water', title: 'Which pump?', options: [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }] } }).id;
  if (held) rec(s, { kind: 'lane', ev: 'claim', id: 'L:water', by: 'controller', data: { until: iso(T0 + 60 * MIN), why: 'replanning', via: 'chat:chat' } });
  rec(s, { kind: 'question', ev: 'say', id: q, by: 'dashboard', data: { text: 'why a?', via: 'dashboard' } }, T0 + MIN);
  return { s, q };
}
// the Inbox line as the server builds it (server.mjs inbox: answererOf over the hold on the question's lane)
function line(s, q, now, hold = true) {
  const items = loadState(s).items, it = items[q], h = holdOnLane(items, it, now);
  const r = answererOf({ since: it.history.at(-1).ts, runs: [], due: DUE, hold: hold && h && { ...h, who: holdWho(h) } });
  return replyParts(r, now, STALE).html;
}

test('held-reply: the Inbox line of a reply on a held lane names the holder and the end of the hold and says the holder answers', () => {
  const { s, q } = setup(), now = T0 + 6 * MIN, html = line(s, q, now);
  assert.doesNotMatch(html, /Waiting for a check-in to start/);
  assert.match(html, /the controller chat/, 'who holds the lane');
  assert.ok(html.includes(fmtTime(iso(T0 + 60 * MIN), now)), 'until when');
  assert.match(html, /replanning/, 'its why, short');
  assert.match(html, /answers/);
  assert.match(html, /5:00/, 'how long the words wait');
});

test('held-reply: a lane that is not held, or a hold that ended, reads as today', () => {
  const { s, q } = setup({ held: false });
  assert.match(line(s, q, T0 + 6 * MIN), /^Not seen yet: the controller is not connected\. Waiting for a check-in to start · next check-in due /);
  const h = setup();
  assert.equal(line(h.s, h.q, T0 + 61 * MIN), line(h.s, h.q, T0 + 61 * MIN, false), 'the hold ended at T0 + 60 min: the check-in line (here overdue)');
  rec(h.s, { kind: 'lane', ev: 'release', id: 'L:water', by: 'controller', data: { why: 'done' } }, T0 + 10 * MIN);
  assert.match(line(h.s, h.q, T0 + 11 * MIN), /^Not seen yet: the controller is not connected\. Waiting for a check-in to start/, 'released');
  // the page re-words the line each second from data-reply: a hold that ends while it is open reads as the check-in line
  const a = { since: iso(T0 + MIN), runs: [], due: DUE }, r0 = answererOf(a), rh = answererOf({ ...a, hold: { who: 'the owner', until: iso(T0 + 60 * MIN), why: null } });
  assert.match(replyParts(rh, T0 + 59 * MIN, STALE).html, /^the owner holds this lane/);
  assert.deepEqual(replyParts(rh, T0 + 61 * MIN, STALE), replyParts(r0, T0 + 61 * MIN, STALE));
});

test('held-reply: heldReplies lists each waiting reply on a held lane; a reply in the thread clears it', () => {
  const { s, q } = setup();
  assert.deepEqual(heldReplies(loadState(s).items, T0 + 13 * MIN).map(x => [x.id, x.lane, x.who, x.min]), [[q, 'water', 'the controller chat', 12]]);
  assert.deepEqual(heldReplies(loadState(setup({ held: false }).s).items, T0 + 13 * MIN), []);
  rec(s, { kind: 'question', ev: 'reply', id: q, by: 'controller', data: { text: 'a is faster' } }, T0 + 14 * MIN);
  assert.deepEqual(heldReplies(loadState(s).items, T0 + 15 * MIN), [], 'the holder replied');
});

test('held-reply: the digest and norn status list the reply for the holder (id, lane, who, minutes waiting)', () => {
  const { s, q } = setup(), now = T0 + 13 * MIN;
  const d = renderDigest(digest(s, { name: 'demo', state: s }, { now, git: () => '', dlv: [], evalAfter: () => ({ met: null, gone: false }), ready: [] }));
  const row = new RegExp(`${q}.*water.*the controller chat.*12 min.*the holder replies: norn rec reply ${q} --text T`);
  assert.match(d, row, d);
  const st = buildStatus({ state: s, project: 'demo', budget: {}, projectsDir: path.join(s, 'none'), usageJson: {}, cacheFile: path.join(s, 'uc.json'), now: new Date(now) });
  assert.match(st.text, row, st.text);
  const free = setup({ held: false });
  assert.doesNotMatch(renderDigest(digest(free.s, { name: 'demo', state: free.s }, { now, git: () => '', dlv: [], evalAfter: () => ({ met: null, gone: false }), ready: [] })), /HELD/);
});
