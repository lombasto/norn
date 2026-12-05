// work-order (RM-a-113): the replay of the 12-02 evening queue (tests/fixtures/work-order/queue-2026-12-02.json: 19 queued and 2 running
// runs, their real Scope lines, only the genuine prerequisites - the ten waits the controller wired are left out, so a later graph must
// derive them). W1: `norn collide plan` judges one intent per run, so it names the 3 pairs the one-intent-per-lane judge missed
// (usage-context S2 / standing-context S1, runs-look S1 / usage-context S2, chat-reads S0 / inbox-thread S4); a family's place is its
// first queue time, so re-queueing every run once changes no pair and no place. The records are written as the launcher writes them.
// W2: the week's 15 ring pairs (rings-2026-11-28.json) replay to 0 rings under one landing order.
// reads: engine/lib/intents.mjs, engine/lib/collide.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { collisions, ringsOf } from '../engine/lib/collide.mjs';

const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'work-order', 'queue-2026-12-02.json'), 'utf8'));
const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const fwd = p => p.split(path.sep).join('/');
const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const words = s => String(s ?? '').split(/[\s,]+/).filter(Boolean);
/** one tracked file per Scope word inside the repo (a folder or a glob gets one file in it; a path outside the repo none) */
const fileOf = w => (/^[A-Za-z]:\//.test(w) ? null : w.endsWith('/**') ? `${w.slice(0, -3)}/a.mjs` : w.endsWith('/') ? `${w}a.md`
  : w.includes('*') ? w.replace(/\*/g, '') : /\.[A-Za-z0-9]{1,8}$/.test(w) ? w : `${w}/a.mjs`);

function replay() {
  const t = mkTmp('meta-worder-'), home = path.join(t, 'home'), state = path.join(t, 'state', 'norn');
  fs.mkdirSync(home, { recursive: true });
  git(home, 'init', '-q', '-b', 'main');
  for (const f of new Set(FX.runs.flatMap(r => words(r.scope)).map(fileOf).filter(Boolean))) put(path.join(home, f), `// ${f}\n`);
  git(home, 'add', '-A'); git(home, 'commit', '-qm', 'base');
  fs.mkdirSync(state, { recursive: true });
  const pf = path.join(t, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'norn', title: 'norn', root: fwd(home), ledger: '${root}/L.md', briefs_dir: '${root}', policy: { slop: { enabled: false } } }));
  const evs = [], brief = r => { const p = path.join(t, 'briefs', `${r.id}.md`); put(p, `# ${r.lane} ${r.stage}\nScope: ${r.scope}\nTests: t\nDone: d\n`); return fwd(p); };
  const data = r => ({ kind: 'worker', executor: 'fake', project: 'norn', lane: r.lane, stage: r.stage, ...(r.priority ? { priority: r.priority } : {}), ...(r.replaces ? { replaces: r.replaces } : {}),
    ...(r.after ? { after: parseAfter(r.after.join(',')) } : {}), ...(r.scope ? { brief: brief(r) } : {}) });
  const ev = (ts, id, e, to, d) => evs.push({ v: 1, ts, id, kind: 'run', ev: e, ...(to ? { to } : {}), by: 'launcher', run: null, data: d });
  for (const r of FX.runs) {
    if (r.state === 'running') { ev(r.started, r.id, 'start', 'running', data(r)); continue; }
    ev(r.queued, r.id, 'queue', 'queued', data(r));
    if (r.state === 'withdrawn') ev(r.withdrawn, r.id, 'withdraw', 'withdrawn', { why: 'fixture', next: r.next });
    if (r.state === 'filled') ev(r.queued, r.id, 'fill', 'filled', { next: null });
  }
  const write = () => fs.writeFileSync(path.join(state, 'runs.jsonl'), evs.map((e, i) => JSON.stringify({ seq: i + 1, ...e })).join('\n') + '\n');
  evs.sort((a, b) => a.ts.localeCompare(b.ts));
  write();
  const plan = (...args) => {
    const r = spawnSync(process.execPath, [NORN, 'collide', 'plan', '--project', pf, '--state', state, ...args], { encoding: 'utf8', windowsHide: true,
      env: { ...ENV, META_ROOT: t, HOME: t, USERPROFILE: t, PATH: process.env.PATH, META_NO_TICK: '1' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  /** norn requeue as the records see it: a new run replaces each queued one (its after: kept), the old one is withdrawn naming it, and the
   *  dependants' after: conditions are rewired onto the new id */
  const requeueAll = (at, n0) => {
    const q = FX.runs.filter(r => r.state === 'queued'), next = new Map(q.map((r, i) => [r.id, `RUN-a-${n0 + i}`]));
    const swap = c => (c.kind === 'run' && next.has(c.id) ? { ...c, id: next.get(c.id) } : c);
    for (const r of q) {
      const was = evs.find(e => e.id === r.id && e.ev === 'queue').data;
      ev(at, next.get(r.id), 'queue', 'queued', { ...was, replaces: r.id, ...(was.after ? { after: was.after.map(swap) } : {}) });
      ev(at, r.id, 'withdraw', 'withdrawn', { why: 'replay: re-queue', next: next.get(r.id) });
    }
    write();
    return next;
  };
  return { plan, requeueAll };
}
const side = (x, lane, stage) => x.lane === lane && x.stage === stage;
/** the pair of two runs, either side first -> the hit */
const pairOf = (j, a, b) => j.hits.find(h => (h.run === a && h.other_run === b) || (h.run === b && h.other_run === a));

test('one intent per run: the 19 queued runs and the 2 running ones are each judged; a family is placed by its first queue time', () => {
  const j = JSON.parse(replay().plan('--json'));
  assert.deepEqual(j.intents.map(x => x.run).sort(), FX.runs.filter(r => ['queued', 'running'].includes(r.state)).map(r => r.id).sort());
  const ux = j.intents.find(x => x.run === 'RUN-a-2700');
  assert.equal(ux.since, Date.parse('2026-12-02T17:57:20Z'), 'usage-context S2 queued first as RUN-a-2616');
  assert.deepEqual(ux.family, ['RUN-a-2616', 'RUN-a-2690', 'RUN-a-2700']);
  const at = id => j.intents.find(x => x.run === id).place;
  assert.ok(at('RUN-a-2684') < at('RUN-a-2652') && at('RUN-a-2652') < at('RUN-a-2705'), 'P0 by family age: S1 (21:18:31 as RUN-a-2644), S7 (21:18:46 as RUN-a-2649), lane-words (00:37)');
  assert.ok(at('RUN-a-2701') < at('RUN-a-2689'), 'P1: runs-look (20:48) before usage-priced (23:00)');
  assert.ok(at('RUN-a-2700') < at('RUN-a-2683'), 'P2: usage-context S2 (17:57) before standing-context S4 (00:10)');
});

test('norn collide plan names the 3 pairs the one-intent-per-lane judge missed, each from the later run', () => {
  const r = replay(), j = JSON.parse(r.plan('--json')), o = r.plan();
  const missed = [['RUN-a-2700', 'RUN-a-2694', /standing\.mjs/], ['RUN-a-2701', 'RUN-a-2700', /standing\.mjs|guard\.mjs/], ['RUN-a-2693', 'RUN-a-2685', /mcp\.mjs/]];
  for (const [a, b, file] of missed) {
    const h = pairOf(j, a, b);
    assert.ok(h, `${a} / ${b} named`);
    assert.equal(h.kind, 'territory');
    assert.match(h.files.join(' '), file);
  }
  assert.equal(pairOf(j, 'RUN-a-2700', 'RUN-a-2694').run, 'RUN-a-2700', 'the queued run is behind the running one');
  assert.equal(pairOf(j, 'RUN-a-2693', 'RUN-a-2685').run, 'RUN-a-2693', 'chat-reads (P2) is behind inbox-thread S4 (P0)');
  assert.match(o, /^usage-context S2: collide: territory \(scopes\), warn - lane standing-context S1\./m);
  assert.match(o, /^chat-reads S0: collide: territory \(scopes\), warn - lane inbox-thread S4\./m);
  assert.match(o, /^(runs-look S1: collide: .* - lane usage-context S2|usage-context S2: collide: .* - lane runs-look S1)\./m);
  assert.match(o, /^collide plan norn: 13 open lanes \(2 running, 19 queued\)/m);
});

test('a re-queued run keeps its place and its holds: every queued run re-queued once changes no pair, no side and no order', () => {
  const r = replay(), before = JSON.parse(r.plan('--json'));
  const next = r.requeueAll('2026-12-03T00:45:00Z', 2800), after = JSON.parse(r.plan('--json')), back = new Map([...next].map(([a, b]) => [b, a]));
  const was = id => back.get(id) ?? id;
  const pairs = j => j.hits.map(h => `${h.kind}/${h.grade} ${h.verdict} ${was(h.run)} > ${was(h.other_run)}`).sort();
  assert.deepEqual(pairs(after), pairs(before));
  const order = j => j.intents.filter(x => x.state === 'queued').sort((a, b) => a.place - b.place).map(x => was(x.run));
  assert.deepEqual(order(after), order(before));
  assert.ok(after.intents.every(x => x.state !== 'queued' || x.since === before.intents.find(y => y.run === was(x.run)).since), 'each family keeps its first queue time');
  assert.ok(side(after.intents.find(x => x.run === next.get('RUN-a-2700')), 'usage-context', 'S2'));
});

// work-order W2: the 15 ring pairs of 28 Nov - 5 Dec (tests/fixtures/work-order/rings-2026-11-28.json, from collide.jsonl by the plan's
// scripts/rings.mjs): two queued runs each held land-first on the other lane's DONE deliverable at once. Each pair is judged again at the
// moment of its holds (the run inside its 45 min clock: the clock is not what ends the ring), with the deliverables' real done times and
// tips and, where the pair's merge conflicted, that conflict as the tick's merge-tree answer.
const RINGS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'work-order', 'rings-2026-11-28.json'), 'utf8'));
function ringPair(p, { before = false } = {}) {
  const [x, y] = p.holds, now = Date.parse(p.at), files = [...new Set([...x.files, ...y.files])], tipOf = lane => (x.holder.lane === lane ? x.holder : y.holder).tip;
  const done = h => ({ lane: h.lane, run: null, stage: null, state: 'unlanded', since: Date.parse(h.done_utc), family: [], role: 'work', items: [], scope: null, exclusive: [], touched: files, dlv: h.dlv, tip: h.tip, stacked_on: [], names: {} });
  const run = h => ({ lane: h.lane, run: h.run, stage: h.stage, state: 'queued', since: now - 6e4, family: [h.run], role: !before && /^(merge\d*|resolve)$/i.test(h.stage) ? 'landing' : 'work', items: [], scope: null, exclusive: [],
    touched: files, dlv: null, tip: tipOf(h.lane), stacked_on: [], names: {} });
  const conflicts = x.merge === 'conflict' || y.merge === 'conflict' ? { [[x.holder.tip, y.holder.tip].sort().join(' ')]: { conflict: true, files } } : {};
  const all = [done(x.holder), done(y.holder), run(x), run(y)];
  // before W2 the land-first wait did not read the waiter's own DONE work: judged without it, as the door judged them then
  const waits = h => collisions(run(h), before ? all.filter(i => !(i.state === 'unlanded' && i.lane === h.lane)) : all, { now, conflicts }).filter(c => c.verdict === 'hold').map(c => c.other);
  return { x, y, wx: waits(x), wy: waits(y) };
}

test('W2: the week\'s 15 ring pairs replay to 0 rings - as recorded every run waited for the other lane; now at most one of each pair waits', () => {
  assert.equal(RINGS.pairs.length, 15);
  for (const p of RINGS.pairs) {
    const was = ringPair(p, { before: true });
    assert.deepEqual([was.wx, was.wy], [[was.x.holder.lane], [was.y.holder.lane]], `${p.holds[0].col} + ${p.holds[1].col}: the fixture re-makes the ring`);
  }
  const now = RINGS.pairs.map(p => ringPair(p)), rings = now.filter(r => r.wx.length && r.wy.length);
  assert.deepEqual(rings.map(r => `${r.x.col}+${r.y.col}`), [], 'no pair holds both ways');
  for (const r of now) for (const [h, w] of [[r.x, r.wx], [r.y, r.wy]]) if (w.length) {
    const other = h === r.x ? r.y : r.x;
    assert.ok(Date.parse(h.holder.done_utc) < Date.parse(other.holder.done_utc), `${h.run} waits only for work done before its own lane's`);
  }
  const edges = now.flatMap(r => [...r.wx.map(l => ({ run: r.x.run, lane: r.x.lane, holder: l })), ...r.wy.map(l => ({ run: r.y.run, lane: r.y.lane, holder: l }))]);
  assert.deepEqual(ringsOf(edges, []), { release: [], ruling: [] }, 'all the week\'s holds at once: no cycle among them either');
  // the two resolve runs of COL-b-353 / 354: their tips conflicted, so the younger DONE (usage-context, done 5 Dec) waits for doc-findings-view (4 Dec)
  const last = now.find(r => r.x.col === 'COL-b-353');
  assert.deepEqual([last.wx, last.wy], [[], ['doc-findings-view']]);
});
