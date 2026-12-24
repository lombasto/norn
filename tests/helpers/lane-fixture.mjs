// lane-state (RM-a-87, PLAN section 4): one lane built across every store a lane row reads - the records through the real writers
// (run queue / start / end / withdraw / review / landed / drop / resume, lane create / park, question create / answer, deliverable
// create / done / pr / merged / revert / drop / supersede), a branches.json in the scan's shape, a NOTES.md with a set mtime, a brief
// with a checklist, the fill walk's row, a PAUSED file, roadmap stages, the Inbox needs, another home's copies - on an mkTmp state dir. Hand-built input per reader is what let five
// fixes each pass their own test while the row stayed wrong; here every reader (the new one and today's) reads the same lane.
// laneFixture(build) -> { state, ids, world, policy, roadItems }: build(b) calls the b.* writers below; world is the laneWorld shape of
// PLAN 2.1, with what no file holds (the fill walk, an Inbox need that is no open question, live evidence: CPU or output, a session's talk) as the test set it;
// lanestate.mjs laneWorld(state) reads the same files back (the records, the deliverables, GitHub's PR answers as the tick stores them
// in deliverables-pr.json, branches.json, the heartbeat files, PAUSED). policy = the project's policy the lane rules come from;
// roadItems = the derived roadmap items a STATUS.md caller hands in (status.mjs roadItems), null when not read.
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState } from '../../engine/lib/records.mjs';
import { loadDeliverables, prRows } from '../../engine/lib/deliverables.mjs';
import { lanePolicy } from '../../engine/lib/lifecycle.mjs';
import { laneNeedsOf, lanePathsFile } from '../../engine/lib/lanestate.mjs';
import { prFile } from '../../engine/lib/prcache.mjs';
import { loadMqWhy, noteMqWhy } from '../../engine/lib/mqwhy.mjs';
import { hbPath } from '../../engine/lib/heartbeat.mjs';
import { parsePause } from '../../engine/lib/pausemode.mjs';
import { mkTmp } from './tmp.mjs';

export const NOW = Date.parse('2026-12-03T18:00:00Z'), H = 3600e3;
export const iso = h => new Date(NOW + h * H).toISOString();
const WHO = { executor: 'claude', model: 'opus', effort: 'high' };

/** One GET /api/lanes row by hand, for a test of something the page draws on a row (a chip, the PR track, Up next) whose state is not
 *  its subject: laneRows' shape, with st (lanestate.mjs's answer: the group, the reason, who) and line as given. A test of the state
 *  itself builds its lane with laneFixture, never with this. */
export function pageRow(name, st = {}, o = {}) {
  const s = { lane: name, home: null, state: 'idle', reason: 'Idle', who: 'you', run: null, stage: null, group: 'waiting', since: null, as_of: null, facts: [], acts: [], valid_until: null, ...st };
  return { name, id: `L:${name}`, state: 'active', data: {}, run: s.run, run_state: null, runs: [], runs_total: 0, ask: null, st: s, line: `${s.reason} - ${s.who} moves it next`, said: [], ...o };
}

export function laneFixture(build, { home = 'b' } = {}) {
  const state = mkTmp('lane-fx-', 'norn'), ids = {}, homes = {};
  // another home's records: written by the real writers in that home's own state dir, joined at the end as its copies are (records.mjs copyItems)
  const rec2 = (h2, ev, h) => record(homes[h2] ??= mkTmp('lane-fx-away-', 'norn'), ev, { views: false, now: () => new Date(NOW + h * H) });
  const rec = (ev, h, run = undefined) => record(state, ev, { views: false, now: () => new Date(NOW + h * H), ...(run ? { run } : {}) });
  const run = (ev, id, data, h, by = 'launcher') => rec({ kind: 'run', ev, ...(id ? { id } : {}), by, data }, h);
  const dlvEv = (ev, id, data, h, by = 'launcher') => rec({ kind: 'deliverable', ev, id, by, data }, h);
  const w = { git: null, paths: null, queue: { at: iso(0), rows: {} }, pause: null, roadmap: {}, needs: {}, live: {}, notes: {}, briefs: {}, away: {} };
  // resume_of = the run whose hand-off (or round) this one continues: the pace's sessions and the run chain's links read it
  let policy = {}, prs = {};
  const runData = (lane, o) => ({ kind: 'worker', ...WHO, lane, ...(o.stage === null ? {} : { stage: o.stage ?? 'S1' }), worktree: o.worktree ?? `wt/${lane}`, ...(o.brief ? { brief: o.brief } : {}), ...(o.resume_of ? { resume_of: o.resume_of } : {}), ...(o.data || {}) });
  const b = {
    state, ids,
    lane: (name, { h = -48, run: by = null } = {}) => rec({ kind: 'lane', ev: 'create', id: `L:${name}`, by: by ? 'checkin' : 'controller', data: { name } }, h, by),
    /** a lane of another home (joined as L:<home>/<name>), a run queued there, one that ended there, the lane parked there, a stage done and merged there as PR #n */
    awayLane: (name, h2, h = -48) => { rec2(h2, { kind: 'lane', ev: 'create', id: `L:${name}`, by: 'controller', data: { name } }, h); },
    awayQueue: (name, h2, h = -0.5) => rec2(h2, { kind: 'run', ev: 'queue', by: 'launcher', data: runData(name, {}) }, h).id,
    awayRun: (name, h2, outcome, { stage, h = -1, base, head } = {}) => { const r = rec2(h2, { kind: 'run', ev: 'start', by: 'launcher', data: runData(name, { stage, data: base ? { base } : {} }) }, h).id;
      rec2(h2, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome, ...(head ? { head } : {}) } }, h + 0.5); return r; },
    /** its work latched from git there, as mergedGit does here */
    awayMergedGit: (name, h2, r, commit, h = -8) => { const d = rec2(h2, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${h2}/${name}`, lane: name, tip: commit, run: r, delivers: name } }, h - 0.4).id;
      rec2(h2, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'git', tip: commit, merge_commit: commit } }, h); },
    awayPark: (name, h2, why, h = -0.5) => rec2(h2, { kind: 'lane', ev: 'park', id: `L:${name}`, by: 'controller', data: { why } }, h),
    awayLanded: (name, h2, n, h = -30) => { const r = rec2(h2, { kind: 'run', ev: 'start', by: 'launcher', data: runData(name, {}) }, h).id; rec2(h2, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } }, h + 0.5);
      const d = rec2(h2, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${h2}/${name}`, lane: name, tip: 'abc1234', run: r, delivers: name } }, h + 0.6).id;
      rec2(h2, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: n, url: `https://github.com/o/r/pull/${n}`, merged_at: iso(h + 1) } }, h + 1); },
    park: (name, why, { h = -1, q, by = 'controller' } = {}) => rec({ kind: 'lane', ev: 'park', id: `L:${name}`, by, data: { why, ...(q ? { q } : {}) } }, h),
    claim: (name, why, min, h = -0.5) => rec({ kind: 'lane', ev: 'claim', id: `L:${name}`, by: 'controller', data: { until: iso(h + min / 60), why } }, h),
    /** a run queued (it has no start, no end) -> its id */
    queue: (lane, o = {}) => run('queue', null, runData(lane, o), o.h ?? -0.5).id,
    /** a run started, ended with outcome unless outcome is null (it stays running) -> its id. o.stated = the count its end record
     *  keeps ({ done, total, not_done, not_stated }, what `norn done` wrote into its result: lane-state S4a); o.files = the files it changed (own_diff) */
    run: (lane, outcome, o = {}) => {
      const id = run('start', null, runData(lane, o), o.h ?? -10).id;
      if (outcome) b.end(id, outcome, o.end ?? (o.h ?? -10) + 0.5, { ...(o.why ? { why: o.why } : {}), ...(o.branch ? { branch: o.branch } : {}), ...(o.head ? { head: o.head } : {}), ...(o.stated ? { stated: o.stated } : {}), ...(o.files == null ? {} : { own_diff: { files: o.files, added: o.files, removed: 0 } }) });
      return id;
    },
    /** a run's own later events: its end with any data (the sweep's crash end, a paused hand-off, the checklist count), a pause order, a
     *  lost, a kill, a queue entry's fill. S4b: an event that stops a run carries its intent as the real writers give it (stopintent.mjs stopIntent:
     *  a pause until resumed by hand, Norn's claim stop blocked on the lane, a withdraw for good); intent null = a record older than S4b */
    end: (id, outcome, h, data = {}) => run('end', id, { exit: 0, outcome, ...data }, h),
    pauseRun: (id, why, h, by = 'controller', until = { hand: true }) => run('pause', id, { mail: 'MAIL-1', intent: { kind: 'paused', ...until }, why }, h, by),
    lost: (id, why, h, cause = null, intent = cause ? null : { kind: 'blocked', lane: loadState(state).items[id].data.lane }) => run('lost', id, { ...(intent ? { intent } : {}), why, ...(cause ? { cause } : {}) }, h),
    kill: (id, intent, { why = null, h = -0.5, by = 'controller' } = {}) => run('kill', id, { ...(intent ? { intent } : {}), ...(why ? { why } : {}) }, h, by),
    fill: (id, next, h) => run('fill', id, { next }, h),
    checkin: (h = -9, more = {}) => { const id = run('start', null, { kind: 'checkin', executor: 'claude', ...more }, h).id; run('end', id, { exit: 0, outcome: 'done' }, h + 0.2); return id; },
    withdraw: (id, why, h = -0.2, intent = { kind: 'withdrawn' }) => run('withdraw', id, { ...(intent ? { intent } : {}), why }, h, 'checkin'),
    review: (id, refs, h = -0.1) => run('review', id, { refs, why: `ruled by ${refs.join(', ')}` }, h, 'checkin'),
    drop: (id, why, h = -30) => run('drop', id, { why, refs: [] }, h, 'controller'),
    resume: (id, next, h) => run('resume', id, { next }, h),
    /** the supervisor's other verdict on a hand-off: no next session, and why (relaunch.mjs autoResumeRefusal) */
    refuse: (id, why, h) => run('resume', id, { refused: why, count: 2, max: 2 }, h),
    /** a question on the lane; more = owner_only (no check-in rules it), ask (posted from a run's notes: laneout.mjs ownerAsks) */
    question: (lane, text, h = -2, more = {}) => rec({ kind: 'question', ev: 'create', by: 'checkin', data: { title: text, lane, options: [{ key: 'a', text: 'the first' }, { key: 'b', text: 'the second' }], ...more } }, h).id,
    /** the controller's own question to the owner */
    asks: (lane, text, h) => rec({ kind: 'question', ev: 'create', by: 'controller', data: { title: text, lane, options: [{ key: 'a', text: 'the first' }, { key: 'b', text: 'the second' }] } }, h).id,
    answer: (q, choice, h = -0.5) => rec({ kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice, text: `${choice}, please`, via: 'dashboard' } }, h),
    dlv: (lane, r, { h = -9, branch = `norn/b/${lane}` } = {}) => rec({ kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch, lane, tip: 'abc1234', run: r, delivers: lane } }, h).id,
    done: (d, r, h, tip = 'def5678') => dlvEv('done', d, { run: r, tip }, h),
    /** PR #n opened: by the tick, or by the run named (a merge run) */
    pr: (d, n, h = -8, by = null) => dlvEv('pr', d, { url: `https://github.com/o/r/pull/${n}`, number: n, ...(by ? { run: by } : {}) }, h),
    merged: (d, n, h = -6) => dlvEv('merged', d, { how: 'pr', pr: n, url: `https://github.com/o/r/pull/${n}`, merged_at: iso(h) }, h),
    /** merged by git with no PR (the tick's latch: how git, and the branch's own last commit as the merge commit), a deliverable ruled dropped, one superseded by another */
    mergedGit: (d, commit, h = -6) => dlvEv('merged', d, { how: 'git', tip: commit, merge_commit: commit }, h),
    /** a deliverable held back by hand (norn deliverables park --why), and let go again */
    parkDlv: (d, why, h = -3, by = 'controller') => dlvEv('park', d, { why }, h, by),
    unparkDlv: (d, h = -2) => dlvEv('unpark', d, {}, h, 'controller'),
    /** the controller's verdict at a done tip, a full sha (norn deliverables refuse --why / accept --tip): a refusal holds until a done at another tip is accepted */
    refuseDlv: (d, why, h = -3) => dlvEv('refuse', d, { why, tip: 'a'.repeat(40) }, h, 'controller'),
    acceptDlv: (d, tip, h = -1) => dlvEv('accept', d, { tip }, h, 'controller'),
    dropDlv: (d, why, h = -3) => dlvEv('drop', d, { why }, h, 'checkin'),
    supersede: (d, by, why, h = -3) => dlvEv('supersede', d, { by, why }, h, 'controller'),
    revert: (d, commit, h = -3) => dlvEv('revert', d, { how: 'git', commit }, h),
    /** the revert reverted on main (the tick's latch: git, that commit, no tip of the branch) */
    reland: (d, commit, h = -1) => dlvEv('merged', d, { how: 'git', merge_commit: commit }, h),
    /** the owner ruled a latched merge still open (the 'cannot tell' question's answer) */
    stillOpen: (d, h = -3) => dlvEv('still_open', d, { how: 'ruling', q: 'Q-1' }, h, 'checkin'),
    /** GitHub's answer for the deliverable's last PR, written as the tick's ask stores it (deliverables.mjs latchMerged: deliverables-pr.json
     *  by URL), answered at h; the world's rows are read back from it (prRows). A PR with no answer is not read. checks: prcache.mjs checksWord;
     *  merged: the hour GitHub merged it */
    prRow: (d, { state: said = 'open', auto = false, approved = false, draft = false, checks = null, merged = null }, h = -0.25) => {
      const url = loadDeliverables(state)[d].history.findLast(x => x.ev === 'pr').data.url;
      prs[url] = { at: iso(h), state: { merged: 'MERGED', closed: 'CLOSED' }[said] ?? 'OPEN', merged_at: merged == null ? null : iso(merged), merge_commit: null, review: approved ? 'APPROVED' : null, closed_at: null, draft, auto, head: null, merge_state: null, checks };
      fs.writeFileSync(prFile(b.state), JSON.stringify(prs)); },
    /** what the tick's look at h found in the way of run r's merge (lanepaths.mjs tickPaths writes lane-paths.json); again = it tries once more by itself */
    path: (lane, r, stateOf, why, { h = -0.1, again = false } = {}) => { w.paths = { at: iso(h), paths: { [lane]: { lane, run: r, state: stateOf, why, ...(again ? { again } : {}) } } }; fs.writeFileSync(lanePathsFile(state), JSON.stringify(w.paths)); },
    /** the tick looked at the lanes' ways to main at h and found nothing on them (lane-paths.json's own time) */
    looked: h => { w.paths = { at: iso(h), paths: {} }; fs.writeFileSync(lanePathsFile(state), JSON.stringify(w.paths)); },
    /** what the merge queue's look at h found in the way of a deliverable's branch (mqwhy.mjs: mq/why.json) */
    skip: (d, kind, why, h = -0.1) => { const { branch, tip } = loadDeliverables(state)[d].data; noteMqWhy(state, { [branch]: { tip, kind, why } }, { now: NOW + h * H }); },
    /** the project's policy (its lane rules: idle_lanes.hours, done_lanes.archive_days) */
    policy: p => { policy = p; },
    /** branches.json in the scan's shape (branches.mjs scanRuns: own, on_main none | yes | no | gone | unknown, how, took, reachable; a
     *  worktree row { path, dirty, files: the first names of its uncommitted files }) */
    git: (h, runs, { worktrees = [], branches = [] } = {}) => {
      w.git = { at: iso(h), runs, branches, worktrees };
      fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: w.git.at, runs, refs: branches, worktrees }));
    },
    notes: (lane, text, h) => { const f = path.join(state, 'notes', lane, 'NOTES.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text);
      fs.utimesSync(f, new Date(NOW + h * H), new Date(NOW + h * H)); w.notes[f] = { text, mtime: iso(h) }; return f; },
    brief: (name, items) => { const f = path.join(state, 'briefs', `${name}.md`), text = `# ${name}\n\n## Checklist\n${items.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n`;
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); w.briefs[f] = text; return f; },
    /** the fill walk's row for a queued run: ready, or the terms that hold it (waitwords.mjs grammar); position = its place in the fill order */
    walk: (r, ready, terms = [], position = null) => { w.queue.rows[r] = { ready, terms, ...(position == null ? {} : { position }) }; },
    /** a PAUSED file that holds every start (pausemode.mjs: mode queue; all = the tick too), read back as the tick reads it */
    pause: (by, why = null, mode = 'queue') => { const f = path.join(state, 'PAUSED'); fs.writeFileSync(f, JSON.stringify({ mode, by, why, at: iso(-1) })); w.pause = parsePause(fs.readFileSync(f, 'utf8'), f); },
    /** the roadmap's stages left for a lane ([] = none left), in roadmapLeft's shape; null for the whole map = not read */
    stages: (lane, left, item = null) => { if (w.roadmap) w.roadmap[lane] = left.map(stage => ({ item, stage })); },
    /** a roadmap whose items are derived through git and were not: the state dir holds a roadmap item (laneWorld cannot derive what is left), and no caller hands its items in */
    noRoadmap: () => { w.roadmap = null; rec({ kind: 'item', ev: 'create', by: 'controller', data: { title: 'a theme', kind: 'theme' } }, -48); },
    /** the Inbox rows of a lane: its open questions are read from the records (laneNeedsOf); this names others, a deliverable to approve */
    needs: (lane, ids2) => { w.needs[lane] = ids2; },
    /** a running run's heartbeat: its .hb file, touched hb_age_ms before NOW as the run's beat writes it, and the sweep's evidence (late) and
     *  a resume's talk, which no file holds */
    live: (r, o) => { w.live[r] = o; const f = hbPath(state, r); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '');
      if (o.hb_age_ms != null) fs.utimesSync(f, new Date(NOW - o.hb_age_ms), new Date(NOW - o.hb_age_ms)); },
  };
  build(b);
  const st = loadState(state), away = [];
  for (const [h2, s2] of Object.entries(homes)) {
    const there = Object.values(loadState(s2).items), copy = it => ({ ...it, home: h2, data: { ...it.data, lane: `${h2}/${it.data.lane}` } });
    for (const l of there) if (l.kind === 'lane') away.push({ ...l, id: `L:${h2}/${l.data.name}` });
    w.away[h2] = { runs: there.filter(i => i.kind === 'run').map(copy), dlvs: Object.values(loadDeliverables(s2)).map(copy) };
  }
  // the roadmap's lanes as items a STATUS.md caller derives (roadItems): one item per stage left, linked to its lane (roadmapLeft reads them back)
  const roadItems = w.roadmap && Object.entries(w.roadmap).flatMap(([l, left]) => left.map((x, i) => ({ id: x.item ?? `RM-${l}-${i}`, links: [`lane:${l}`], status: 'building', stages: [{ key: x.stage, state: 'planned' }] })));
  const dlvs = loadDeliverables(state);
  return { state, ids, homes, policy, roadItems, world: { now: NOW, home: { id: home, bare_home: null }, items: { ...st.items, ...Object.fromEntries(away.map(l => [l.id, l])) }, dlvs, dlv_rows: { rows: prRows(state, dlvs) }, mq: loadMqWhy(state), ...w, needs: { ...laneNeedsOf(Object.values(st.items), NOW, st), ...w.needs }, policy: lanePolicy(policy), probe: null, holds: {}, conflicts: {} } };
}
