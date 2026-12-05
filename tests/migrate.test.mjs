// S2 migration importer (META-GENERAL-DESIGN 11): fixtures = copies of the live meta files taken at S2 start (2026-10-31 ~02:10Z).
// Counts below were hand-derived from the fixtures (grep / awk; NOTES S2 DECIDED lists old -> new counts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planMigration, runMigration, readSources, MigrationError, planRunBase, planRunModels } from '../engine/lib/migrate.mjs';
import { loadState, readEvents, recordsFile, record } from '../engine/lib/records.mjs';
import { renderQuestions } from '../engine/lib/views.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, 'fixtures', 'migration');
const META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const NOW = new Date('2026-10-31T02:10:00Z');
const tmp = () => mkTmp('meta-mig-');
const src = () => readSources(FIX);
const lines = f => fs.readFileSync(path.join(FIX, f), 'utf8').replace(/^\uFEFF/, '').split('\n');
let cached = null;
const migrated = () => {
  if (cached) return cached;
  const s = tmp();
  const res = runMigration(src(), { state: s, budgetOut: path.join(s, 'local', 'budget.json'), projectOut: path.join(s, 'project.json'), project: 'demo', now: () => NOW });
  cached = { s, res, st: loadState(s) };
  return cached;
};
const ofKind = (st, k) => Object.values(st.items).filter(i => i.kind === k);

test('unmapped line / key -> fail, nothing written', () => {
  const bad = [
    s => { s.decisions += 'stray prose line\n'; },
    s => { s.questions += '- 2026-10-30T23:00Z OWNER ANSWER (gen 09:99Z question): ACCEPTED (a).\n'; },
    s => { s.directives += 'not a bullet\n'; },
    s => { const b = JSON.parse(s.budget); b.brand_new_key = 1; s.budget = JSON.stringify(b); },
  ];
  for (const mutate of bad) {
    const x = src(); mutate(x);
    assert.throws(() => planMigration(x, { now: () => NOW }), MigrationError);
    const s = tmp();
    assert.throws(() => runMigration(x, { state: s, now: () => NOW }), MigrationError);
    assert.equal(fs.existsSync(recordsFile(s)), false);
  }
});

test('refuses a non-empty state dir', () => {
  const { s } = migrated();
  assert.throws(() => runMigration(src(), { state: s, now: () => NOW }), /not empty/);
});

test('every imported event is written by role migration', () => {
  const { s } = migrated();
  const evs = [...readEvents(recordsFile(s)), ...readEvents(recordsFile(s, 'run'))];
  assert.ok(evs.length > 0 && evs.every(e => e.by === 'migration'));
});

test('owner DECs keep rule iv after migration: a controller cannot supersede DEC-96 with a newer DEC', async () => {
  const { s } = migrated();
  const { record } = await import('../engine/lib/records.mjs');
  const c = tmp(); fs.cpSync(s, c, { recursive: true });
  const d = record(c, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'relief', question: 'q', choice: 'x', why: 'y' } }, { views: false });
  assert.throws(() => record(c, { kind: 'decision', ev: 'supersede', id: 'DEC-96', by: 'controller', data: { by: d.id, why: 'newer' } }, { views: false }), /owner decision/);
  assert.equal(record(c, { kind: 'decision', ev: 'supersede', id: 'DEC-1', by: 'controller', data: { by: d.id, why: 'newer' } }, { views: false }).ev, 'supersede');
});

test('CLI: norn migrate --dry-run prints the mapping table and writes nothing; real run writes records + map', () => {
  const s = mkTmp('meta-mig-', 'legacy-proj');
  const env = { ...process.env }; delete env.META_RUN_ID;
  const args = ['migrate', '--src', FIX, '--state', s, '--budget-out', path.join(s, 'local', 'budget.json'), '--project-out', path.join(s, 'project.json'), '--now', NOW.toISOString()];
  const dry = spawnSync(process.execPath, [META, ...args, '--dry-run'], { env, encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /^\| source \| record \| event \| final state \|$/m);
  assert.match(dry.stdout, /^\| OWNER-QUESTIONS\.md:13 \| Q-5 \| supersede by DIR-9 \| superseded \|$/m);
  assert.match(dry.stdout, /^\| BUDGET\.json max_claude_workers \| budget\.max_claude_workers \|/m);
  assert.match(dry.stdout, /6 Q \(0 open\) · 194 DEC · 13 DIR \(9 active\) · 19 L · 19 RUN · 82 BUDGET keys/);
  assert.deepEqual(fs.readdirSync(s), []);
  const real = spawnSync(process.execPath, [META, ...args], { env, encoding: 'utf8' });
  assert.equal(real.status, 0, real.stderr);
  assert.ok(fs.existsSync(path.join(s, 'records.jsonl')) && fs.existsSync(path.join(s, 'migration-map.md')));
  assert.ok(ofKind(loadState(s), 'run').every(r => r.data.project === path.basename(s)), 'the CLI project defaults to the state dir name (state/<project>)');
  const bad = spawnSync(process.execPath, [META, ...args], { env, encoding: 'utf8' });
  assert.equal(bad.status, 2); assert.match(bad.stderr, /not empty/);
});

test('question head "lane (REF)" (live 10-31 04:01Z form) -> an open Q on that lane, title led by the ref (S9)', () => {
  const x = src();
  x.questions += '- 2026-10-31T04:01Z relief (RELIEF-AUDIT s.6 Q1): the FINAL coast D gate is 1.147. Keep it?\n';
  const s = tmp();
  runMigration(x, { state: s, now: () => NOW });
  const qs = Object.values(loadState(s).items).filter(i => i.kind === 'question' && i.state === 'open');
  assert.equal(qs.length, 1);
  assert.equal(qs[0].data.lane, 'relief'); assert.equal(qs[0].data.legacy_by, 'checkin');
  assert.match(qs[0].data.title, /^RELIEF-AUDIT s\.6 Q1: the FINAL coast D gate is 1\.147/);
});

// run-closure S1: base on the ended runs of the last 30 days, from a recorded start commit only (end.dod.base); never inferred
test('planRunBase: a recorded Done-check base is used; no recorded start commit = no base (never the previous run head); older runs stay', () => {
  const now = Date.parse('2026-11-30T12:00:00Z'), H = 'b'.repeat(40), D = 'd'.repeat(40);
  const r = (id, end, o = {}) => ({ id, kind: 'run', state: 'exited', data: { lane: 'x', ...(o.data || {}) }, end, history: [{ ev: 'start', ts: '2026-11-20T00:00:00Z' }, { ev: 'end', ts: o.ts ?? '2026-11-28T00:00:00Z', data: end }] });
  const items = {
    'RUN-1': r('RUN-1', { outcome: 'done', head: H, dod: { base: D } }),
    // RUN-a-2126's case: stopped, no Done check, the previous run on its branch ended on an already-merged head - still no base
    'RUN-2': r('RUN-2', { outcome: 'stopped', head: 'e'.repeat(40) }),
    'RUN-3': r('RUN-3', { outcome: 'done', head: H, dod: { base: D } }, { ts: '2026-10-01T00:00:00Z' }),   // older than 30 days
    'RUN-4': r('RUN-4', { outcome: 'done', head: H, dod: { base: D } }, { data: { base: 'f'.repeat(40) } }),   // already has one
    'RUN-5': r('RUN-5', { outcome: 'killed', dod: { base: D } }),   // no end.head
  };
  assert.deepEqual(planRunBase(items, { now }), [{ id: 'RUN-1', base: D }]);
});

// run-closure S3: the `base` run event stores planRunBase's answer (fold -> data.base); norn migrate --run-base --dry-run writes nothing
test('CLI: norn migrate --run-base: --dry-run lists and writes nothing; the real run records a base event that folds into data.base', () => {
  const s = tmp(), H = 'b'.repeat(40), D = 'd'.repeat(40);
  const rec = (ev, data, id) => record(s, { kind: 'run', ev, id, by: 'launcher', data }, { views: false });
  const done = rec('start', { kind: 'worker', executor: 'claude', lane: 'x' }).id;
  rec('end', { exit: 0, outcome: 'done', head: H, dod: { base: D } }, done);
  const bare = rec('start', { kind: 'worker', executor: 'claude', lane: 'y' }).id;
  rec('end', { exit: 0, outcome: 'stopped', head: H }, bare);
  const env = { ...process.env }; delete env.META_RUN_ID; delete env.META_STATE;
  const cli = (...a) => spawnSync(process.execPath, [META, 'migrate', '--run-base', '--state', s, ...a], { env, encoding: 'utf8', windowsHide: true });
  const before = fs.readFileSync(recordsFile(s, 'run'), 'utf8');
  const dry = cli('--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(dry.stdout.split('\n').includes(`${done} base ${D.slice(0, 12)} (dry run)`), dry.stdout);
  assert.match(dry.stdout, /run-base: 1 run would get a start commit/);
  assert.equal(fs.readFileSync(recordsFile(s, 'run'), 'utf8'), before, 'a dry run writes nothing');
  const real = cli();
  assert.equal(real.status, 0, real.stderr); assert.match(real.stdout, /run-base: 1 run got a start commit/);
  const st = loadState(s);
  assert.equal(st.items[done].data.base, D); assert.equal(st.items[bare].data.base, undefined, 'no recorded start commit: no base');
  assert.ok(st.items[done].history.some(h => h.ev === 'base' && h.by === 'migration'));
  assert.match(cli().stdout, /run-base: 0 runs got/, 'a second run finds nothing left');
});

// usage-context S7a: norn migrate --run-models appends `models` (+ the largest-$ main model) once to each ended run from its final JSON;
// a run with no final gets none. The fold puts both on end; a second pass finds nothing left
test('the migration adds models to an ended run once, never twice', () => {
  const s = tmp(), d = tmp(), fin = path.join(d, 'run.json');
  fs.writeFileSync(fin, JSON.stringify({ total_cost_usd: 1.26, usage: { input_tokens: 13 }, modelUsage: {
    'claude-haiku-5-5': { inputTokens: 5, costUSD: 0.01, canonicalModel: 'claude-haiku-5-5' }, 'claude-opus-5-5': { inputTokens: 8, costUSD: 1.25, canonicalModel: 'claude-opus-5-5' } } }));
  const rec = (ev, data, id) => record(s, { kind: 'run', ev, id, by: 'launcher', data }, { views: false });
  const ended = rec('start', { kind: 'worker', executor: 'claude', lane: 'x', final: fin }).id;
  rec('end', { exit: 0, outcome: 'done', model: 'claude-haiku-5-5' }, ended);
  const none = rec('start', { kind: 'worker', executor: 'claude', lane: 'y', final: path.join(d, 'gone.json') }).id;
  rec('end', { exit: 0, outcome: 'stopped' }, none);
  const live = rec('start', { kind: 'worker', executor: 'claude', lane: 'z', final: fin }).id;   // still running: no end to split
  const plan = planRunModels(loadState(s).items);
  assert.deepEqual(plan.map(x => [x.id, x.model, x.usd, x.total]), [[ended, 'claude-opus-5-5', 1.26, 1.26]]);
  const env = { ...process.env }; delete env.META_RUN_ID; delete env.META_STATE;
  const cli = (...a) => spawnSync(process.execPath, [META, 'migrate', '--run-models', '--state', s, ...a], { env, encoding: 'utf8', windowsHide: true });
  const before = fs.readFileSync(recordsFile(s, 'run'), 'utf8');
  const dry = cli('--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.ok(dry.stdout.split(/\r?\n/).includes(`${ended} model claude-opus-5-5, 2 models, $1.26 (dry run)`), dry.stdout);
  assert.match(dry.stdout, /run-models: 1 run would get models; 0 of 1 off its total_cost_usd by > 0\.5 %/);
  assert.equal(fs.readFileSync(recordsFile(s, 'run'), 'utf8'), before, 'a dry run writes nothing');
  const real = cli();
  assert.equal(real.status, 0, real.stderr); assert.match(real.stdout, /run-models: 1 run got models/);
  const st = loadState(s);
  assert.equal(st.items[ended].end.model, 'claude-opus-5-5', 'the main model is the largest $, not the first key');
  assert.deepEqual(Object.keys(st.items[ended].end.models), ['claude-haiku-5-5', 'claude-opus-5-5']);
  assert.equal(st.items[ended].end.models['claude-opus-5-5'].usd, 1.25);
  assert.equal(st.items[none].end.models, undefined, 'no final: no models');
  assert.equal(st.items[live].end, undefined);
  assert.equal(st.items[ended].history.filter(h => h.ev === 'models' && h.by === 'migration').length, 1);
  assert.match(cli().stdout, /run-models: 0 runs got models/, 'a second pass adds nothing');
  assert.equal(loadState(s).items[ended].history.filter(h => h.ev === 'models').length, 1);
});
