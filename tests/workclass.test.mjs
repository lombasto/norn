// META-TEND P2 (REPORT 4.2 gap 1-2, 4.3): the work class on every run - stamped at launch with a `basis`; old runs inferred at read
// time and marked so; the cost per COMPLETED stage by class x executor x model x effort; the Fable count.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { workClass, classOfRun, CLASS_LABELS, isFable } from '../engine/lib/workclass.mjs';
import { classCost } from '../engine/lib/classcost.mjs';
import { refreshAccountUsage, sessionUsage } from '../engine/lib/cost.mjs';
import { POLICY_DEFAULTS } from '../engine/lib/policy.mjs';
import { queueRun } from '../engine/lib/runs.mjs';

after(cleanTmp);
const POL = { executors: { ...POLICY_DEFAULTS.executors, critical_implementation: { executor: 'kestrel-implementer', model: 'claude-opus-5-5', effort: 'medium' },
  planning: { executor: 'kestrel-planner', model: 'claude-opus-5-5', effort: 'high' }, chores: { executor: 'grok', model: '', effort: '' } }, critical_lanes: ['core'] };

test('workClass: given class, check-ins, merges, stage words, role agents, policy match - each with its basis', () => {
  const c = d => workClass(d, POL);
  assert.deepEqual(c({ cls: 'review', kind: 'worker', agent: 'kestrel-implementer' }), { class: 'review', basis: 'given' });
  assert.deepEqual(c({ kind: 'checkin', tickClass: 'minor' }), { class: 'checkin_minor', basis: 'role' });
  assert.deepEqual(c({ kind: 'checkin' }), { class: 'checkin_major', basis: 'role' });
  assert.deepEqual(c({ kind: 'worker', stage: 'MERGE', agent: 'kestrel-runner' }), { class: 'merge', basis: 'stage' });
  assert.deepEqual(c({ kind: 'worker', stage: 'DIAG', agent: 'kestrel-planner' }), { class: 'diagnosis', basis: 'stage' });
  assert.deepEqual(c({ kind: 'worker', stage: 'S3', agent: 'kestrel-planner' }), { class: 'planning', basis: 'agent' });
  assert.deepEqual(c({ kind: 'worker', stage: 'S3', lane: 'water', agent: 'kestrel-implementer' }), { class: 'implementation', basis: 'agent' });
  assert.deepEqual(c({ kind: 'worker', stage: 'S3', lane: 'core', agent: 'kestrel-implementer' }), { class: 'critical_implementation', basis: 'agent' });
  assert.deepEqual(c({ kind: 'worker', agent: 'kestrel-runner', stage: 'PUBLISH' }), { class: 'docs', basis: 'stage' });
  assert.deepEqual(c({ kind: 'cli', executor: 'grok' }), { class: 'chores', basis: 'policy' }, 'grok does chores + passfail: the first, chores');
  assert.deepEqual(c({ kind: 'codex', executor: 'codex-sol', model: 'gpt-6.1-sol', effort: 'medium' }), { class: 'review', basis: 'policy' });
  assert.deepEqual(c({ kind: 'worker', executor: 'claude', agent: 'someone' }), { class: 'implementation', basis: 'default' });
  for (const k of ['checkin_major', 'checkin_minor', 'merge', 'audit', 'chat', 'planning']) assert.ok(CLASS_LABELS[k], k);
});

// seven runs that built a stage stood as "Review 6 of 6 done": the table's review row named their agent CLI by then; its builds before that did not
test('workClass: a lane stage is no review because the review row names its agent CLI; its own name, its agent and a run without a stage still say so', () => {
  const sol = { kind: 'codex', executor: 'codex-sol', model: 'gpt-6.1-sol', effort: 'medium', lane: 'water' }, c = (d, pol = POL) => workClass({ ...sol, ...d }, pol);
  assert.deepEqual(c({ stage: 'S3' }), { class: 'implementation', basis: 'default' });
  assert.deepEqual(c({ stage: 'APPROACH-REVIEW' }), { class: 'review', basis: 'stage' });
  assert.deepEqual(c({ stage: 'S3', cls: 'review' }), { class: 'review', basis: 'given' });
  assert.deepEqual(c({}), { class: 'review', basis: 'policy' }, 'no stage: the table is all there is to go by');
  assert.deepEqual(c({ stage: 'S3', agent: 'artist' }, { executors: { ...POL.executors, images: { executor: 'artist' } } }), { class: 'images', basis: 'policy' }, 'an agent does one kind of work');
});

test('classOfRun: a stamped run keeps its class; an old one is inferred and marked; a helper with class but no basis = given', () => {
  assert.deepEqual(classOfRun({ class: 'docs', class_basis: 'stage' }, POL), { class: 'docs', basis: 'stage', inferred: false });
  assert.deepEqual(classOfRun({ class: 'chores', role: 'helper' }, POL), { class: 'chores', basis: 'given', inferred: false });
  assert.deepEqual(classOfRun({ kind: 'checkin', tick_class: 'minor' }, POL), { class: 'checkin_minor', basis: 'role', inferred: true });
  assert.ok(isFable({ model: 'claude-fable-5-2' }) && isFable({ executor: 'fable' }) && !isFable({ model: 'claude-opus-5-5' }));
});

// the rule above changed what a launch stamps; the builds that had run by then kept "review" on their records, and Spend went on with "Review 3 of 3 done · 100 % merged"
test('classOfRun: a lane stage that only its agent CLI made a review on the record is read by the rule of today: a build in Spend; every other stamp stays', async () => {
  const was = { kind: 'cli', executor: 'grok-astra', model: 'gpt-6.3-astra', effort: 'high', class: 'review', class_basis: 'policy' }, built = { ...was, stage: 'S3' };
  for (const pol of [POL, {}]) assert.deepEqual(classOfRun(built, pol), { class: 'implementation', basis: 'default', inferred: false });
  for (const d of [was, { ...built, agent: 'critic' }, { ...built, class_basis: 'given' }]) assert.deepEqual(classOfRun(d), { class: 'review', basis: d.class_basis, inferred: false });
  const st = mkTmp('meta-cc-cli-'), run = runIn(st);
  for (const stage of ['S3', 'S4']) run({ ...built, lane: 'water', stage }, 10, 'done', 1e6, 0);
  run({ ...imp, lane: 'water', stage: 'S5' }, 11, 'done', 1e6, 0); run({ ...was, lane: 'water', stage: 'APPROACH-REVIEW', class_basis: 'stage' }, 11, 'done', 1e6, 0);
  const items = Object.values(loadState(st).items), classes = classCost([{ project: 'x', items, dlvs: [], policy: POL }], { now: NOW, since: NOW - 7 * 86400000, sessions: onAccount(items) }), { renderTab } = await import('../engine/dash/ui.mjs');
  const said = renderTab('spend', { parts: [spendPart(classes)], sub: 'work' }, { project: 'x', now: NOW }).match(/id="spend-class-kind">[^]*?<\/ol>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.deepEqual([...said.matchAll(/(Implementation|Review)[^·]*?(\d+ of \d+ done)/g)].map(m => `${m[1]} ${m[2]}`).sort(), ['Implementation 3 of 3 done', 'Review 1 of 1 done'], said);
});

test('the launcher stamps class + class_basis on the run record (start and queue share the fields); a Fable run gets the cost-class notice', () => {
  const st = mkTmp('meta-wc-'), wt = mkTmp('meta-wc-wt-');
  const base = { state: st, locksDir: path.join(st, 'locks'), executor: 'fake', kind: 'fake', lane: 'water', brief: path.join(wt, 'b.md'), worktree: wt, lock: false, tick: null,
    budget: {}, policy: { auto_resume_handoff: false, trigger_on_exit: false }, env: { FAKE_MS: '10' } };
  fs.writeFileSync(base.brief, '# b');
  const a = queueRun({ ...base, stage: 'MERGE', agent: 'kestrel-runner', workPolicy: POL });
  const b = queueRun({ ...base, lane: 'w2', stage: 'S1', model: 'claude-fable-5-2', cls: 'critical_implementation' });
  const items = loadState(st).items;
  assert.equal(items[a.run].data.class, 'merge');
  assert.equal(items[a.run].data.class_basis, 'stage');
  assert.equal(items[b.run].data.class, 'critical_implementation');
  assert.equal(items[b.run].data.class_basis, 'given');
  assert.ok((items[b.run].data.warnings || []).some(w => /Fable/.test(w) && /cost class/.test(w)), 'the Fable notice is on the run');
  assert.ok(!(items[a.run].data.warnings || []).some(w => /Fable/.test(w)));
});

const NOW = Date.parse('2026-11-13T12:00:00Z');
const at = t => ({ now: () => new Date(t), run: null }), imp = { agent: 'kestrel-implementer', class: 'implementation', class_basis: 'agent' };
// records a run of state dir st: November `day`, `hour` o'clock Z; with an outcome it ends an hour later, with `cr` cache reads and `out` output tokens -> its id
const runIn = st => (d, day, outcome, cr, out, hour = 8, end = {}) => {
  const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', model: 'claude-opus-5-5', effort: 'medium', ...d } }, at(`2026-11-${day}T0${hour}:00:00Z`)).id;
  if (outcome) record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome, exit: 0, usage: { cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: out }, ...end } }, at(`2026-11-${day}T0${hour + 1}:00:00Z`));
  return id;
};
function fixture() {
  const st = mkTmp('meta-cc-'), run = runIn(st);
  const ids = {
    // stage water/S1: a hand-off then a resume that finishes it = ONE completed stage of 30M
    w1: run({ ...imp, lane: 'water', stage: 'S1' }, 10, 'handoff', 10e6, 1000), w2: run({ ...imp, lane: 'water', stage: 'S1', resume_of: 'x' }, 10, 'done', 20e6, 2000, 4),
    m1: run({ ...imp, lane: 'map', stage: 'S2' }, 11, 'done', 4e6, 500),
    s1: run({ ...imp, lane: 'sky', stage: 'S1' }, 11, 'stopped', 6e6, 100),
    // an old unstamped planner run: inferred, its own row
    p1: run({ agent: 'kestrel-planner', lane: 'plan', stage: 'SPEC' }, 12, 'done', 9e6, 900),
    f1: run({ ...imp, lane: 'fab', stage: 'S1', model: 'claude-fable-5-2' }, 12, 'done', 1e6, 100),
    // usage-context S7b: the alias that ran on Fable 5.2 is the id's row; `fable[1m]` that ran on Fable 5.1 its own
    f2: run({ ...imp, lane: 'fab', stage: 'S2', model: 'fable' }, 12, 'done', 1e6, 100, 8, { model: 'claude-fable-5-2' }),
    f3: run({ ...imp, lane: 'fab', stage: 'S3', model: 'fable[1m]', effort: 'high' }, 12, 'done', 1e6, 100, 8, { model: 'claude-fable-5-1' }),
    live: run({ ...imp, lane: 'open', stage: 'S1' }, 12, null, 0, 0),
    old: run({ ...imp, lane: 'water', stage: 'S0' }, '01', 'done', 99e6, 1),
  };
  const dlvs = [{ id: 'DLV-1', runs: [ids.w1, ids.w2], merged_at: 'merged' }], items = Object.values(loadState(st).items);
  return { ids, part: { project: 'x', items, dlvs, policy: POL }, sessions: onAccount(items) };
}
// usage-context S1b: an ended Claude run is priced from its session in the account cache only. Each run's end usage becomes its session's one
// call (a second after its start) in a cache of its own -> classCost's o.sessions
function onAccount(items) {
  const d = mkTmp('meta-cc-acct-'), pd = path.join(d, 'projects'), cacheFile = path.join(d, 'account-usage.json');
  fs.mkdirSync(path.join(pd, 'C--wt'), { recursive: true });
  for (const r of items.filter(r => r.kind === 'run' && r.end?.usage)) {
    r.data.session_id = r.id;
    fs.writeFileSync(path.join(pd, 'C--wt', r.id + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(Date.parse(r.created) + 1000).toISOString(), requestId: 'q' + r.id,
      message: { id: 'm' + r.id, model: r.end.model ?? r.data.model, role: 'assistant', content: [], usage: r.end.usage } }) + '\n');
  }
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  return sessionUsage(cacheFile);
}

test('classCost: per completed stage by class x executor x model x effort; resumes fold into their stage; inferred apart; Fable counted', () => {
  const { ids, part, sessions } = fixture();
  const c = classCost([part], { now: NOW, since: NOW - 7 * 86400000, sessions });
  const row = (cls, src = 'stamped', model = 'Opus 5.5') => c.rows.find(r => r.class === cls && r.src === src && r.model === model);
  const imp = row('implementation');
  assert.equal(imp.stages, 3, 'water/S1 (2 runs) + map/S2 + sky/S1; the live stage and the old one are out');
  assert.equal(imp.runs, 4);
  assert.equal(imp.done, 2); assert.equal(imp.stopped, 1); assert.equal(imp.merged, 1);
  assert.equal(imp.cache_read.median, 17e6, 'median of 30M and 4M per done stage');
  assert.equal(imp.cache_read.p90, 30e6);
  assert.equal(imp.output.median, 1750);
  assert.equal(imp.executor, 'kestrel-implementer'); assert.equal(imp.effort, 'medium');
  assert.ok(imp.cost_per_done > 0, 'weighted tokens of all its stages / done stages');
  const pl = row('planning', 'inferred');
  assert.ok(pl && pl.stages === 1 && pl.basis.includes('stage'), 'the old planner run: inferred, never in a stamped row');
  assert.ok(!row('planning'), 'no stamped planning row');
  assert.equal(c.open, 1);
  const k = c.byClass.find(r => r.class === 'implementation');
  assert.equal(k.stages, 6, 'the per-kind view sums every model (opus 3 + fable 3)');
  const fab = c.rows.filter(r => /Fable/.test(r.model)).map(r => [r.model, r.window, r.effort, r.stages]);
  assert.deepEqual(fab, [['Fable 5.2', 'std', 'medium', 2], ['Fable 5.1 1M', '1m', 'high', 1]], 'one row per version x window x effort: `fable` and claude-fable-5-2 are one');
  assert.deepEqual(c.byClassModel.filter(r => r.class === 'implementation').map(r => r.model).sort(), ['Fable 5.1 1M', 'Fable 5.2', 'Opus 5.5']);
  assert.deepEqual(c.fable.runs, [ids.f1, ids.f2, ids.f3]);
  assert.equal(c.inferred_runs, 1);
});

// a week's 74 merges of 10 lanes read "10 of 10 done · 0 % merged · 7.4 runs per finished task": every merge of a lane has the stage MERGE, and none of them stands in a deliverable
test('classCost: a merge is a task of its own, only a resumed one goes on; a kind of work that has nothing to merge has no merged share', async () => {
  const st = mkTmp('meta-cc-merge-'), run = runIn(st), merge = { lane: 'water', stage: 'MERGE', class: 'merge', class_basis: 'stage' };
  const built = [run({ ...imp, lane: 'water', stage: 'S1' }, 10, 'handoff', 1e6, 0, 1), run({ ...imp, lane: 'water', stage: 'S1' }, 10, 'done', 1e6, 0, 2)];
  for (const [day, cr] of [[10, 2e5], [11, 4e5]]) run(merge, day, 'done', cr, 0);
  const cut = run(merge, 12, 'crash', 1e5, 0, 4); run({ ...merge, resume_of: cut }, 12, 'done', 1e5, 0, 6);
  run({ kind: 'checkin', tick_class: 'minor' }, 12, 'done', 3e5, 0);
  const items = Object.values(loadState(st).items);
  const classes = classCost([{ project: 'x', items, dlvs: [{ id: 'DLV-1', runs: built, merged_at: 'merged' }], policy: POL }], { now: NOW, since: NOW - 7 * 86400000, sessions: onAccount(items) });
  const of = cls => { const r = classes.byClass.find(x => x.class === cls); return [r.stages, r.runs, r.done, r.cache_read.median, r.merged_rate]; };
  assert.deepEqual(of('merge'), [3, 4, 3, 2e5, null], 'three merges, one of them in two sessions');
  assert.deepEqual(of('implementation'), [1, 2, 1, 2e6, 1], 'the runs of a stage that builds stay one task');
  assert.deepEqual(of('checkin_minor'), [1, 1, 1, 3e5, null]);
  const { renderTab } = await import('../engine/dash/ui.mjs');
  const said = renderTab('spend', { parts: [spendPart(classes)], sub: 'work' }, { project: 'x', now: NOW }).match(/id="spend-class-kind">[^]*?<\/ol>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(said, /Merge 267k 3 of 3 done · 0 % stopped · 1\.3 runs per finished task/);
  assert.match(said, /Implementation 2\.0M 1 of 1 done · 0 % stopped · 100 % merged · 2\.0 runs per finished task/);
});

test('norn run --class: a known class is stamped (basis given), none = derived, an unknown one refused (exit 2)', async () => {
  const { main } = await import('../engine/bin/norn.mjs');
  const root = mkTmp('meta-wc-cli-'), st = path.join(root, 'state', 'x'), wt = mkTmp('meta-wc-cli-wt-'), brief = path.join(wt, 'b.md');
  fs.mkdirSync(st, { recursive: true }); fs.writeFileSync(brief, '# b');
  const dep = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'dep' } }).id;   // never ends: the runs below stay queued
  const env = { ...process.env, META_ROOT: root, META_NO_TICK: '1' }, e = [];
  const run = (...a) => main(['run', '--executor', 'fake', '--worktree', wt, '--brief', brief, '--state', st, '--after', `run:${dep}`, ...a], env, () => {}, s => e.push(s));
  assert.equal(run('--lane', 'a', '--class', 'review'), 0, e.join('\n'));
  assert.equal(run('--lane', 'b', '--stage', 'MERGE', '--agent', 'x-runner'), 0, e.join('\n'));
  assert.equal(run('--lane', 'c', '--class', 'bogus'), 2);
  const items = Object.values(loadState(st).items).filter(i => i.kind === 'run' && i.id !== dep);
  const of = lane => items.find(i => i.data.lane === lane).data;
  assert.deepEqual([of('a').class, of('a').class_basis], ['review', 'given']);
  assert.deepEqual([of('b').class, of('b').class_basis], ['merge', 'stage']);
  assert.ok(!items.some(i => i.data.lane === 'c'));
});

// a project's part of /api/usage that carries only a class table
const zero = { cache_read: 0, cache_create: 0, input: 0, output: 0, weighted: 0, usd: 0, pct: null, runs: 0, tokens: 0 };
const spendPart = classes => ({ project: 'x', window: 'rolling', days: 7, since: '2026-11-06T12:00:00Z', rows: [], totals: { claude: zero, codex: zero, provider: zero, unmeasured: 0 },
  checkins: { ticks: 0 }, calib: { usd_per_pct: 0.2 }, cost: { runs: 0, ms: 1, bytesRead: 0 }, secondary: null, headline: null, account: null, classes });
test('Spend page: the per-kind-of-work card (cost per finished task by class, by model, the full grid with bars) and the Fable count', async () => {
  const { renderTab } = await import('../engine/dash/ui.mjs');
  const { part, sessions } = fixture();
  const classes = classCost([part], { now: NOW, since: NOW - 7 * 86400000, sessions }), p = spendPart(classes);
  const html = renderTab('spend', { parts: [p], sub: 'work' }, { project: 'x', now: NOW });
  assert.match(html, /id="spend-class"[\s\S]*What each kind of work costs/);
  assert.match(html, /id="spend-class-kind"[\s\S]*Implementation[\s\S]*class="bar/);
  assert.match(html, /id="spend-class-model"[\s\S]*Fable 5\.1 1M/);
  assert.match(html, /id="spend-class-grid"[\s\S]*kestrel-implementer[\s\S]*medium/);
  assert.match(html, /id="spend-fable"[\s\S]*3 Fable runs/);
  // META-TEND P6: on the shared widgets (bars), and a finding's chip in place on the class row a model advice is about
  assert.match(html, /<ol class="wbars" id="spend-class-kind">/);
  const cls = classes.byClass[0].class;
  const withAdv = renderTab('spend', { sub: 'work', parts: [{ ...p, advice: { cards: [{ id: cls, key: 'k1', severity: 'medium', title: 'on a top model at xhigh' }] } }] }, { project: 'x', now: NOW });
  assert.match(withAdv, /id="spend-class-kind"[^]*?<\/li>/);
  assert.match(withAdv.match(/id="spend-class-kind"[^]*?<\/li>/)[0], /gchip" data-go="spend" data-gosub="advice"[^>]*><span class="chip warn">1 finding</);
  assert.match(html, /inferred/, 'the inferred rows are marked');
});

test('/api/usage carries the class table per project (classes)', async () => {
  const { fixture: dash } = await import('./helpers/dash-fixture.mjs');
  const f = await dash();
  try {
    const a = await f.get('/api/usage?project=kestrel');
    assert.equal(a.status, 200);
    const c = a.data.parts[0].classes;
    assert.ok(c && Array.isArray(c.rows) && Array.isArray(c.byClass) && c.fable && Number.isInteger(c.fable.count), JSON.stringify(c)?.slice(0, 200));
  } finally { await f.done(); }
});
