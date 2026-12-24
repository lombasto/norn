// META-DASH-ASYNC R1 (DEC-338): census - no GET route of the dash server makes a sync fs syscall (each one blocks the event loop:
// on the Windows runner any of them sporadically takes 0.5-2.4 s). Every sync fs call made while a warmed GET is in flight is
// counted, with the first engine frame of its stack; the expected count is 0 per route. Sandbox only: the shared dash fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fixture, homeShipped, SID } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { emit } from '../engine/lib/chatact.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { ledgerConfig } from '../engine/lib/ledger.mjs';
import { fedOf } from '../engine/lib/claimsref.mjs';
import { registerHome } from '../engine/lib/claims.mjs';
import { sigsFile, findingSig } from '../engine/lib/fixer.mjs';
import { hostWrite } from '../engine/lib/slop/host.mjs';
import { fingerprint } from '../engine/lib/slop/check.mjs';

const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'closeSync',
  'writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'renameSync', 'fsyncSync', 'accessSync', 'rmSync'];
const CP_SYNC = ['spawnSync', 'execFileSync', 'execSync'];   // a sync child process blocks the loop for its whole run
// dash-speed S2: realpathSync and its .native form (a property of the function: patched as one, restored as one). It was not
// counted, and a Lanes GET made 35,818 of them (PLAN.md finding 1)
const REAL = ['realpathSync', 'realpathSync.native'];
/** count every sync fs / child_process call until undo() (only: those whose first argument passes it); each as "<fn> <first engine frame>" */
function census(only = null) {
  const seen = new Map(), orig = {}, rp = fs.realpathSync;
  const spy = (k, fn) => function (...a) {
    if (only && !only(String(a[0] ?? ''))) return fn.apply(this, a);
    const fr = new Error().stack.split('\n').slice(2).filter(l => /engine[\\/]/.test(l) && !/fsnap\.mjs/.test(l)).slice(0, 3)   // the call < its callers
      .map(l => l.trim().replace(/^at /, '').replace(/\(?(file:\/+)?[A-Z]:.*?[\\/](engine[\\/])/i, '$2').replace(/\)$/, '')).join(' < ') || '?';
    const key = k + ' ' + fr; seen.set(key, (seen.get(key) || 0) + 1);
    return fn.apply(this, a);
  };
  for (const [mod, k] of [...SYNC.map(k => [fs, k]), ...CP_SYNC.map(k => [cp, k])]) { orig[k] = mod[k]; mod[k] = spy(k, orig[k]); }
  fs.realpathSync = Object.assign(spy(REAL[0], rp), { native: spy(REAL[1], rp.native) });
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  return { seen, undo: () => { for (const k of SYNC) fs[k] = orig[k]; for (const k of CP_SYNC) cp[k] = orig[k]; fs.realpathSync = rp; syncBuiltinESMExports(); } };
}
/** the dashboard's chat process: the fake chat CLI (bin/fake-chat.mjs) on the session the chat names */
const fakeChat = (exe, args, opts) => { const i = args.findIndex(a => a === '--session-id' || a === '--resume'); return cp.spawn(process.execPath, [FAKE_CHAT, ...args.slice(i, i + 2)], { ...opts, windowsHide: true }); };

const ROUTES = ['/', '/ui.mjs', '/norn/assets.json', '/api/projects', '/api/inbox', '/api/mail?project=kestrel', '/api/prose?project=kestrel', '/api/lanes', '/api/agents',
  '/api/map?project=kestrel', '/api/branches?project=kestrel', '/api/deliverables?project=kestrel', '/api/records?project=kestrel', '/api/record?project=kestrel&id=DIR-1', '/api/roadmap?project=kestrel',
  '/api/usage', '/api/plan', '/api/docs?project=kestrel', '/api/instructions?project=kestrel', '/api/guard?project=kestrel&part=header',
  '/api/tests?project=kestrel', '/api/docs?project=kestrel&part=rules', '/api/ledger?project=kestrel', '/api/settings?project=kestrel',
  '/api/home?project=kestrel', '/api/adopt?project=kestrel', '/api/adopt/repos', '/api/timing',
  '/api/dwarves?project=kestrel', '/api/dwarves?project=kestrel&dwarf=harvald-marblekeg', '/api/run?project=kestrel&run=RUN-1'];

test('no warmed GET route makes a sync fs call', async () => {
  const f = await fixture();
  const out = [];
  try {
    // H6c: one guarantor proposal run with its job file, so the Rules part reads it as it serves
    const brief = path.join(f.pa.state, 'fixer', 'G-D-x-20261206T000000000.brief.md'); fs.mkdirSync(path.dirname(brief), { recursive: true });
    fs.writeFileSync(brief, '# brief\n'); fs.writeFileSync(brief.replace(/\.brief\.md$/, '.job.json'), JSON.stringify({ kind: 'guarantor', row: { id: 'D-x' } }));
    record(f.pa.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'audit', executor: 'fake', lane: 'fixall', stage: 'guarantor', brief } });
    // two workers at a stage: every page's lane world reads their NOTES.md, NOTES-<stage>.md (gen has one, render none) and brief
    for (const lane of ['gen', 'render']) {
      const dir = path.join(f.pa.state, 'notes', lane), at = n => path.join(dir, n); fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(at('NOTES.md'), `# ${lane}\n## S2\n- [x] 1. one\n`); fs.writeFileSync(at('brief-S2.md'), '# brief\n1. one\n2. two\n'); if (lane === 'gen') fs.writeFileSync(at('NOTES-S2.md'), '# S2\n## Checklist\n- [x] 1. one\n');
      record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, stage: 'S2', brief: at('brief-S2.md'), notes: at('NOTES.md') } });
    }
    for (const r of ROUTES) {
      await fetch(f.url + r).then(x => x.text());   // warm: module loads, first folds
      const c = census();
      let st; try { st = (await fetch(f.url + r)).status; } finally { c.undo(); }
      const n = [...c.seen.values()].reduce((a, b) => a + b, 0);
      if (n) out.push(`${r} (${st}): ${n} sync calls\n    ` + [...c.seen].map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// dash-speed S6 (PLAN.md 2.6, the rows marked S6): the GET paths that wrote sync, read a whole file sync or ran git sync, each with
// what makes it run on a warmed ask: a Fix all directive (keepFindings), a transcript grown since the warm-up (the cost tail), a
// usage window not asked before (usageView's cache key: adviceFor), the whole guard build (part=summary: S2b needs a part), a code index with token counts over a git repo (git show).
// The CPU sample runs on its own timer (o.cpuMs, short here: its writes land inside the counted asks)
test('no warmed S6 GET route makes a sync fs call or starts a sync child process', async () => {
  const f = await fixture({ dash: { cpuMs: 20 } });
  const routes = [['/api/usage?days=7', '/api/usage?days=8'], ['/api/guard?project=kestrel&part=summary'], ['/api/guard?project=kestrel&part=sheet'],
    ['/api/code?project=kestrel&part=file&file=lib%2Fx.mjs'], ['/api/lanes'], ['/api/agents'], ['/api/run?project=kestrel&run=RUN-1'], ['/api/home?project=kestrel'], ['/api/strip']];
  const out = [];
  try {   // the setup too: a throw in it still closes the dashboard (left open, it held the file to its 600 s cap)
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'fix all', via: 'dashboard', fixall: 'DEC-1', findings: ['S-census'] } });
    const repo = f.pa.root, git = a => cp.execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', windowsHide: true });
    fs.mkdirSync(path.join(repo, 'lib'), { recursive: true }); fs.writeFileSync(path.join(repo, 'lib', 'x.mjs'), 'export const x = 1;\n');
    for (const a of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'x']]) git(a);
    const sha = git(['rev-parse', '--short=12', 'HEAD']).trim();
    fs.mkdirSync(path.join(f.pa.state, 'code'), { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, 'code', 'index.json'), JSON.stringify({ at: new Date().toISOString(), sha, tokens_v: 1, weeks: ['2026-11-30'],
      files: [{ file: 'lib/x.mjs', lines: 1, tokens: 8, growth: [1], lang: 'javascript', churn_90d: 0, importance: 1 }] }));
    const tx = path.join(f.root, 'claude-projects', 'C--fx-wt', `${SID}.jsonl`), line = fs.readFileSync(tx, 'utf8').split('\n').find(l => /"type":"assistant"/.test(l) && /"usage"/.test(l));
    const grow = n => fs.appendFileSync(tx, line.replace(/"id":"[^"]*"/, `"id":"msg_census_${n}"`) + '\n');   // one more assistant turn (its own message id)
    for (const [i, [w, r = w]] of routes.entries()) {
      await fetch(f.url + w).then(x => x.text());   // warm: module loads, first folds, the first git show
      grow(i); await new Promise(ok => setTimeout(ok, 50));   // the transcript grows; a CPU sample is due
      const c = census();
      let st; try { st = (await fetch(f.url + r)).status; } finally { c.undo(); }
      const n = [...c.seen.values()].reduce((a, b) => a + b, 0);
      if (n || st !== 200) out.push(`${r} (${st}): ${n} sync calls\n    ` + [...c.seen].map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// slop-rules-ui S3: Slop > Rules reads the project's rule files, their stats (the hand-edit notice's day) and the store of Norn's last
// write (lib/slop/rulestore.mjs) - all from the GET snapshot: a project folder with rules, the first run recorded, then a hand edit
test('no warmed Slop > Rules GET with rule history and a hand edit makes a sync fs call', async () => {
  const f = await fixture(), r = '/api/guard?project=kestrel&part=rules';
  const out = [];
  try {
    fs.cpSync(fileURLToPath(new URL('./fixtures/slop-project/rules', import.meta.url)), path.join(f.pa.project_dir, 'rules'), { recursive: true });
    const found = await f.post('/api/slop/rules', { project: 'kestrel', act: 'found', why: 'the first run' });
    assert.equal(found.status, 200, JSON.stringify(found.data));
    const ov = path.join(f.pa.project_dir, 'rules', 'slop', 'overrides.json');
    fs.writeFileSync(ov, JSON.stringify({ ...JSON.parse(fs.readFileSync(ov, 'utf8')), K16: { level: 'TREND' } }, null, 2) + '\n');
    await fetch(f.url + r).then(x => x.text());   // warm
    const c = census();
    let st, body; try { const x = await fetch(f.url + r); st = x.status; body = await x.json(); } finally { c.undo(); }
    const n = [...c.seen.values()].reduce((a, b) => a + b, 0);
    if (n || st !== 200) out.push(`${r} (${st}): ${n} sync calls\n    ` + [...c.seen].map(([k, v]) => `${v}x ${k}`).join('\n    '));
    assert.deepEqual(body.rules.files.notices.map(x => x.rules), [['K16']], 'the case read the store and saw the hand edit');
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// guard-speed S1 (RM-b-82): warm GET /api/guard - the header, the summary and each part (S2b: a part is required) - with the logs it reads (slop checks and
// ratings, scope refusals) grown since the answer before, a slop meter and a finding an ended fixer run declined: 0 event-log reads (the
// speed watch's count, the live budget's) and 0 sync fs calls. Live on 6 Dec: 1-2 log reads per answer (checks.jsonl, refusals.jsonl,
// each read whole on every change), meter.json and the fixer's briefs read sync
test('no warmed Guard part reads an event log or makes a sync fs call while its logs grow', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), S = f.pa.state, out = [], at = () => new Date().toISOString();
  const add = (file, row) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(row) + '\n'); };
  const [chk, rat, ref] = [['slop', 'checks.jsonl'], ['slop', 'ratings.jsonl'], ['scope', 'refusals.jsonl']].map(x => path.join(S, ...x));
  const grow = i => { add(chk, { branch: `norn/b-${i}`, base: 'a', head: `h${i}`, hash: 'x', lane: 'seabed', run: 'RUN-1', at: at(), findings: [{ rule: 'M1', fp: `fp${i}`, file: 'a.mjs', line: 1, msg: 'm', voice: true }] });
    add(rat, { fp: `fp${i - 1}`, rule: 'M1', up: true, by: 'census', at: at() }); add(ref, { at: at(), run: 'RUN-2', lane: 'render', tool: 'Edit', target: `a${i}.mjs`, why: 'outside Scope (DIR-1)' }); };
  const logs = async () => (await f.get('/api/speed')).data.census['/api/guard']?.log_reads ?? [];
  try {
    grow(0);
    fs.writeFileSync(path.join(S, 'slop', 'series.json'), JSON.stringify({ days: { [at().slice(0, 10)]: { loc: 1, meter: { score: 10, band: 'clean', groups: {}, top: [] } } } }));
    // a Fix all directive on one finding and its ended fixer run that declined it (brief, sigs, notes: fixer-declines.test.mjs's shape)
    for (let i = 0; i < 1200 && (await f.get('/api/guard?project=kestrel&part=summary')).data.pending; i++) await new Promise(ok => setTimeout(ok, 100));   // the instruction scan's rows
    const row = (await f.get('/api/guard?project=kestrel&part=fix&limit=500')).data.fix.batches.flatMap(b => b.rows).find(r => r.places?.[0]?.file && (r.kind ?? 'drafts') !== 'count');
    assert.ok(row, 'the fixture has a finding to decline');
    const dir = record(S, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'fix all', via: 'dashboard', fixall: 'DEC-1', findings: [row.id] } });
    const brief = path.join(S, 'fixer', `${dir.id}-20261206T000000.brief.md`), note = brief.replace(/\.brief\.md$/, '.md'); fs.mkdirSync(path.dirname(brief), { recursive: true });
    let text = null; try { text = fs.readFileSync(row.places[0].file, 'utf8'); } catch { /* no file: the fingerprint holds null */ }
    fs.writeFileSync(brief, `- id: ${row.id}\n  file: ${row.places[0].file}`); fs.writeFileSync(sigsFile(brief), JSON.stringify({ [row.id]: findingSig(row, text) }));
    fs.writeFileSync(note, `## Findings\n- ${row.id}: skipped: the move is unsafe`);
    const run = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'audit', executor: 'claude', lane: 'fixall', stage: 'fixer', brief, notes: note } });
    record(S, { kind: 'run', ev: 'end', id: run.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    for (const [i, q] of ['&part=header', '&part=summary', '&part=fix', '&part=types', '&part=rules', '&part=age', '&part=sheet'].entries()) {
      const r = `/api/guard?project=kestrel${q}`;
      await fetch(f.url + r).then(x => x.text());   // warm
      grow(i + 1);
      const was = new Map((await logs()).map(x => [x.path, x.n])), c = census();
      let st; try { st = (await fetch(f.url + r).then(async x => (await x.text(), x.status))); } finally { c.undo(); }
      const read = (await logs()).filter(x => x.n > (was.get(x.path) ?? 0)).map(x => `${x.n - (was.get(x.path) ?? 0)}x ${x.path}`), n = [...c.seen.values()].reduce((a, b) => a + b, 0);
      if (read.length || n || st !== 200) out.push(`${r} (${st}): ${read.length} event logs read, ${n} sync calls\n    ` + [...read, ...[...c.seen].map(([k, v]) => `${v}x ${k}`)].join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// away-lanes S2: on a synced project the Lanes rows read the other homes' deliverable copies (their away rows) - from the GET snapshot.
// Counted: the calls on homes/<h>/copy/ (the synced fold's roadmap streams are read sync by loadRoadmap today - not this case's subject)
test('no warmed Lanes GET on a synced project reads a deliverable copy sync', async () => {
  const f = await fixture({ synced: true });
  homeShipped(f);
  const out = [];
  try {
    for (const r of ['/api/lanes', '/api/lanes?project=kestrel', '/api/lane?project=kestrel&lane=b/ship']) {
      await fetch(f.url + r).then(x => x.text());
      const c = census(p => /[\\/]homes[\\/][a-z0-9]+[\\/]copy[\\/]/.test(p));
      let st; try { st = (await fetch(f.url + r)).status; } finally { c.undo(); }
      const n = [...c.seen.values()].reduce((a, b) => a + b, 0);
      if (n) out.push(`${r} (${st}): ${n} sync calls\n    ` + [...c.seen].map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// the stream / chat / file routes: an SSE route is held open for a window of its own polls (the
// feed / stream hubs' timers, the stream's kick of the derived caches) and then aborted - every sync call in the window counts
const SSE = ['/api/feed?project=kestrel&run=RUN-1', '/api/feed?project=kestrel&run=RUN-2', '/api/stream?project=kestrel'];
test('no stream / chat / file route makes a sync fs call', async () => {
  const f = await fixture({ dash: { feedPollMs: 50, feedLingerMs: 100, streamPollMs: 50, streamPulseMs: 100, streamLingerMs: 100, deliverablesTtlMs: 100 } });
  fs.writeFileSync(path.join(f.pa.root, 'shot.png'), Buffer.from([137, 80, 78, 71]));
  const plain = ['/api/chat/tail?project=kestrel', '/api/file?project=kestrel&path=' + encodeURIComponent(path.join(f.pa.root, 'shot.png'))];   // quoted: dash-routes.test.mjs reads this file for '/api/file
  const hold = async r => {   // read the stream for 600 ms (its first events + a dozen polls), then abort
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 600);   // a stream with nothing to replay sends no header until its first line
    let st = 'open';
    try { const x = await fetch(f.url + r, { signal: ac.signal }); st = x.status; const rd = x.body.getReader(); for (;;) { const { done } = await rd.read(); if (done) break; } } catch { /* aborted */ } finally { clearTimeout(t); }
    return st;
  };
  const out = [];
  try {
    for (const r of [...plain, ...SSE]) {
      const sse = SSE.includes(r);
      if (sse) await hold(r); else await fetch(f.url + r).then(x => x.text());   // warm
      await new Promise(ok => setTimeout(ok, 250));   // the warm-up's tailers / hubs linger out
      const c = census();
      let st; try { st = sse ? await hold(r) : (await fetch(f.url + r).then(async x => (await x.text(), x.status))); } finally { c.undo(); }
      const n = [...c.seen.values()].reduce((a, b) => a + b, 0);
      if (n) out.push(`${r} (${st}): ${n} sync calls\n    ` + [...c.seen].map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// HANDOFF R1 step 2 (option a): the POST write paths - a warmed POST (its route's module loads + first folds done by a first tap)
// makes no sync fs WRITE and no sync child process: a record write, its views, the PAUSED flag. Sync reads on a POST are not
// counted here (the GET census holds the reads). Each POST is valid and lands (2xx).
const WRITES = new Set(['writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'renameSync', 'fsyncSync', 'rmSync', 'openSync', ...CP_SYNC]);
test('no warmed POST write route makes a sync fs write or a sync child process', async () => {
  const f = await fixture({ project: { lane_defaults: { worktree: '${state}/wt/${lane}', notes: '${state}/notes/${lane}/NOTES.md' } }, dash: { chatSpawnFn: fakeChat, chatIdleMs: 60000 } });
  // resume 3 step 3: two running runs to stop (warm + counted) and a git root for the first-task lane's worktree;
  // they run on gen, not on the lane the archive tap archives: a lane with a live run cannot be archived (records.mjs archiveGuard)
  const runs = [0, 1].map(() => record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen' } }).id);
  for (const a of [['init', '-q'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'root']]) cp.execFileSync('git', ['-C', f.pa.root, ...a]);
  // dash-speed S8a: an open approval card per project (the approve tap's warm-up is the other project's, so the counted tap makes
  // kestrel's chat and takes its lease) and two done cards with an Undo (a directive revoke each) in kestrel's thread
  const ap = { other: 'AP-0000000a', kestrel: 'AP-0000000b' };
  for (const [p, id] of [[f.pb, ap.other], [f.pa, ap.kestrel]]) { fs.mkdirSync(path.join(p.state, 'chat', 'approvals'), { recursive: true });
    fs.writeFileSync(path.join(p.state, 'chat', 'approvals', `${id}.json`), JSON.stringify({ id, title: 'census card' })); }
  const dirs = [0, 1].map(() => record(f.pa.state, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'census undo', via: 'dashboard' } }).id);
  fs.writeFileSync(path.join(f.pa.state, 'chat', 'thread.jsonl'), dirs.map(id => JSON.stringify({ ts: new Date().toISOString(), seg: null, kind: 'done', title: 'census', undo: { verb: 'revoke', id } }) + '\n').join(''));
  emit(f.pa.state, { kind: 'show', path: 'census.md' });   // the approve drains the outbox first: its read and unlink are counted too
  const taps = [
    ['/api/chat/approve', warm => ({ project: warm ? 'other' : 'kestrel', id: warm ? ap.other : ap.kestrel, verdict: 'approve' })],
    ['/api/chat/undo', warm => ({ project: 'kestrel', line: warm ? 0 : 1 })],
    ['/api/chat/default', () => ({ project: 'kestrel' })],
    ['/api/chat/send', warm => ({ project: 'kestrel', text: warm ? 'census hello' : 'census again' })],
    ['/api/directive', () => ({ project: 'kestrel', text: 'census directive' })],
    ['/api/directive/revoke', async () => ({ project: 'kestrel', id: (await f.post('/api/directive', { project: 'kestrel', text: 'to revoke' })).data.id })],
    // archive (warm), then unarchive; seabed's stopped RUN-1 is not checked against git, so the archive is the owner's override (archiveGuard)
    ['/api/lane/archive', warm => ({ project: 'kestrel', lane: 'seabed', unarchive: !warm, ...(warm ? { override: 'census' } : {}) })],
    ['/api/pause', () => ({ project: 'kestrel', mode: 'queue' })],
    ['/api/pause', () => ({ project: 'kestrel', resume: 'all' })],
    // HANDOFF R1 resume 3 step 1: Settings saves (machine budget, project policy + its marked lines, a caps-profile decision) and a roadmap add
    ['/api/settings', async warm => ({ project: 'kestrel', version: (await f.get('/api/settings?project=kestrel')).data.version, changes: { max_claude_workers: warm ? 3 : 2 } })],
    ['/api/settings', async warm => ({ project: 'kestrel', version: (await f.get('/api/settings?project=kestrel')).data.version, changes: { 'policy.context.implementer.handoff_k': warm ? 280 : 290 } })],
    ['/api/settings', async warm => { const g = (await f.get('/api/settings?project=kestrel')).data;
      const cost = warm ? 'balanced' : 'cheap';
      return { project: 'kestrel', version: g.version, changes: g.profiles.find(x => x.name === 'heavy').changes[cost], profile: { name: 'heavy', cost } }; }],
    // step 2: a chat thread line (the picker appends a pick line to the thread)
    ['/api/chat/pick', warm => ({ project: 'kestrel', model: warm ? 'claude-sonnet-5-5' : null })],
    ['/api/roadmap/add', warm => ({ project: 'kestrel', title: warm ? 'census theme' : 'census theme 2', kind: 'theme' })],
    // step 3: a stop of a running run (record, kill, heartbeat + lock freed) and the first-task lane (git worktree, LANE + DIR, brief)
    ['/api/stop', warm => ({ project: 'kestrel', run: runs[warm ? 0 : 1], confirm: true, intent: 'withdrawn' })],
    ['/api/first-task', warm => ({ project: 'kestrel', lane: warm ? 'census-a' : 'census-b', text: 'census task' })],
    // resume 4 step 2: the adopt review of the fixture repo (a facts-only draft; a tap decides the parts it needs before it is counted)
    ['/api/adopt/decide', async () => decideBody((await adopt()).parts.find(y => y.status === 'to review' && !y.pick).id)],
    ['/api/adopt/rule', warm => ({ project: 'kestrel', text: warm ? 'Census rule one.' : 'Census rule two.' })],
    ['/api/adopt/apply', async warm => { if (!warm) await approveRest(); return { project: 'kestrel' }; }],   // a part, then the rest
    ['/api/adopt/close', async () => { await draft(); return { project: 'kestrel', why: 'census' }; }],
  ];
  const adopt = async () => (await f.get('/api/adopt?project=kestrel')).data.proposal;
  const draft = async () => { const r = await f.post('/api/adopt/draft', { project: 'kestrel', read: false }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
  const decideBody = async part => { const x = (await adopt()).parts.find(y => y.id === part);
    return { project: 'kestrel', part, sha: x.sha, verdict: 'approve', ...(x.pick ? { pick: x.lines[0].id } : {}) }; };
  const approveRest = async () => { for (const x of (await adopt()).parts.filter(y => y.status === 'to review')) assert.equal((await f.post('/api/adopt/decide', await decideBody(x.id))).status, 200, x.id); };
  const out = [];
  try {
    await draft();
    for (const [r, mk] of taps) {
      const w0 = await f.post(r, await mk(true));   // warm
      assert.ok(w0.status < 300, `${r} warm: ${w0.status} ${JSON.stringify(w0.data)}`);
      const b = await mk(false), c = census();
      let st; try { st = (await f.post(r, b)).status; } finally { c.undo(); }
      const w = [...c.seen].filter(([k]) => WRITES.has(k.split(' ')[0]));
      if (w.length || st >= 300) out.push(`${r} (${st}): ${w.reduce((a, [, v]) => a + v, 0)} sync writes\n    ` + w.map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// dash-speed S8a: the chat's outbox timer (every 500 ms while a chat process runs) drains N events - a read and an unlink each - beside
// a GET: no sync fs call on the chat path in that window (the census's 0), and the GET answers while the drain still has files left
test('a chat drain tick of many outbox events makes no sync fs call and does not hold up a concurrent GET', async () => {
  const f = await fixture({ dash: { chatSpawnFn: fakeChat, chatIdleMs: 60000 } });
  const N = 400, box = path.join(f.pa.state, 'chat', 'outbox'), left = async () => (await fs.promises.readdir(box).catch(() => [])).filter(n => n.endsWith('.json')).length;
  try {
    assert.equal((await f.post('/api/chat/send', { project: 'kestrel', text: 'census drain' })).status, 200);   // the process runs: its outbox timer is on
    await f.get('/api/projects');   // warm
    for (let i = 0; i < N; i++) emit(f.pa.state, { kind: 'show', path: `census-${i}.md` });
    const c = census();
    let ms, during;
    try {
      while ((await left()) === N) await new Promise(ok => setTimeout(ok, 5));   // the tick has begun
      const t0 = Date.now(), st = (await fetch(f.url + '/api/projects')).status; ms = Date.now() - t0; during = await left();
      assert.equal(st, 200);
      for (const t1 = Date.now(); (await left()) && Date.now() - t1 < 30000;) await new Promise(ok => setTimeout(ok, 20));
    } finally { c.undo(); }
    const chatSync = [...c.seen].filter(([k]) => /chat(act)?.mjs/.test(k));
    assert.deepEqual(chatSync, [], 'sync fs calls on the chat path during the drain');
    assert.equal(await left(), 0, 'the drain took every event');
    assert.ok(during > 0, `the GET answered in ${ms} ms, after the drain had ended: it waited for it`);
  } finally { await f.done(); }
});

// dash-speed S8b1: the POSTs that wrote remote-devices.json or notify.jsonl sync - a phone's device claim, its last-seen touch (a paired
// request from a device not seen for 10 min), the desktop's revoke, and Settings > Notifications' test ping. Two stale devices are in the
// file: the warm claim re-reads it (claim loads the file), so each touch (warm, then counted) has a device of its own that is due
test('no warmed device claim, touch, revoke or notify test makes a sync fs write', async () => {
  const HOST = 'pc.tail1234.ts.net', LOGIN = 'owner@example.com', post = [];
  const f = await fixture({ dash: { machine: { home: '/h', notify: { backend: 'ntfy', topic: 'census' }, dash: { port: 0, bind: '127.0.0.1', remote: { enabled: true, trust: 'tailscale', hosts: [HOST], logins: [LOGIN] } } },
    notifyTransport: { post: async () => ({ status: 200, text: '' }) } } });
  const phone = cookie => ({ host: HOST, 'tailscale-user-login': LOGIN, origin: `https://${HOST}`, ...(cookie ? { cookie: `norn_device=${cookie}` } : {}) });
  const stale = ['dev-0000000a', 'dev-0000000b'].map((id, i) => ({ id, secret: String(i).repeat(43) }));
  const out = [];
  try {
    const file = path.join(f.root, 'local', 'remote-devices.json'); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ schema: 1, devices: stale.map(d => ({ id: d.id, name: 'old', login: LOGIN, created: '2026-01-01T00:00:00.000Z', last_seen: '2026-01-01T00:00:00.000Z', hash: createHash('sha256').update(d.secret).digest('hex') })) }));
    const taps = [
      ['/api/remote/claim', async () => [{ code: (await f.post('/api/remote/pair', {})).data.code, name: 'census' }, phone()], d => post.push(d.device.id)],
      ['/api/directive', warm => [{ project: 'kestrel', text: 'census touch' }, phone(`${stale[warm ? 0 : 1].id}.${stale[warm ? 0 : 1].secret}`)]],
      ['/api/remote/revoke', warm => [{ id: post[warm ? 0 : 1] }, {}]],
      ['/api/notify-test', () => [{ project: 'kestrel' }, {}]],
    ];
    for (const [r, mk, then] of taps) {
      const [wb, wh] = await mk(true), w0 = await f.post(r, wb, wh);   // warm
      assert.ok(w0.status < 300, `${r} warm: ${w0.status} ${JSON.stringify(w0.data)}`); then?.(w0.data);
      const [b, h] = await mk(false), c = census();
      let x; try { x = await f.post(r, b, h); } finally { c.undo(); }
      then?.(x.data);
      const w = [...c.seen].filter(([k]) => WRITES.has(k.split(' ')[0]));
      if (w.length || x.status >= 300) out.push(`${r} (${x.status}): ${w.reduce((a, [, v]) => a + v, 0)} sync writes\n    ` + w.map(([k, v]) => `${v}x ${k}`).join('\n    '));
    }
    assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).devices.every(d => d.id !== post[1] && d.last_seen !== '2026-01-01T00:00:00.000Z'), 'the counted revoke and both touches are on disk');
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// dash-speed S8b2: the POSTs that ran git or the claims ref sync - Settings > Sync's home name (renameHome: the claims ref + the names
// cache), a roadmap add and a link whose links name a branch (checkLinks asks the project's repo), and an adopt apply whose roadmap lines
// carry a branch link (checkLinks, then buildTree for the ROADMAP view). kestrel's repo is a git repo on main with a branch census-x that its
// ROADMAP.md names (a draft never links the default branch), so each link is real and each tap lands; the warm tap of each loads its modules first
const tapCount = async (f, taps) => {
  const out = [];
  for (const [r, mk] of taps) {
    const w0 = await f.post(r, await mk(true));   // warm
    assert.ok(w0.status < 300, `${r} warm: ${w0.status} ${JSON.stringify(w0.data)}`);
    const b = await mk(false), c = census();
    let x; try { x = await f.post(r, b); } finally { c.undo(); }
    const w = [...c.seen].filter(([k]) => WRITES.has(k.split(' ')[0]));
    if (w.length || x.status >= 300) out.push(`${r} (${x.status}${x.status >= 300 ? ' ' + JSON.stringify(x.data) : ''}): ${w.reduce((a, [, v]) => a + v, 0)} sync writes\n    ` + w.map(([k, v]) => `${v}x ${k}`).join('\n    '));
  }
  return out;
};
test('no warmed sync name makes a sync fs write or a sync child process', async () => {
  const remote = path.join(mkTmp('census-names-remote-'), 'remote.git').split(path.sep).join('/');
  cp.execFileSync('git', ['init', '-q', '--bare', remote], { windowsHide: true });
  const t = mkTmp('census-names-'), ledgerDir = path.join(t, 'ledger.git').split(path.sep).join('/');
  const f = await fixture({ synced: true, dash: { machine: { home: t, ledger: { dir: ledgerDir, remote } } } });
  let out;
  try {
    const cfg = ledgerConfig({ ledger: { dir: ledgerDir, state_root: path.dirname(f.pa.state), remote } }, { metaRoot: f.root });
    for (const id of ['a', 'b']) assert.equal(registerHome(fedOf(cfg), { id, projects: ['kestrel'], now: Date.now() }).ok, true);
    out = await tapCount(f, [['/api/sync/name', warm => ({ project: 'kestrel', home: 'b', name: warm ? 'Laptop' : 'Desk' })]]);
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});
test('no warmed roadmap add / link with a branch link or adopt apply with linked lines makes a sync fs write or a sync child process', async () => {
  // the first-task part picks a roadmap line: its lane needs a worktree path
  const f = await fixture({ project: { lane_defaults: { worktree: '${state}/wt/${lane}', notes: '${state}/notes/${lane}/NOTES.md' } } });
  let out;
  try {
    fs.writeFileSync(path.join(f.pa.root, 'ROADMAP.md'), '# Roadmap\n\n- [ ] census line a on census-x\n- [ ] census line b on census-x\n');
    for (const a of [['init', '-q', '-b', 'main'], ['add', 'ROADMAP.md'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'root'], ['branch', 'census-x']]) cp.execFileSync('git', ['-C', f.pa.root, ...a], { windowsHide: true });
    const theme = (await f.post('/api/roadmap/add', { project: 'kestrel', title: 'census links', kind: 'theme' })).data.id;
    const item = async t => (await f.post('/api/roadmap/add', { project: 'kestrel', title: t, kind: 'item', parent: theme })).data.id;
    const ids = [await item('census link a'), await item('census link b')];
    const rev = async id => { const t = (await f.get('/api/roadmap?project=kestrel')).data; const all = n => [n, ...(n.children || []).flatMap(all)]; return [...t.themes.flatMap(all), ...(t.unplaced || [])].find(n => n.id === id)?.rev; };
    const adopt = async () => (await f.get('/api/adopt?project=kestrel')).data.proposal;
    const decide = async x => assert.equal((await f.post('/api/adopt/decide', { project: 'kestrel', part: x.id, sha: x.sha, verdict: 'approve', ...(x.pick ? { pick: x.lines[0].id } : {}) })).status, 200, x.id);
    assert.equal((await f.post('/api/adopt/draft', { project: 'kestrel', read: false })).status, 200);
    const road = (await adopt()).parts.find(x => x.id === 'roadmap');
    assert.ok(road?.lines.some(l => l.links.includes('branch:census-x')), `the draft's roadmap lines link a branch: ${JSON.stringify(road)}`);
    out = await tapCount(f, [
      ['/api/roadmap/add', warm => ({ project: 'kestrel', title: warm ? 'census branch' : 'census branch 2', kind: 'item', parent: theme, links: ['branch:main'] })],
      ['/api/roadmap/link', async warm => { const id = ids[warm ? 0 : 1]; return { project: 'kestrel', id, rev: await rev(id), links: ['branch:main'] }; }],
      // the warm apply has one other part approved; the counted one the rest, the roadmap's linked lines with them
      ['/api/adopt/apply', async warm => { for (const x of (await adopt()).parts.filter(y => y.status === 'to review' && (warm ? y.id === 'rules' : true))) await decide(x); return { project: 'kestrel' }; }],
    ]);
    assert.ok(Object.values((await f.get('/api/roadmap?project=kestrel')).data.themes).some(t => JSON.stringify(t).includes('census line a on census-x')), 'the apply wrote the linked lines');
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});
// dash-speed S8b3: the thumb on a second-voice finding (Slop > a model finding's up / down) appends one ratings.jsonl line; two stored
// model findings, so the warm tap and the counted tap each rate their own; a rating the host refuses (not a model finding) is still a 400
test('no warmed slop rating makes a sync fs write', async () => {
  const f = await fixture();
  const vf = i => ({ rule: 'M1', level: 'WARN', file: 'src/a.mjs', line: i + 1, msg: `M1 finding ${i}`, snippet: `line ${i}`, fp: fingerprint('M1', 'src/a.mjs', `line ${i}`), new: true, shadow: true, voice: true });
  let out;
  try {
    hostWrite(f.pa.state, { type: 'check', branch: 'feat/v', lane: 'v', run: 'RUN-1', base: 'b'.repeat(40), head: 'h'.repeat(40), hash: 'x', blocks: [], findings: [vf(0), vf(1)] });
    out = await tapCount(f, [['/api/slop/rate', warm => ({ project: 'kestrel', fp: vf(warm ? 0 : 1).fp, up: !warm })]]);
    const r = await f.post('/api/slop/rate', { project: 'kestrel', fp: 'f'.repeat(16), up: true });
    assert.equal(r.status, 400, JSON.stringify(r.data)); assert.match(r.data.error, /no model finding/);
    assert.deepEqual(fs.readFileSync(path.join(f.pa.state, 'slop', 'ratings.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(x => [x.fp, x.up]), [[vf(0).fp, false], [vf(1).fp, true]]);
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});
// dash-speed S8: the Branches "Refresh" tap starts `norn branches --refresh` and writes nothing itself (the child writes its own start
// mark). The child is injected (branchesSpawnFn): a real one left writing in the fixture folder would fail its removal on Windows
test('no warmed branches refresh makes a sync fs write or a sync child process', async () => {
  const kids = [], f = await fixture({ dash: { branchesSpawnFn: (exe, args) => { kids.push(args); return { pid: 4242 }; } } });
  let out, mark;
  try { out = await tapCount(f, [['/api/branches/refresh', () => ({ project: 'kestrel' })]]); mark = fs.existsSync(path.join(f.pa.state, 'branches.started')); } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
  assert.deepEqual(kids.map(a => a.slice(1, 3)), [['branches', '--refresh'], ['branches', '--refresh']], 'each tap starts the child');
  assert.equal(mark, false, 'the dashboard writes no mark: the child does');
});
