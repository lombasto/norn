// OVERVIEW-TRUTH (owner report 2026-11-19): the Overview, Lanes and run counts said what their sources do not. Fixtures for each fix:
// (2) every 'why not merged' reason, rendered; (3) the one done-not-merged count; (6) run counts (bookkeeping apart, hand-off chains
// as one piece, unfinished with cost) and the withdraw why. (5), what a Lanes row says, is tests/lane-state.test.mjs's. Pure folds + temp state.
// A fixture run records how it ended as the supervisor does: an exited run an `end` event, a lost run a `lost` event, an hour after its start.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { whyNotMerged, stoppedLine } from '../engine/lib/dlvwhy.mjs';
import { mergeBacklog, closeLandedQuestions } from '../engine/lib/deliverables.mjs';
import { dlvWhyNot, renderDeliverable } from '../engine/dash/ui.mjs';
import { runCounts, countsLine, withdrawClass } from '../engine/lib/runcount.mjs';
import { record, loadState, recordsFile } from '../engine/lib/records.mjs';
import { stopRun } from '../engine/lib/stop.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const NOW = Date.parse('2026-11-19T18:00:00Z'), T = h => new Date(NOW + h * 3600e3).toISOString();
const run = (n, o = {}) => { const { lane = 'a', stage = null, state = 'exited', outcome = 'done', h = -5, ev = [], data = {}, end = {}, ...rest } = o;
  return { id: `RUN-${n}`, kind: 'run', state, data: { lane, stage, ...data }, ...(state === 'exited' ? { end: { outcome, ...end } } : {}),
    history: [{ ev: 'start', ts: T(h) }, ...(state === 'exited' ? [{ ev: 'end', ts: T(h + 1) }] : state === 'lost' ? [{ ev: 'lost', ts: T(h + 1) }] : []), ...ev], created: T(h), updated: T(h + 1), ...rest }; };
const lane = (name, o = {}) => ({ id: `L:${name}`, kind: 'lane', state: 'active', data: {}, history: [{ ev: 'create', ts: T(-30) }], created: T(-30), updated: T(-30), ...o });
const items = (...xs) => Object.fromEntries(xs.map(x => [x.id, x]));
const row = (o = {}) => ({ id: 'DLV-21', project: 'solve-shack', record_state: 'open', state: 'done', target: 'install', at_target: false, repo: 'C:/r', branch: 'norn/a',
  lane: 'a', delivers: 'the thing', done_utc: T(-10), days: 0.4, behind: 2, ahead: 3, native: false, pr: null, ...o });
// the merge queue's look skip of norn/a (look.mjs rowLookHold's entry in mq/why.json) at a tip
const LOOK = 'RM-2 look: no look verdict newer than its head', NO_AUTO = 'Auto merge is not allowed for this repository';
// PR #n of a row as deliverablesView gives it: GitHub's answer (at) and Norn's last merge ask
const pr = (number, o = {}) => ({ url: `https://github.com/o/r/pull/${number}`, number, state: 'open', at: T(-0.2), auto: false, ...o });
const lookMq = tip => ({ 'norn/a': { tip, kind: 'look', why: LOOK, by: 'mergeq', at: T(-1) } });

// ---------- (2) why a DONE deliverable is not merged ----------
test('why not merged: each reason from a fixture, in words with its link, rendered as the why-not line and on the drawer', () => {
  const notes = path.join(mkTmp('ot-notes-'), 'MERGE-NOTES.md');
  fs.writeFileSync(notes, '# merge\n\nran the suite\n\nSTOPPED: main moved; conflict in engine/lib/x.mjs needs a design call\n');
  const cases = [
    // what an open PR waits for and who moves it is the lane row's rule (dlvmerge.mjs prWaits; tests/lane-state.test.mjs 57 to 57g). It is yours to approve only where Norn
    // does not merge by itself (policy.pr.auto_merge off): the drawer read "awaiting approval" for every PR Norn waited on itself
    ['pr', row({ pr: pr(15) }), { merges: false }, 'PR #15 open, awaits your approval'],
    ['pr', row({ pr: pr(15) }), {}, 'PR #15 merges when its checks pass'],
    ['pr', row({ pr: pr(15, { at: null }) }), {}, 'PR #15: state not read from GitHub yet'],
    ['pr', row({ pr: pr(15, { wait: 'waits for required check tests (IN_PROGRESS)' }) }), {}, 'PR #15 merges when its checks pass (waits for required check tests (IN_PROGRESS))'],
    ['pr', row({ pr: pr(15, { checks: 'red' }) }), {}, 'PR #15: checks red, the controller queues its fix run'],
    ['pr', row({ pr: pr(15, { state: 'closed' }) }), {}, 'PR #15 closed without a merge: reopen, park or drop it'],
    ['pr', row({ asked: 'Q-4', pr: pr(15, { state: 'closed' }) }), {}, 'PR #15 closed without a merge: reopen, park or drop it (asked Q-4)'],
    // pr-ask S4 (DEC-a-706): auto-merge on - GitHub merges it when its checks pass; a refusal no ask of Norn's can pass - you merge it
    ['pr', row({ pr: pr(16, { auto: true }) }), {}, 'PR #16 merges when its checks pass'],
    ['pr', row({ pr: pr(17, { refused: NO_AUTO }) }), {}, `PR #17 open: auto-merge refused (${NO_AUTO}) - merge it on GitHub`],
    ['pr', row({ pr: pr(17, { refused: 'Pull request is in clean status' }) }), {}, 'PR #17 open: GitHub refused the merge (Pull request is in clean status), Norn asks again within the hour'],
    // look-pr S2: a look item's PR waits for the controller's look verdict (the merge queue's look skip at its tip), not for the owner -
    // also once Norn took its auto-merge arm back (held); a skip written for another tip does not count
    ['pr', row({ tip: 'abc1234', pr: pr(18) }), { mq: lookMq('abc1234') }, `PR #18 open: waits for the look verdict (${LOOK})`],
    ['pr', row({ tip: 'abc1234', pr: pr(18, { held: `RM-2 look: ${LOOK}` }) }), { mq: lookMq('abc1234') }, `PR #18 open: waits for the look verdict (${LOOK})`],
    // look-pr S4: held for the controller's verdict (merge.review = controller, no look skip): what it waits for, no warn
    ['pr', row({ pr: pr(18, { held: 'waits for the controller\'s verdict at abc1234' }) }), {}, 'PR #18 open: waits for the controller\'s verdict at abc1234'],
    ['pr', row({ tip: 'def5678', pr: pr(18) }), { mq: lookMq('abc1234') }, 'PR #18 merges when its checks pass'],
    ['pr', row({ pr: pr(18, { draft: true }) }), {}, 'PR #18 is a draft: Norn merges it once it is marked ready'],
    ['pr', row({ tip: 'abc1234', pr: pr(18, { draft: true }) }), { mq: lookMq('abc1234') }, `PR #18 open (draft): waits for the look verdict (${LOOK})`],
    ['queued', row(), { items: items(lane('a'), run(9, { stage: 'MERGE', state: 'queued', h: -1 })), queue: [{ id: 'RUN-9', position: 2 }] }, 'merge queued as RUN-9 (#2)'],
    // merge-slot: the fill's own words for why the queued merge has not started (mqwhy.mjs loadFillWhy)
    ['queued', row(), { items: items(lane('a'), run(9, { stage: 'MERGE', state: 'queued', h: -1 })), queue: [{ id: 'RUN-9', position: 1 }], fill: { 'RUN-9': { why: 'cap: 4 claude workers running, budget max_claude_workers=3 + merge_workers=1 (1 merging)' } } },
      'merge queued as RUN-9 (#1), waits: cap: 4 claude workers running, budget max_claude_workers=3 + merge_workers=1 (1 merging)'],
    ['stopped', row(), { items: items(lane('a'), run(235, { stage: 'MERGE', outcome: 'stopped', h: -2, data: { notes } })), readNotes: x => fs.readFileSync(x, 'utf8') },
      'merge stopped by RUN-235: main moved; conflict in engine/lib/x.mjs needs a design call'],
    ['build', row(), { items: items(lane('a'), run(7, { state: 'running', h: -1 })) }, 'waits for build RUN-7 on the same lane'],
    ['outside', row({ id: 'DLV-25', branch: 'feat/solve-shack-unattended-reconnect', lane: null }), {}, 'not a Norn lane: branch made outside Norn - land it by hand, or adopt it'],
    ['none', row(), { items: items(lane('a'), run(5, { h: -11 })) }, 'no merge queued'],
  ];
  for (const [kind, r, o, text] of cases) {
    const w = whyNotMerged(r, o);
    assert.equal(w.kind, kind); assert.equal(w.text, text, kind);
    const html = dlvWhyNot({ ...r, why_not: w });
    assert.ok(html.includes(`data-why="${kind}"`), kind);
    assert.ok(html.includes(text.replace(/&/g, '&amp;').replace(/'/g, '&#39;')), `${kind} renders its words`);
    if (w.run) assert.match(html, new RegExp(`data-feed="${w.run}"`), `${kind} links its run to the live feed`);
    assert.equal(/class="small dlvwhy"[^>]*><span class="chip warn/.test(html), w.warn, `${text}: a warn chip only for a stop, nothing queued, outside, a PR that is closed, red or yours to merge`);
    if (kind === 'pr') assert.equal(w.warn, /closed|checks red|- merge it on GitHub/.test(text), text);
    if (kind === 'pr') { assert.equal(w.url, r.pr.url, text); assert.ok(html.includes(`href="${r.pr.url}"`), `${text}: links its PR`); assert.equal(w.skip, /look verdict/.test(text) ? 'look' : undefined, text); }
  }
  assert.match(renderDeliverable({ ...row(), why_not: whyNotMerged(cases[0][1], cases[0][2]) }), /not merged[\s\S]*PR #15 open, awaits your approval[\s\S]*href="https:\/\/github.com\/o\/r\/pull\/15"/);
  // look-pr S4: the drawer's "pull request" line - a held PR says what it waits for, no warn chip; a refused one keeps its warn chip
  const prCell = pr => renderDeliverable(row({ pr: { url: 'https://github.com/o/r/pull/19', number: 19, state: 'open', auto: false, ...pr } })).split('pull request</span><div>')[1].split('</div>')[0];
  const held = prCell({ held: 'RM-2 look: no look verdict' });
  assert.ok(held.includes('PR #19 open: auto-merge held (RM-2 look: no look verdict)'), held); assert.ok(!held.includes('chip warn'), held);
  assert.ok(prCell({ refused: 'not allowed' }).includes('chip warn'));
  // an older stopped merge before the latest DONE is no reason; a merged / parked / superseded row has none
  assert.equal(whyNotMerged(row(), { items: items(lane('a'), run(3, { stage: 'MERGE', outcome: 'stopped', h: -20 })) }).kind, 'none');
  for (const r of [row({ state: 'merged' }), row({ record_state: 'parked' }), row({ superseded: { by: 'DLV-3' } })]) assert.equal(whyNotMerged(r, {}), null);
  assert.equal(stoppedLine('- STOPPED - red gate'), 'red gate');
});

// ---------- (3) one done-not-merged count, shared with the merge backlog ----------
test('done-not-merged is counted by mergeBacklog: the one N and oldest the Lanes line shows', () => {
  const rows = [row({ id: 'DLV-1', done_utc: T(-13) }), row({ id: 'DLV-2', done_utc: T(-2) }), row({ id: 'DLV-3', pr: { url: 'u', number: 4 } }), row({ id: 'DLV-4', state: 'merged' })];
  const b = mergeBacklog(rows, { now: NOW, max: 3 });
  assert.equal(b.text, 'done, not merged: 2 (oldest 13h)');
});

// ---------- (6) run counts and the withdraw why ----------
test('run counts: queue bookkeeping apart, runs that continue one another are one piece of work whatever ended them (a hand-off, a lost run), unfinished = stopped + lost + crash + no-result with cost', () => {
  const rs = [run(1, { outcome: 'handoff', end: { cost_usd: 2 } }), run(2, { data: { resume_of: 'RUN-1' }, outcome: 'handoff', end: { cost_usd: 1 } }), run(3, { data: { resume_of: 'RUN-2' }, end: { cost_usd: 1 } }),
    run(4, { lane: 'b', outcome: 'stopped', end: { cost_usd: 1.5 } }), run(5, { state: 'lost' }), run(6, { outcome: 'crash', end: { cost_usd: 0.25 } }), run(7, { outcome: 'no-result' }), run(8, { state: 'running', data: { resume_of: 'RUN-5' } }),
    run(9, { state: 'withdrawn', withdraw: {} }), run(10, { state: 'withdrawn', withdraw: { why: 'landed by hand: PR #12' } }), run(11, { state: 'withdrawn', withdraw: { why: 'owner bump to P0', next: 'RUN-12' } }),
    run(13, { state: 'withdrawn', withdraw: { why: 'priority P0 by the owner' } }), run(14, { state: 'filled', fill: { next: 'RUN-4' } }), run(15, { state: 'queued' })];
  const c = runCounts(rs, r => r.end?.cost_usd ?? 0);   // the caller's measure (usage-context S1b: the runs table's $)
  assert.equal(c.runs, 8, 'withdrawn and filled are not runs, one that still waits neither');
  assert.deepEqual(c.work, { pieces: 5, sessions: 8, chained: 2 });
  assert.equal(c.unfinished.n, 4); assert.equal(c.unfinished.usd, 1.75); assert.equal(c.unfinished.on, 3, 'RUN-8 goes on with lane a\'s stage; nothing followed RUN-4 on lane b');
  assert.deepEqual(Object.fromEntries(Object.entries(c.unfinished.by).map(([k, x]) => [k, x.n])), { stopped: 1, lost: 1, crash: 1, 'no-result': 1 });
  assert.deepEqual(c.bookkeeping, { withdrawn: 4, filled: 1, why: { 'no reason recorded': 1, 'landed another way': 1, 're-queued': 1, 'priority / hold': 1 } });
  assert.equal(countsLine(c), '8 runs as 5 pieces of work (2 continued in a later run) · unfinished 4 ($1.75: 1 stopped, 1 lost, 1 crash, 1 no-result; 3 went on in a later run) · queue bookkeeping, not runs: 4 withdrawn before start (1 no reason recorded, 1 landed another way, 1 re-queued, 1 priority / hold), 1 filled');
  assert.equal(withdrawClass({ history: [{ ev: 'withdraw', data: { why: 'mergeq lands DLV-3 mechanically' } }] }), 'landed another way');
});

test('every run withdraw records its why: a bare withdraw is refused; a stop with no intent is refused; a withdrawn stop with no --why records the intent in words', () => {
  const state = mkTmp('ot-wd-');
  const q = () => record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { lane: 'a', kind: 'fake', executor: 'fake', brief: 'b', worktree: 'w' } }, { views: false });
  const a = q(), b = q();
  assert.throws(() => record(state, { kind: 'run', ev: 'withdraw', id: a.id, by: 'owner', data: {} }, { views: false }), /why/);
  const locksDir = mkTmp('ot-locks-');
  assert.throws(() => stopRun({ state, locksDir, run: b.id, by: 'owner' }), /a stop says what is meant by it/);
  assert.equal(loadState(state).items[b.id].state, 'queued', 'the refused stop left the run queued');
  stopRun({ state, locksDir, run: b.id, by: 'owner', intent: { kind: 'withdrawn' } });
  const it = loadState(state).items[b.id];
  assert.equal(it.state, 'withdrawn'); assert.equal(it.withdraw.why, 'withdrawn for good'); assert.deepEqual(it.withdraw.intent, { kind: 'withdrawn' });
});

// ---------- (1) a landed deliverable withdraws only the questions it makes moot ----------
test('closeLandedQuestions: an owner-only question stays open when its lane’s deliverable lands', () => {
  const state = mkTmp('ot-owner-'), opts = { views: false }, lane = 'q', branch = 'feat/q';
  const { id } = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch, lane, tip: 'abc1234', delivers: branch } }, opts);
  const ask = owner_only => record(state, { kind: 'question', ev: 'create', by: 'launcher', data: { lane, title: `Follow up on ${id}?`, body: branch, options: [], owner_only } }, opts).id;
  const owner = ask(true), plain = ask(false);
  record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'pr', pr: 42, url: 'https://github.com/o/r/pull/42' } }, opts);
  const closed = closeLandedQuestions(state);
  assert.equal(loadState(state).items[owner].state, 'open');
  assert.deepEqual(closed.map(c => c.q), [plain]);
});

// Q-b-75 (home b, 2026-11-28): a question about the OPEN DLV-b-7 (branch norn/b/capacity-ux) named the newer DLV-b-108 (norn/b/capacity-ux-s1b)
// as what could supersede it; when DLV-b-108 landed the tick withdrew it. A question goes only when every deliverable it names landed.
test('closeLandedQuestions: a question naming an open and a landed deliverable stays; all landed: withdrawn once; a branch is a whole name', () => {
  const state = mkTmp('ot-q-'), at = h => () => new Date(NOW + h * 3600e3);
  const mk = branch => record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch, lane: 'q', tip: 'abc1234', delivers: branch } }, { views: false, now: at(-30) }).id;
  const land = (id, pr) => record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'pr', pr, url: `https://github.com/o/r/pull/${pr}` } }, { views: false, now: at(-1) });
  const ask = (title, body, extra = {}) => record(state, { kind: 'question', ev: 'create', by: 'checkin', data: { title, body, lane: 'q', options: [], ...extra } }, { views: false, now: at(-2) }).id;
  const old = mk('norn/b/capacity-ux'), newer = mk('norn/b/capacity-ux-s1b'), x = mk('norn/b/x'), y = mk('norn/b/y');
  land(newer, 284); land(x, 285); land(y, 286);
  const q75 = ask(`Old capacity-ux branch (${old}, 9 unmerged commits): supersede, keep parked, rebuild or land?`, `${newer} (norn/b/capacity-ux-s1b) could supersede it.`);
  const both = ask(`${x} and ${y}: land both?`, 'norn/b/x then norn/b/y');
  const longer = ask('norn/b/x-s1b has 2 commits: land it?', 'only norn/b/x-s1b, a later stage');
  const keyedOpen = ask(`${old} norn/b/capacity-ux: merge, batch or park?`, `newer: ${newer}`, { deliverable: old });
  const keyedLanded = ask(`${x} norn/b/x: merge, batch or park?`, '', { deliverable: x });
  const closed = closeLandedQuestions(state, { nowMs: NOW });
  assert.deepEqual(closed.map(c => [c.q, c.dlv]), [[both, x], [keyedLanded, x]], 'once each: the first landed row named, the keyed one by its id');
  assert.match(closed[0].why, new RegExp(`^landed as PR #285: ${x} norn/b/x is on main, nothing left to ask`));
  const it = loadState(state).items;
  assert.equal(it[q75].state, 'open', `Q-b-75: ${old} is still open`);
  assert.equal(it[longer].state, 'open', 'norn/b/x is no name of norn/b/x-s1b');
  assert.equal(it[keyedOpen].state, 'open', 'keyed by its open deliverable, whatever else it names');
  assert.equal(it[both].state, 'withdrawn'); assert.equal(it[keyedLanded].state, 'withdrawn');
});
// Q-b-78 (home b, 2026-11-30): the stop of a run on lane dlv-latch, posted as its question, quoted notes that cite DLV-b-109 of lane
// stalled-plan as an example; DLV-b-109 read landed and the tick withdrew the stop. Another lane's deliverable is a citation, not the subject.
test('closeLandedQuestions: a lane question goes only on landed deliverables of its own lane; another lane cited is no reason', () => {
  const state = mkTmp('ot-ql-'), at = h => () => new Date(NOW + h * 3600e3);
  const mk = (branch, lane) => record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch, ...(lane ? { lane } : {}), tip: 'abc1234', delivers: branch } }, { views: false, now: at(-30) }).id;
  const land = (id, pr) => record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'pr', pr, url: `https://github.com/o/r/pull/${pr}` } }, { views: false, now: at(-1) });
  const ask = (title, body, lane) => record(state, { kind: 'question', ev: 'create', by: 'checkin', data: { title, body, lane: lane || 'none', options: [] } }, { views: false, now: at(-2) }).id;
  const unlane = () => { const f = recordsFile(state); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('"lane":"none",').join('')); };   // a question of before lanes were required
  const xLanded = mk('norn/b/x', 'x'), xOpen = mk('norn/b/x-s2', 'x'), yLanded = mk('norn/b/y'), zLanded = mk('norn/b/z', 'z');
  land(xLanded, 301); land(yLanded, 302); land(zLanded, 303);
  const q78 = ask('Run stopped on lane x', `notes: a DONE run with no commit off main delivers nothing (e.g. ${yLanded})`, 'x');
  const own = ask(`${xLanded}: land it?`, '', 'x');
  const homed = ask(`${xLanded}: land it?`, '', 'b/x');
  const laneless = ask(`${zLanded}: land it?`, '');
  const mixed = ask(`${xOpen} and ${yLanded}: land both?`, '', 'x');
  unlane();
  const closed = closeLandedQuestions(state, { nowMs: NOW });
  assert.deepEqual(closed.map(c => [c.q, c.dlv]), [[own, xLanded], [homed, xLanded], [laneless, zLanded]]);
  const it = loadState(state).items;
  assert.equal(it[q78].state, 'open', `Q-b-78: ${yLanded} (lane y, read from its branch) is a citation on a lane x question`);
  assert.equal(it[mixed].state, 'open', `${xOpen} of lane x is still open; ${yLanded} of lane y does not count`);
});
