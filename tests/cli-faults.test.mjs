// cli-faults S1 (MAIL-a-619, MAIL-b-428): norn requeue re-points every waiter of the old id (each run condition kind) and keeps every
// --after given (norn run --queue too); norn collide allow takes a home-prefixed case id (COL-b-n).
// cli-faults S2 (RM-a-130, RM-a-135): a chat collide act takes COL-b-n too; an fyi notice takes a home-prefixed record id (Q-a-12).
// cli-faults S3 (RM-a-130, RM-a-135): a brief heading, a plan review, a record's weight, a legacy roadmap row and K22's cite each take one too.
// reads: engine/lib/after.mjs, engine/lib/collide.mjs, engine/lib/intents.mjs, engine/lib/chatact.mjs, engine/lib/notify.mjs, engine/lib/critique.mjs,
// engine/lib/recordweight.mjs, engine/lib/adopt.mjs, engine/lib/slop/rules/K22.json
// cli-faults S4 (RM-a-130, RM-a-135): NID in the browser-safe lib/nid.mjs; the Docs cue, a chat line, prose, the Records note index
// and the instructions lint, stated dates and paragraph cites take DIR-a-12 / DEC-b-5 too. reads: engine/lib/nid.mjs, engine/dash/docs.mjs,
// engine/dash/home.mjs, engine/dash/prose.mjs, engine/dash/server.mjs, engine/lib/instructions.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { queueRun, queueSpecPath } from '../engine/lib/runs.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { NID } from '../engine/lib/nid.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { casesOf, actionsOf, briefFacts } from '../engine/lib/intents.mjs';
import { cliPlan } from '../engine/lib/chatact.mjs';
import { notify } from '../engine/lib/notify.mjs';
import { critiquePrompt } from '../engine/lib/critique.mjs';
import { recordWeights } from '../engine/lib/recordweight.mjs';
import { catalogueOf } from '../engine/lib/adopt.mjs';
import { loadRules, patterns } from '../engine/lib/slop/check.mjs';
import { decorate } from '../engine/dash/docs.mjs';
import { renderThread } from '../engine/dash/home.mjs';
import { renderProse } from '../engine/dash/prose.mjs';
import { lint, statedDates, paragraphs } from '../engine/lib/instructions.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
function sandbox(home) {
  const t = mkTmp('cli-faults-'), d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  if (home) fs.writeFileSync(path.join(d.state, 'home.json'), JSON.stringify({ id: home }));
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = () => { const f = path.join(t, 'brief.md'); fs.writeFileSync(f, 'mode: done\n'); return f; };
  d.item = id => loadState(d.state).items[id];
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 4 }, tick: null, brief: d.brief(), ...o });
  d.ran = (data) => { const id = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', worktree: d.wt(99), ...data } }, { views: false }).id;
    record(d.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false }); return id; };
  d.cli = args => { const r = spawnSync(process.execPath, [META, ...args, '--state', d.state], { encoding: 'utf8', windowsHide: true,
    env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
  return d;
}

test('norn requeue re-points every queued waiter of the old id, for each run condition kind (merged, ended, done, reviewed)', () => {
  const d = sandbox(), s1 = d.ran({ lane: 'base', stage: 'S1' });
  const old = queueRun(d.opts({ lane: 'up', stage: 'U1', after: parseAfter(`run:${s1}:merged`) })).run;
  const waiters = ['merged', 'ended', 'done', 'reviewed'].map((k, i) => [k, queueRun(d.opts({ lane: `w${i}`, stage: 'W', worktree: d.wt(10 + i), after: parseAfter(`run:${old}:${k},run:${s1}:done`) })).run]);
  const both = queueRun(d.opts({ lane: 'w9', stage: 'W', worktree: d.wt(19), after: parseAfter(`run:${old}:merged,run:${old}:reviewed`) })).run;
  const r = d.cli(['requeue', old, '--priority', 'P1', '--why', 'DEC-1', '--as', 'controller']);
  assert.equal(r.code, 0, r.out + r.err);
  const next = r.out.match(/REQUEUED RUN-\d+ -> (RUN-\d+)/)?.[1];
  assert.ok(next, r.out);
  for (const [k, w] of waiters) {
    const want = parseAfter(`run:${next}:${k},run:${s1}:done`);
    assert.deepEqual(d.item(w).data.after, want, `${k}: the waiter names the new id`);
    assert.deepEqual(JSON.parse(fs.readFileSync(queueSpecPath(d.state, w), 'utf8')).after, want, `${k}: its queue spec too`);
  }
  assert.deepEqual(d.item(both).data.after, parseAfter(`run:${next}:merged,run:${next}:reviewed`), 'every condition naming the old id');
});

test('norn requeue and norn run --queue keep every --after given', () => {
  const d = sandbox(), a = d.ran({ lane: 'a', stage: 'A' }), b = d.ran({ lane: 'b', stage: 'B' }), c = d.ran({ lane: 'c', stage: 'C' });
  const q = d.cli(['run', '--executor', 'fake', '--lane', 'q', '--stage', 'Q1', '--brief', d.brief(), '--worktree', d.wt(2), '--locks', d.locks, '--queue',
    '--after', `run:${a}:merged`, '--after', `run:${b}:ended`]);
  assert.equal(q.code, 0, q.out + q.err);
  const qid = q.out.match(/RUN-\d+/)?.[0];
  assert.deepEqual(d.item(qid).data.after, parseAfter(`run:${a}:merged,run:${b}:ended`), 'norn run --queue');
  const r = d.cli(['requeue', qid, '--after', `run:${b}:done`, '--after', `run:${c}:merged,run:${a}:ended`, '--why', 'DEC-1', '--as', 'controller']);
  assert.equal(r.code, 0, r.out + r.err);
  const next = r.out.match(/-> (RUN-\d+)/)?.[1];
  assert.deepEqual(d.item(next).data.after, parseAfter(`run:${b}:done,run:${c}:merged,run:${a}:ended`), 'norn requeue');
});

test('norn collide allow takes a home-prefixed case id (COL-b-n)', () => {
  const d = sandbox('b');
  const id = record(d.state, { kind: 'collision', ev: 'open', by: 'launcher', data: { key: 'territory:x>y', kind: 'territory', grade: null, verdict: 'hold', door: 'fill',
    a: { lane: 'x' }, b: { lane: 'y' }, files: [], files_n: 0, why: 'test' } }, { views: false }).id;
  assert.match(id, /^COL-b-\d+$/);
  const r = d.cli(['collide', 'allow', id, '--as', 'owner', '--why', 'they touch other files']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(actionsOf(casesOf(d.state)[id]).map(a => a.action), ['allow']);
  assert.equal(d.cli(['collide', 'show', id]).code, 0);
});

const openCol = d => record(d.state, { kind: 'collision', ev: 'open', by: 'launcher', data: { key: 'territory:x>y', kind: 'territory', grade: 'covers', verdict: 'warn', door: 'run',
  a: { lane: 'x' }, b: { lane: 'y' }, files: [], files_n: 0, why: 'test' } }, { views: false }).id;

test('a chat collide act takes a home-prefixed case id (COL-b-n), as the CLI does', () => {
  const d = sandbox('b'), id = openCol(d);
  assert.match(id, /^COL-b-\d+$/);
  const p = cliPlan(['collide', 'narrow', id, '--why', 'w'], { state: d.state });
  assert.deepEqual([p.tier, p.argv.at(-1)], [1, 'controller'], 'the case is found: its cell (covers / narrow = the check-in) decides');
  assert.throws(() => cliPlan(['collide', 'narrow', 'COL-b-999', '--why', 'w'], { state: d.state }), /COL-b-999 not found/);
});

test('an fyi notice takes a home-prefixed record id (Q-a-12, RUN-b-1660) and still refuses none', async () => {
  const d = sandbox(), o = { cls: 'fyi', machine: {}, state: d.state };
  for (const id of ['Q-a-12', 'RUN-b-1660', 'DIR-a-119', 'DEC-7']) assert.equal((await notify({ ...o, title: 'ruling', body: `see ${id}` })).batched, true, id);
  await assert.rejects(notify({ ...o, title: 'ruling', body: 'no id here (RUN-, Q-a-)' }), /names its record id/);
});

test('a brief heading names its home-prefixed roadmap items (RM-a-130)', () => {
  const t = mkTmp('cli-faults-'), f = path.join(t, 'brief.md');
  fs.writeFileSync(f, '# cli-faults S3 (RM-a-130, RM-7): the patterns\n\nScope: a.mjs\n');
  assert.deepEqual(briefFacts(f).items, ['RM-a-130', 'RM-7']);
});

test('a plan review names the home-prefixed directives its brief cites (DIR-a-12)', () => {
  const t = mkTmp('cli-faults-'), brief = path.join(t, 'brief.md');
  fs.writeFileSync(brief, 'Per DIR-a-12 and DIR-3.\n');
  assert.match(critiquePrompt({ plan: path.join(t, 'plan.md'), brief, findings: path.join(t, 'f.json') }), /DIR-a-12, DIR-3/);
});

test('a record that cites a home-prefixed directive (DIR-a-5) weighs it', () => {
  const items = { 'DIR-a-5': { id: 'DIR-a-5', kind: 'directive', state: 'active', created: '2026-12-01T00:00:00Z' },
    'Q-b-2': { id: 'Q-b-2', kind: 'question', data: { body: 'under DIR-a-5' } } };
  assert.equal(recordWeights(items)['DIR-a-5'].cited.records, 1);
});

test('a legacy roadmap row links and drops by a home-prefixed id (DEC-b-3, RUN-a-9)', () => {
  const text = '## 1 Theme\n\n| Item | Status |\n|---|---|\n| Thing | dropped, see DEC-b-3 and RUN-a-9 |\n';
  const it = catalogueOf(text, { ids: ['DEC-b-3', 'RUN-a-9'] }).themes[0].items[0];
  assert.deepEqual(it.links, ['dec:DEC-b-3', 'run:RUN-a-9']);
  assert.equal(it.dropped?.ref, 'DEC-b-3');
});

test('K22 passes a line citing an open home-prefixed item (RM-a-130); its cite id is NID in JSON', () => {
  const k22 = loadRules().find(r => r.id === 'K22');
  assert.equal(k22.cite.id, String.raw`\b(?:${['RM', 'DEC', 'DIR', 'Q'].map(NID).join('|')})\b`, 'the JSON rule cannot import NID: it holds the same text');
  const at = (id, st) => patterns(k22, `// for now the retry is off (${id})\nexport const a = 1;\n`, 'a.mjs', { resolve: x => (x === id ? st : null) });
  assert.deepEqual(at('RM-a-130', 'open'), []);
  assert.match(at('RM-a-130', 'dropped')[0].msg, /RM-a-130 is dropped$/);
});

test('the Docs view links a home-prefixed record id (DIR-a-12)', () => {
  assert.match(decorate('<p>per DIR-a-12 and RM-b-3</p>'), /data-rid="DIR-a-12"[\s\S]*data-rid="RM-b-3"/);
});

test('a chat line links a home-prefixed record id (DEC-b-5)', () => {
  assert.match(renderThread([{ key: 'y1', ts: '2026-12-01T00:00:00Z', cat: 'chat', kind: 'you', text: 'see DEC-b-5' }], { project: 'p' }), /data-rid="DEC-b-5"/);
});

test('prose marks a home-prefixed record id (RUN-b-1703) as an id', () => {
  assert.match(renderProse('ran as RUN-b-1703', {}), /RUN-b-1703<\/a>|data-rid="RUN-b-1703"/);
});

test('the Records page counts a run note citing a home-prefixed directive (DIR-b-n)', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    fs.writeFileSync(path.join(S, 'home.json'), JSON.stringify({ id: 'b' }));
    const dir = record(S, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'keep it small', via: 'chat' } }, { views: false }).id;
    assert.match(dir, /^DIR-b-\d+$/);
    const notes = path.join(f.root, 'S4-NOTES.md');
    fs.writeFileSync(notes, `Per ${dir}.\n`);
    record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'gen', notes } }, { views: false });
    const w = (await f.get(`/api/record?project=kestrel&id=${dir}`)).data.record?.weight;   // the drawer's GET: a Records row carries only the counts
    assert.equal(w?.cited.notes, 1, JSON.stringify(w));
  } finally { await f.done(); }
});

test('the instructions lint, stated dates and paragraph cites take a home-prefixed directive (DIR-b-n)', () => {
  const d = sandbox('b'), id = record(d.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'old rule', via: 'chat' } }, { views: false }).id;
  record(d.state, { kind: 'directive', ev: 'revoke', id, by: 'owner', data: { why: 'gone' } }, { views: false });
  assert.match(id, /^DIR-b-\d+$/);
  const file = path.join(d.t, 'CLAUDE.md'), text = `# Rules\n\nFollow ${id} here.\n`;
  fs.writeFileSync(file, text);
  const hints = lint([{ id: 'c', path: file, exists: true, generated: false, chars: text.length }], { project: { state: d.state, root: d.t }, commands: new Set(), home: d.t });
  assert.deepEqual(hints.filter(h => h.kind === 'stale-citation').map(h => h.text), [`cites ${id}, which is revoked`]);
  const items = loadState(d.state).items;
  assert.deepEqual(statedDates(`per ${id}`, '2026-12-04T00:00:00Z', items).map(x => x.from), [id]);
  assert.deepEqual(paragraphs(text, { dates: [] }, { items }).flatMap(p => p.cites.map(c => c.id)), [id]);
});
