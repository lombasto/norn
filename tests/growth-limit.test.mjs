// The weekly growth limit (engine/lib/slop/growth.mjs): the count (code only, net, the last 7 calendar days of main), the tick's step that
// takes it, and what it holds: a run that would add new code waits while main is over policy.slop.growth_per_week; a repair, a removal, a
// landing and work that has begun start. Temp repos and state dirs only; no run is ever started (every queued row is read by the dry walk).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { emptyRepo, fastImport } from './helpers/git-fast.mjs';
import { weekGrowth } from '../engine/lib/slop/loc.mjs';
import { tickGrowth } from '../engine/lib/slop/daily.mjs';
import { readGrowth, writeGrowth, growthLimit, growthWords, growsCode, growthRefusal } from '../engine/lib/slop/growth.mjs';
import { queueRun, readiness, startRun } from '../engine/lib/runs.mjs';
import { RunRefused } from '../engine/lib/runerrors.mjs';
import { trackHold, holdItem, wholeHold } from '../engine/lib/holds.mjs';

const lines = (n, w = 'l') => Array.from({ length: n }, (_, i) => `${w}${i}`).join('\n') + '\n';
const NOW = new Date(2026, 11, 25, 15, 0).getTime(), DAY = 864e5, sec = daysAgo => Math.floor((NOW - daysAgo * DAY) / 1000);
/** main with four landings: 300 lines of code eight days ago; then +120 code and +500 of tests and docs, -20, +40 today */
function repo() {
  const r = emptyRepo(path.join(mkTmp('meta-growth-'), 'repo'), { autocrlf: false });
  const shas = fastImport(r, [
    { ref: 'main', msg: 'old', at: sec(8), files: { 'lib/a.mjs': lines(300), 'lib/b.mjs': lines(30) } },
    { ref: 'main', msg: 'feat: big', at: sec(5), files: { 'lib/c.mjs': lines(120), 'tests/c.test.mjs': lines(400), 'docs/c.md': lines(100) } },
    { ref: 'main', msg: 'refactor: cut', at: sec(2), files: { 'lib/b.mjs': lines(10) } },
    { ref: 'main', msg: 'feat: more', at: sec(0.1), files: { 'lib/d.mjs': lines(40) } }]);
  return { r, shas };
}

test('weekGrowth: the net lines of code of the last 7 calendar days of main; tests and docs do not count, removed code makes room', () => {
  const { r, shas } = repo(), g = weekGrowth(r, { now: NOW });
  assert.deepEqual({ tip: g.tip, day: g.day, since: g.since, net: g.net }, { tip: shas[3], day: '2026-12-25', since: '2026-12-19', net: 140 });
  assert.deepEqual(g.landings.map(l => [l.day, l.subject, l.net]), [['2026-12-25', 'feat: more', 40], ['2026-12-23', 'refactor: cut', -20], ['2026-12-20', 'feat: big', 120]]);
  assert.equal(weekGrowth(r, { now: NOW + 3 * DAY }).net, 20, 'three days on, the big landing has left the week');
  assert.equal(growthWords({ net: 3412 }, 3000), '+3,412 lines of code on main in 7 d, limit 3,000');
  assert.equal(growthWords({ net: -80 }, 0), '-80 lines of code on main in 7 d', 'no limit: the number alone');
});

test('tickGrowth: counted when the tip of main or the day has changed, else left alone; off with SloppaChoppa, and nothing without a git repository', () => {
  const { r } = repo(), state = mkTmp('meta-growth-st-'), p = { name: 'k', root: r, policy: { slop: { growth_per_week: 100 } } };
  assert.equal(tickGrowth(p, state, { now: NOW }), 'growth: +140 lines of code on main in 7 d, limit 100 (3 landings)');
  assert.equal(readGrowth(state).net, 140);
  assert.equal(tickGrowth(p, state, { now: NOW + 60e3 }), null, 'the same tip on the same day: no second count');
  assert.match(tickGrowth(p, state, { now: NOW + 3 * DAY }), /^growth: \+20 lines/, 'a new day');
  fastImport(r, [{ ref: 'main', from: 'main^0', msg: 'fix: one', at: sec(0), files: { 'lib/e.mjs': lines(5) } }]);
  assert.match(tickGrowth(p, state, { now: NOW + 3 * DAY }), /^growth: \+25 lines/, 'main moved');
  const other = mkTmp('meta-growth-off-');
  assert.equal(tickGrowth({ ...p, policy: { slop: { enabled: false, growth_per_week: 100 } } }, other, { now: NOW }), null);
  assert.equal(tickGrowth({ ...p, root: mkTmp('meta-growth-nogit-') }, other, { now: NOW }), null);
  assert.equal(readGrowth(other), null);
  assert.deepEqual([growthLimit({}), growthLimit({ slop: { growth_per_week: 3000 } }), growthLimit({ slop: { enabled: false, growth_per_week: 3000 } })], [0, 3000, 0]);
});

test('growsCode: an implementation run with no Fix: and no Chop: in its brief, and a Scope that can hold code', () => {
  const t = mkTmp('meta-growth-b-'), brief = (name, text) => { const f = path.join(t, `${name}.md`); fs.writeFileSync(f, text); return f; };
  const o = (text, x = {}) => ({ lane: 'x', stage: 'S1', agent: 'implementer', brief: brief(String(Math.random()).slice(2), text), ...x });
  const rows = [
    ['# x S1\nScope: engine/**, tests/x.test.mjs\n', {}, true], ['# x S1\nno Ready lines\n', {}, true], ['Fix: none\nScope: engine\n', {}, true],
    ['Scope: engine/**\nFix: the queue drops a run\n', {}, false], ['- Chop: the old meter and its page\nScope: engine/**\n', {}, false],
    ['Scope: tests/**, docs, README.md\n', {}, false], ['Scope: none (a review; no code)\n', {}, false],
    ['Scope: engine/**\n', { agent: 'planner' }, false], ['Scope: engine/**\n', { cls: 'docs' }, false]];
  for (const [text, x, want] of rows) assert.equal(growsCode(o(text, x)), want, `${JSON.stringify(text)} ${JSON.stringify(x)}`);
  assert.equal(growsCode({ lane: 'x', stage: 'S1', brief: path.join(t, 'gone.md') }), true, 'no brief to read: nothing is declared');
  const pol = { slop: { growth_per_week: 100 } }, build = o('Scope: engine/**\n');
  assert.equal(growthRefusal({ net: 140 }, build, pol), 'growth: +140 lines of code on main in 7 d, limit 100 (a repair or a removal starts: its brief says Fix: or Chop:)');
  for (const [g, p, why] of [[{ net: 100 }, pol, 'at the limit'], [null, pol, 'never counted'], [{ net: 140 }, {}, 'no limit set']]) assert.equal(growthRefusal(g, build, p), null, why);
});

/** a project whose main gained 140 lines this week, and its launch specs: the cap is 0, so nothing starts and a free row waits for its slot alone */
function project(limit = 100) {
  const t = mkTmp('meta-growth-q-'), state = path.join(t, 'state', 'k'), locks = path.join(t, 'state', 'locks'), pf = path.join(t, 'project.json');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  const set = n => fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'k', title: 'k', root: t.split(path.sep).join('/'), ledger: '${root}/L.md', briefs_dir: '${root}', policy: { slop: { growth_per_week: n }, collide: { enabled: false } } }));
  set(limit); writeGrowth(state, { tip: 'a'.repeat(40), day: '2026-12-25', since: '2026-12-19', net: 140, landings: [] });
  const budget_file = path.join(t, 'budget.json'); fs.writeFileSync(budget_file, JSON.stringify({ max_claude_workers: 0 }));
  const opts = (lane, text, x = {}) => {
    const wt = path.join(t, 'wt', lane), brief = path.join(t, `${lane}.md`);
    fs.mkdirSync(wt, { recursive: true }); fs.writeFileSync(brief, text);
    return { state, locksDir: locks, executor: 'fake', lane, stage: 'S1', worktree: wt, notes: path.join(t, `${lane}-NOTES.md`), brief, budget_file, policy: { auto_resume_max: 0 }, tick: null, ctx_from: pf, ...x };
  };
  return { state, set, opts, held: () => Object.fromEntries(readiness(state).map(r => [r.lane, r.reasons.some(x => x.kind === 'growth')])), rows: () => readiness(state) };
}

test('the queue: over the limit a build waits, a repair, a removal, a landing, a resume and a check-in do not; the limit is the one in force now', () => {
  const f = project(), B = 'Scope: engine/**\nTests: t\nDone: d\n', q = (lane, text, x) => queueRun(f.opts(lane, text, x));
  q('build', B); q('fix', `Fix: a run is dropped\n${B}`); q('chop', `Chop: the meter\n${B}`); q('land', B, { stage: 'resolve' }); q('begun', B, { resumeOf: 'RUN-1', resumes: 1 });
  assert.deepEqual(f.held(), { build: true, fix: false, chop: false, land: false, begun: false });
  const term = f.rows().find(r => r.lane === 'build').terms[0];
  assert.match(term, /^growth: \+140 lines of code on main in 7 d, limit 100 \(/);
  f.set(200); assert.equal(f.held().build, false, 'the owner raised the limit: the next walk lets it go');
  f.set(100); assert.equal(f.held().build, true);
  writeGrowth(f.state, { ...readGrowth(f.state), net: 60 }); assert.equal(f.held().build, false, 'code was removed');
});

test('a direct start over the limit is refused with the reason and the way out (exit 4); a repair passes the gate', () => {
  const f = project(), direct = text => { try { startRun({ ...f.opts('now', text), budget: { max_claude_workers: 0 } }); } catch (e) { return e; } return null; };
  const e = direct('Scope: engine/**\nTests: t\nDone: d\n');
  assert.ok(e instanceof RunRefused, String(e)); assert.equal(e.code, 4); assert.equal(e.reason.kind, 'growth'); assert.match(e.message, /its brief says Fix: or Chop:/);
  assert.equal(direct('Fix: a run is dropped\nScope: engine/**\nTests: t\nDone: d\n').reason.kind, 'cap', 'past the growth gate, to the worker cap of this fixture');
});

test('everything held by the limit is one hold episode, whatever the number does', () => {
  const state = mkTmp('meta-growth-hold-'), T = Date.parse('2026-12-25T00:00:00Z'), term = n => `growth: +${n} lines of code on main in 7 d, limit 3,000 (a repair or a removal starts: its brief says Fix: or Chop:)`;
  const row = (id, terms, x = {}) => ({ id, ready: false, terms, account: true, ...x });
  assert.equal(wholeHold([row('RUN-1', [term('3,412')]), row('RUN-2', [], { account: false })]), null, 'a run free to go, on any account: not everything is held');
  assert.equal(trackHold(state, [row('RUN-1', [term('3,412')])], { now: T }).since, '2026-12-25T00:00:00.000Z');
  assert.equal(trackHold(state, [row('RUN-1', [term('3,398')])], { now: T + 30 * 60e3 }).since, '2026-12-25T00:00:00.000Z', 'a landing moved the number: the same episode');
  const it = holdItem(trackHold(state, [row('RUN-1', [term('3,398')])], { now: T + 61 * 60e3 }), { now: T + 61 * 60e3 });
  assert.match(it.title, /^All 1 queued run held since .*: main gained 3,398 lines of code in the last 7 days, over the limit of 3,000: only repairs and removals start$/);
  assert.equal(it.setting, 'policy.slop.growth_per_week'); assert.match(it.fix, /raise the growth limit \(Settings\)/);
});
