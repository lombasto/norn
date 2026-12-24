// RM-46 S1c (multi-home SPEC 4.1, 4.2): publish home/<id>, fetch every home/* + claims, byte-identical copies under <state>/homes/<h>/.
// Two synthetic homes (a, b) on temp trees, one temp bare repo as the shared remote; never a real remote. Clocks are injected (o.now).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ledgerConfig, ledgerFiles } from '../engine/lib/ledger.mjs';
import { publishHome, fetchHomes, syncStatus, syncStep, publishDue, HOME_FILES } from '../engine/lib/sync.mjs';
import { sendMail, listMail } from '../engine/lib/mail.mjs';
import { record } from '../engine/lib/records.mjs';
import { homeCaps } from '../engine/lib/homecaps.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.resolve('engine/bin/norn.mjs');
const FAKE_TOPIC = 'fake-topic-Sy9cQ1';
const fwdp = p => p.split(path.sep).join('/');
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const g = (dir, ...a) => { const r = spawnSync('git', a, { env: { ...process.env, GIT_DIR: dir }, encoding: 'utf8', windowsHide: true }); return { out: r.stdout.trim(), status: r.status, err: r.stderr }; };
const ref = (id, ns = 'heads') => `refs/${ns}/home/${id}`;   // built, never a literal: the lint reads a slash-home-slash-name as a home path
const T0 = Date.parse('2026-11-20T10:00:00Z');

function remoteRepo() {
  const t = mkTmp('sync-remote-'), remote = path.join(t, 'remote.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', remote], { windowsHide: true }).status, 0);
  return fwdp(remote);
}
// one home: <t>/meta/state/demo (synced, home.json) + state/solo (no home.json) + local/machine.json (a FAKE topic) + its ledger repo
function home(id, remote) {
  const t = mkTmp(`sync-home-${id}-`), meta = path.join(t, 'meta'), st = path.join(meta, 'state', 'demo');
  const mf = path.join(meta, 'local', 'machine.json');
  const ledger = { dir: fwdp(path.join(t, 'ledger.git')), state_root: fwdp(path.join(meta, 'state')), reviews: fwdp(path.join(t, 'reviews')), remote };
  w(mf, JSON.stringify({ schema: 1, home: fwdp(t), node: fwdp(process.execPath), codex: null, git: { exe: 'git' }, scheduler: { kind: 'cron', name: 'x', interval_min: 15 },
    claude: { exe: fwdp(process.execPath), config_dir: fwdp(path.join(t, 'cfg')), projects_dir: fwdp(path.join(t, 'cfg', 'projects')) }, dash: { port: 8737, bind: '127.0.0.1' },
    projects: [], notify: { backend: 'ntfy', topic: FAKE_TOPIC }, ledger }));
  w(path.join(st, 'home.json'), JSON.stringify({ id, bare_home: 'a', cut_at: '2026-11-20T09:00:00Z' }) + '\n');
  for (const [f, s] of [['records.jsonl', `{"id":"Q-${id}-1"}\r\n`], ['roadmap.jsonl', '{"id":"RM-1"}\n'], ['mail.jsonl', 'm\n'], ['waivers.jsonl', 'v\n'],
    ['relay.jsonl', 'r\n'], ['runs.jsonl', Buffer.from([0x7b, 0xff, 0xfe, 0x7d, 0x0a])], ['deliverables.jsonl', 'd\n'], ['epics.jsonl', 'e\n'], ['adopt.jsonl', 'p\n'],
    ['instructions.jsonl', 'i\n'], ['guard.jsonl', 'g\n'], ['notify.jsonl', 'n\n'], ['budget.json', '{}'], ['STATUS.md', 's'], ['runs/RUN-1.json', '{}'], ['views/x.md', 'x']]) w(path.join(st, f), s);
  w(path.join(meta, 'state', 'solo', 'records.jsonl'), 'solo\n');
  return { t, meta, st, mf, cfg: ledgerConfig({ ledger }, { metaRoot: meta, machineFile: mf }) };
}
const tree = (dir, ref) => g(dir, 'ls-tree', '-r', '--name-only', ref).out.split('\n').filter(Boolean).sort();

test('sync publish: home/<id> carries exactly the shared files + copy/runs + copy/deliverables of each synced project, verbatim; pushed; a second pass is a no-op', () => {
  const remote = remoteRepo(), a = home('a', remote);
  assert.deepEqual(HOME_FILES.map(x => x.to), ['home.json', 'records.jsonl', 'roadmap.jsonl', 'mail.jsonl', 'waivers.jsonl', 'relay.jsonl', 'copy/runs.jsonl', 'copy/deliverables.jsonl', 'seen.json', 'caps.json', 'code/summaries.json']);
  const r = publishHome(a.cfg, { now: T0 });
  assert.ok(r.sha && r.pushed, JSON.stringify(r));
  const want = ['demo/caps.json', 'demo/copy/deliverables.jsonl', 'demo/copy/runs.jsonl', 'demo/home.json', 'demo/mail.jsonl', 'demo/records.jsonl', 'demo/relay.jsonl', 'demo/roadmap.jsonl', 'demo/waivers.jsonl'];
  assert.deepEqual(tree(a.cfg.dir, ref('a')), want);
  assert.deepEqual(tree(remote, ref('a')), want);
  assert.equal(g(remote, 'cat-file', 'blob', 'home/a:demo/records.jsonl').out, '{"id":"Q-a-1"}');
  assert.notEqual(g(a.cfg.dir, 'rev-parse', '-q', '--verify', 'refs/heads/' + a.cfg.branch).status, 0, 'publish never commits the backup branch');
  assert.deepEqual(publishHome(a.cfg, { now: T0 }), { noop: true });
  fs.appendFileSync(path.join(a.st, 'roadmap.jsonl'), '{"id":"RM-2"}\n');
  fs.appendFileSync(path.join(a.st, 'epics.jsonl'), 'local only\n');
  const r2 = publishHome(a.cfg, { now: T0 });
  assert.ok(r2.sha && r2.pushed && r2.sha !== r.sha);
  assert.equal(g(remote, 'rev-parse', ref('a') + '^').out, r.sha, 'fast-forward on top of the last publish');
});

test('sync publish: a machine.json secret value in a shared file refuses the whole publish and logs the file only', () => {
  const remote = remoteRepo(), a = home('a', remote);
  fs.appendFileSync(path.join(a.st, 'mail.jsonl'), `{"body":"${FAKE_TOPIC}"}\n`);
  const r = publishHome(a.cfg, { now: T0 });
  assert.deepEqual(r.refused, ['demo/mail.jsonl']);
  assert.notEqual(g(a.cfg.dir, 'rev-parse', '-q', '--verify', ref('a')).status, 0);
  assert.notEqual(g(remote, 'rev-parse', '-q', '--verify', ref('a')).status, 0);
  const log = fs.readFileSync(path.join(a.cfg.dir, 'sync.log'), 'utf8');
  assert.match(log, /refused.*demo\/mail\.jsonl/); assert.ok(!log.includes(FAKE_TOPIC));
});

test('sync fetch: b writes byte-identical copies of home a under <state>/homes/a/, only for its synced projects; never its own home; outside the backup walk', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed); assert.ok(publishHome(b.cfg, { now: T0 }).pushed);
  const r = fetchHomes(b.cfg, { now: T0 });
  assert.deepEqual(r.homes, ['a']);
  const has = HOME_FILES.filter(x => fs.existsSync(path.join(a.st, x.from)));   // home a has not fetched yet (no receipts of its own: no seen.json) and writes no summaries
  for (const x of has) assert.deepEqual(fs.readFileSync(path.join(b.st, 'homes', 'a', x.to)), fs.readFileSync(path.join(a.st, x.from)), x.to);
  assert.ok(!fs.existsSync(path.join(b.st, 'homes', 'b')), 'own home is never copied');
  assert.ok(!fs.existsSync(path.join(b.meta, 'state', 'solo', 'homes')), 'a solo project gets no copies');
  assert.equal(r.written.length, has.length);
  assert.deepEqual(fetchHomes(b.cfg, { now: T0 }).written, [], 'unchanged blobs are not rewritten');
  fs.appendFileSync(path.join(a.st, 'records.jsonl'), '{"id":"Q-a-2"}\n'); publishHome(a.cfg, { now: T0 });
  assert.deepEqual(fetchHomes(b.cfg, { now: T0 }).written, ['demo/homes/a/records.jsonl']);
  assert.deepEqual(fs.readFileSync(path.join(b.st, 'homes', 'a', 'records.jsonl')), fs.readFileSync(path.join(a.st, 'records.jsonl')));
  assert.ok(![...ledgerFiles(b.cfg).files.keys()].some(f => f.includes('/homes/')), 'copies are not in the backup walk');
  assert.ok(g(b.cfg.dir, 'rev-parse', '-q', '--verify', ref('a', 'sync')).status === 0);
});

// header-agents S4a: the publish writes <state>/caps.json from the machine budget dispatch reads (META_ROOT/local/budget.json), only on change
test('sync caps: a publishes its effective caps per synced project, b receives them as homes/a/caps.json; an unchanged budget publishes nothing', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote), was = process.env.META_ROOT;
  const meta = path.join(mkTmp('sync-caps-'), 'meta'), bf = path.join(meta, 'local', 'budget.json');
  w(bf, JSON.stringify({ max_claude_workers: 3, max_codex: 2, max_sol: 1, project_workers: { demo: { reserve_claude_workers: 1 } } }));
  process.env.META_ROOT = meta;
  try {
    assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
    assert.ok(!fs.existsSync(path.join(a.meta, 'state', 'solo', 'caps.json')), 'a solo project publishes no caps');
    assert.deepEqual(publishHome(a.cfg, { now: T0 + 60000 }), { noop: true }, 'the same caps: nothing to publish');
    assert.equal(homeCaps(b.st, 'a'), null, 'not fetched yet');
    fetchHomes(b.cfg, { now: T0 });
    assert.deepEqual(fs.readFileSync(path.join(b.st, 'homes', 'a', 'caps.json')), fs.readFileSync(path.join(a.st, 'caps.json')));
    const c = homeCaps(b.st, 'a');
    assert.deepEqual({ ...c, at: null }, { at: null, home: 'a', project: 'demo', max_claude_workers: 3, merge_workers: 1, max_codex: 2, accounts: { max_sol: 1 }, reserve: 1, ceiling: 3 });
    w(bf, JSON.stringify({ max_claude_workers: 4 }));
    assert.ok(publishHome(a.cfg, { now: T0 + 120000 }).sha, 'a changed cap is published');
    fetchHomes(b.cfg, { now: T0 + 120000 });
    assert.equal(homeCaps(b.st, 'a').max_claude_workers, 4);
  } finally { if (was === undefined) delete process.env.META_ROOT; else process.env.META_ROOT = was; }
});

// RM-a-93 S1: the closed day files of the code use and code time stores in the 7-day window ride on home/<id> as <project>/code/<store>/days/<d>.json
const DAY = 86400e3, dayAt = ms => new Date(ms).toISOString().slice(0, 10);
// a day file per store for each of the days n days before at (0 = today), its bytes naming the store and the day
const codeDays = (st, at, ns) => { for (const s of ['use', 'time']) for (const n of ns) w(path.join(st, 'code', s, 'days', `${dayAt(at - n * DAY)}.json`), `{"v":1,"store":"${s}","n":${n}}\n`); };
const codeRels = (at, ns) => ['use', 'time'].flatMap(s => ns.map(n => `demo/code/${s}/days/${dayAt(at - n * DAY)}.json`));
const codeOn = (dir, r) => tree(dir, r).filter(f => f.startsWith('demo/code/'));

test('sync code days: a home\'s closed use and time day files in the window are on its home branch, verbatim', () => {
  const remote = remoteRepo(), a = home('a', remote);
  codeDays(a.st, T0, [1, 2, 6]);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
  assert.deepEqual(codeOn(remote, ref('a')), codeRels(T0, [1, 2, 6]).sort());
  assert.equal(g(remote, 'cat-file', 'blob', `${ref('a')}:demo/code/time/days/${dayAt(T0 - DAY)}.json`).out, '{"v":1,"store":"time","n":1}');
  assert.ok(!tree(remote, ref('a')).some(f => f.startsWith('solo/')), 'a project without home.json publishes no days');
});

test('sync code days: today\'s day file is not published, nor a day before the window', () => {
  const remote = remoteRepo(), a = home('a', remote);
  codeDays(a.st, T0, [0, 1, 7]);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
  assert.deepEqual(codeOn(remote, ref('a')), codeRels(T0, [1]).sort());
});

test('sync code days: a day that left the window leaves the branch; the day that closed joins it', () => {
  const remote = remoteRepo(), a = home('a', remote);
  codeDays(a.st, T0, [0, 1, 6]);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
  const r = publishHome(a.cfg, { now: T0 + DAY });
  assert.ok(r.sha && r.pushed, JSON.stringify(r));
  assert.deepEqual(codeOn(remote, ref('a')), codeRels(T0, [0, 1]).sort());
});

test('sync code days: the fetch writes another home\'s day files under homes/<h>/code/, byte-identical', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote);
  codeDays(a.st, T0, [1, 3]);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
  const r = fetchHomes(b.cfg, { now: T0 });
  for (const rel of codeRels(T0, [1, 3])) {
    assert.ok(r.written.includes(rel.replace(/^demo\//, 'demo/homes/a/')), rel);
    const f = rel.split('/').slice(1);
    assert.deepEqual(fs.readFileSync(path.join(b.st, 'homes', 'a', ...f)), fs.readFileSync(path.join(a.st, ...f)));
  }
});

// RM-a-93 S3: the writing home's area summaries ride beside the day files; the home with the switch off has none and publishes none
test('sync code summaries: the writing home\'s summaries.json is on its home branch, the other home gets it under homes/<h>/code/; none written, none published', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote), sums = '{"v":1,"areas":{"engine/lib":{"hash":"h1","text":"t"}}}\n';
  w(path.join(a.st, 'code', 'summaries.json'), sums);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed); assert.ok(publishHome(b.cfg, { now: T0 }).pushed);
  assert.deepEqual(codeOn(remote, ref('a')), ['demo/code/summaries.json']);
  assert.equal(g(remote, 'cat-file', 'blob', `${ref('a')}:demo/code/summaries.json`).out, sums.trim());
  assert.deepEqual(codeOn(remote, ref('b')), [], 'b writes none: nothing published');
  assert.ok(fetchHomes(b.cfg, { now: T0 }).written.includes('demo/homes/a/code/summaries.json'));
  assert.equal(fs.readFileSync(path.join(b.st, 'homes', 'a', 'code', 'summaries.json'), 'utf8'), sums);
});

test('sync code days: a publish with no new closed day makes no commit (today\'s file rewritten, the same day later)', () => {
  const remote = remoteRepo(), a = home('a', remote);
  codeDays(a.st, T0, [0, 2]);
  assert.ok(publishHome(a.cfg, { now: T0 }).pushed);
  w(path.join(a.st, 'code', 'use', 'days', `${dayAt(T0)}.json`), '{"v":1,"store":"use","n":0,"folded":"again"}\n');
  w(path.join(a.st, 'code', 'use', 'spool', 'x.jsonl'), 'spool\n');
  assert.deepEqual(publishHome(a.cfg, { now: T0 + 3600e3 }), { noop: true });
});

test('sync publish offline: the commit stays local and the next pass pushes it (fast-forward only)', () => {
  const remote = remoteRepo(), a = home('a', remote);
  const off = { ...a.cfg, remote: fwdp(path.join(a.t, 'missing.git')) };
  const r = publishHome(off, { now: T0 });
  assert.ok(r.sha && r.offline && !r.pushed, JSON.stringify(r));
  assert.equal(g(a.cfg.dir, 'rev-parse', ref('a')).out, r.sha);
  const r2 = publishHome(a.cfg, { now: T0 });
  assert.ok(r2.pushed && !r2.sha, JSON.stringify(r2));
  assert.equal(g(remote, 'rev-parse', ref('a')).out, r.sha);
  assert.deepEqual(publishHome(a.cfg, { now: T0 }), { noop: true });
});

test('sync publish rejected (a second install with the same id): logged, publishing stops, the status shows it', () => {
  const remote = remoteRepo(), a = home('a', remote), twin = home('a', remote);
  assert.ok(publishHome(twin.cfg, { now: T0 }).pushed);
  fs.appendFileSync(path.join(a.st, 'records.jsonl'), '{"id":"Q-a-2"}\n');
  const r = publishHome(a.cfg, { now: T0 });
  assert.ok(r.rejected, JSON.stringify(r));
  assert.ok(publishHome(a.cfg, { now: T0 }).stopped);
  assert.match(fs.readFileSync(path.join(a.cfg.dir, 'sync.log'), 'utf8'), /push rejected/);
  assert.match(syncStatus(a.cfg).stopped, /rejected/);
  assert.match(syncStep(a.cfg, 'tick'), /sync: publish stopped/);
});

test('sync publish refused while home/<id> did not move (a server-side refusal, e.g. a ref lock of a concurrent push): offline, not stopped; the next pass pushes', () => {
  const remote = remoteRepo(), a = home('a', remote);
  const first = publishHome(a.cfg, { now: T0 });
  assert.ok(first.pushed, JSON.stringify(first));
  // the remote refuses one push and accepts after: its tip stays our last push, an ancestor of the new head
  w(path.join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\nif [ -f refused-once ]; then exit 0; fi\ntouch refused-once\necho "cannot lock ref" >&2\nexit 1\n');
  fs.chmodSync(path.join(remote, 'hooks', 'pre-receive'), 0o755);
  fs.appendFileSync(path.join(a.st, 'records.jsonl'), '{"id":"Q-a-2"}\n');
  const r = publishHome(a.cfg, { now: T0 });
  assert.ok(r.sha && r.offline && !r.rejected && !r.pushed, JSON.stringify(r));
  assert.ok(fs.existsSync(path.join(remote, 'refused-once')), 'the hook refused the push');
  assert.ok(!fs.existsSync(path.join(a.cfg.dir, 'home-stopped.txt')));
  assert.equal(g(remote, 'rev-parse', ref('a')).out, first.sha);
  const r2 = publishHome(a.cfg, { now: T0 });
  assert.ok(r2.pushed && !r2.stopped, JSON.stringify(r2));
  assert.equal(g(remote, 'rev-parse', ref('a')).out, r.sha);
});

// home b, 4 Dec 2026: the publish moved home/<id>, then the manifest's rename failed (Windows EPERM): every later pass read the old head and
// update-ref refused it (15 min of no publishing). The manifest left behind is set up the same way: an offline publish moves the ref, then
// the manifest's old bytes are put back.
function manifestBehind(a) {
  const mf = path.join(a.cfg.dir, 'home-manifest.json');
  const first = publishHome(a.cfg, { now: T0 }), old = fs.readFileSync(mf);
  fs.appendFileSync(path.join(a.st, 'records.jsonl'), '{"id":"Q-a-2"}\n');
  const moved = publishHome({ ...a.cfg, remote: fwdp(path.join(a.t, 'missing.git')) }, { now: T0 });
  assert.ok(first.pushed && moved.sha && moved.offline, JSON.stringify([first, moved]));
  fs.writeFileSync(mf, old);
  return { mf, first, moved };
}

test('sync publish: a manifest one publish behind home/<id> (its rename failed after the ref moved) - the next publish takes the tip as head and pushes', () => {
  const remote = remoteRepo(), a = home('a', remote), { mf, moved } = manifestBehind(a);
  fs.appendFileSync(path.join(a.st, 'records.jsonl'), '{"id":"Q-a-3"}\n');
  const r = publishHome(a.cfg, { now: T0 });
  assert.ok(r.sha && r.pushed, JSON.stringify(r));
  assert.equal(g(a.cfg.dir, 'rev-parse', r.sha + '^').out, moved.sha, 'committed on the tip the lost manifest named');
  assert.equal(g(remote, 'rev-parse', ref('a')).out, r.sha);
  assert.equal(JSON.parse(fs.readFileSync(mf, 'utf8')).head, r.sha);
  assert.deepEqual(publishHome(a.cfg, { now: T0 }), { noop: true });
});

test('sync publish: a home/<id> tip that does not descend from the manifest head is still the clash (update-ref refuses, nothing pushed)', () => {
  const remote = remoteRepo(), a = home('a', remote), { first } = manifestBehind(a);
  // the CI runner has no git identity: commit-tree needs one (publishHome sets its own)
  const stray = g(a.cfg.dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', first.sha + '^{tree}', '-m', 'stray').out;
  assert.equal(g(a.cfg.dir, 'update-ref', ref('a'), stray).status, 0);
  const r = publishHome(a.cfg, { now: T0 });
  assert.match(r.error || '', /update-ref/, JSON.stringify(r));
  assert.equal(g(a.cfg.dir, 'rev-parse', ref('a')).out, stray);
  assert.equal(g(remote, 'rev-parse', ref('a')).out, first.sha);
});

test('sync publish: one Windows EPERM on the manifest rename is retried, not thrown', (t) => {
  const remote = remoteRepo(), a = home('a', remote), rename = fs.renameSync;
  let refused = 0;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (from, to) => { if (String(to).endsWith('home-manifest.json') && !refused++) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: 'EPERM' }); return rename(from, to); };
  const r = publishHome(a.cfg, { now: T0 });
  assert.ok(r.sha && r.pushed, JSON.stringify(r));
  assert.ok(refused >= 1, 'the rename was refused once');
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.cfg.dir, 'home-manifest.json'), 'utf8')).head, r.sha);
});

test('sync fetch failure: the last copies stay, the status says stale since the last good fetch; a vanished home is marked gone, its copies kept', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote);
  publishHome(a.cfg, { now: T0 });
  assert.equal(fetchHomes(b.cfg, { now: T0 }).homes.length, 1);
  const r = fetchHomes({ ...b.cfg, remote: fwdp(path.join(b.t, 'missing.git')) }, { now: T0 + 60000 });
  assert.ok(r.error);
  let s = syncStatus(b.cfg);
  assert.equal(s.fetched_at, new Date(T0).toISOString()); assert.ok(s.fetch_error);
  assert.ok(fs.existsSync(path.join(b.st, 'homes', 'a', 'records.jsonl')));
  assert.equal(g(remote, 'update-ref', '-d', ref('a')).status, 0);
  const r2 = fetchHomes(b.cfg, { now: T0 + 120000 });
  assert.deepEqual(r2.homes, []); assert.deepEqual(r2.gone, ['demo/a']);
  assert.ok(fs.existsSync(path.join(b.st, 'homes', 'a', 'records.jsonl')), 'no data is lost');
  s = syncStatus(b.cfg);
  assert.equal(s.fetch_error, null); assert.deepEqual(s.gone, ['demo/a']);
});

test('sync off: no ledger remote or no synced project = publish / fetch / step do nothing; two home ids on one machine = an error', () => {
  const r0 = home('a', remoteRepo());
  fs.rmSync(path.join(r0.st, 'home.json'));
  assert.deepEqual(publishHome(r0.cfg), { off: true });
  w(path.join(r0.st, 'home.json'), '{"id":"a"}'); w(path.join(r0.meta, 'state', 'solo', 'home.json'), '{"id":"b"}');
  assert.match(publishHome(r0.cfg).error, /several homes \(a, b\)/);
  const a = home('a', null);
  assert.deepEqual(publishHome(a.cfg), { off: true });
  assert.deepEqual(fetchHomes(a.cfg), { off: true });
  assert.equal(syncStep(a.cfg, 'tick'), null);
  assert.equal(syncStep(null, 'tick'), null);
});

test('norn sync publish | fetch | status: the CLI over machine.json ledger.remote + home.json', () => {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote);
  const run = (h, ...args) => spawnSync(process.execPath, [META, 'sync', ...args, '--machine', h.mf], { env: { ...process.env, META_ROOT: h.meta, META_STATE: '', META_PROJECT: '' }, encoding: 'utf8', windowsHide: true });
  let r = run(a, 'publish');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /published home\/a [0-9a-f]{10}, pushed/);
  r = run(b, 'fetch');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /fetched 1 home \(a\), 9 copies written/);
  r = run(b, 'status');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /home b/); assert.match(r.stdout, /fetched 20\d\d-/); assert.ok(!r.stdout.includes(FAKE_TOPIC));
  r = run(b, 'bogus');
  assert.equal(r.status, 2);
});

test('the tick pass end publishes home/<id> after the ledger commit (SPEC 4.1)', () => {
  const remote = remoteRepo(), a = home('a', remote), root = path.join(a.t, 'root'), pf = path.join(a.t, 'demo.project.json');
  fs.mkdirSync(root, { recursive: true });
  w(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'demo', root: fwdp(root), ledger: '${root}/progress.md', briefs_dir: '${root}', checkin: { cwd: '${root}' } }));
  const m = JSON.parse(fs.readFileSync(a.mf, 'utf8')); m.projects = [{ name: 'demo', config: fwdp(pf) }]; w(a.mf, JSON.stringify(m));
  w(path.join(a.meta, 'state', 'PAUSED'), '');
  const r = spawnSync(process.execPath, [META, 'tick', '--reason', 't'], { env: { ...process.env, META_ROOT: a.meta, META_STATE: '', META_PROJECT: '' }, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(tree(remote, ref('a')).includes('demo/records.jsonl'));
});

// HOME-MAIL S1 (receipts): each home publishes seen.json - per other home the highest seq it holds of each shared log + polled_at (5 min)
function mailHomes() {
  const remote = remoteRepo(), a = home('a', remote), b = home('b', remote);
  for (const h of [a, b]) for (const f of ['mail.jsonl', 'records.jsonl', 'roadmap.jsonl', 'waivers.jsonl', 'runs.jsonl']) w(path.join(h.st, f), '');
  // one settled round: each home holds the other's logs and has published its receipts
  for (const h of [a, b, a, b, a]) { publishHome(h.cfg, { now: T0 }); fetchHomes(h.cfg, { now: T0 }); }
  publishHome(b.cfg, { now: T0 });
  return { a, b };
}

test('receipts: a sends + publishes, b passes + publishes, a passes -> a reads the mail "at b"; no publish is due on either home after the hop', () => {
  const { a, b } = mailHomes(), T1 = T0 + 60000;
  assert.equal(publishDue(a.cfg), false); assert.equal(publishDue(b.cfg), false);
  const m = sendMail(a.st, { by: 'controller', to: 'role:controller@b', subject: 'hop', body: 'the text' });
  assert.ok(publishHome(a.cfg, { now: T1 }).pushed);
  fetchHomes(b.cfg, { now: T1 });
  const seen = JSON.parse(fs.readFileSync(path.join(b.st, 'seen.json'), 'utf8'));
  assert.equal(seen.polled_at, '2026-11-20T10:00:00Z', 'rounded down to 5 min');
  assert.equal(seen.held.a['mail.jsonl'], m.seq);
  assert.ok(publishHome(b.cfg, { now: T1 }).pushed);
  fetchHomes(a.cfg, { now: T1 });
  const [row] = listMail(a.st, { now: T1 });
  assert.equal(row.id, m.id); assert.equal(row.state, 'queued');
  assert.match(row.where, /^at b,/);
  assert.equal(publishDue(a.cfg), false, 'a: its receipts of b did not change (the logs of b did not)');
  assert.equal(publishDue(b.cfg), false);
});

test('receipts: with the pass of b skipped the row reads "sent, b last polled T"; no receipt from b (an older version) reads unknown', () => {
  const { a } = mailHomes(), T1 = T0 + 60000;
  sendMail(a.st, { by: 'controller', to: 'role:controller@b', subject: 'wait', body: 'x' });
  publishHome(a.cfg, { now: T1 });
  assert.equal(listMail(a.st, { now: T1 })[0].where, 'sent, b last polled 2026-11-20T10:00:00Z');
  fs.rmSync(path.join(a.st, 'homes', 'b', 'seen.json'));
  assert.equal(listMail(a.st, { now: T1 })[0].where, 'sent, b unknown');
});

test('receipts: a publish where only polled_at moved is a heartbeat and rings no doorbell; a new receipt rings', () => {
  const { a, b } = mailHomes(), rings = [], T6 = T0 + 6 * 60000;
  const bell = JSON.parse(fs.readFileSync(b.mf, 'utf8')); bell.ledger.doorbell = { topic: 'fake-bell-Zq1' }; w(b.mf, JSON.stringify(bell));
  fetchHomes(b.cfg, { now: T6 });
  assert.equal(syncStep(b.cfg, 'tick', { now: T6, ring: () => rings.push('ring') }) !== null, true);
  assert.deepEqual(rings, [], 'heartbeat only: no ring');
  sendMail(a.st, { by: 'controller', to: 'role:controller@b', subject: 'ring', body: 'x' }); publishHome(a.cfg, { now: T6 });
  fetchHomes(b.cfg, { now: T6 });
  syncStep(b.cfg, 'tick', { now: T6, ring: () => rings.push('ring') });
  assert.deepEqual(rings, ['ring'], 'what b holds of a moved: rung');
});

// HOME-MAIL S3 (REPORT 3.3): one status row per home, exit 1 on a broken rule; the tick fetches itself when its own poll is stale
const seenAt = (h, of, ms, held = {}) => w(path.join(h.st, 'homes', of, 'seen.json'), JSON.stringify({ polled_at: new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'), held }) + '\n');
const fetchedAt = (h, ms) => { const f = path.join(h.cfg.dir, 'sync-fetch.json'); w(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), fetched_at: new Date(ms).toISOString() })); };

test('norn sync status: one row per home; exit 1 naming home b when its heartbeat is 40 min old; fresh = exit 0; no receipt = unknown', () => {
  const { a } = mailHomes(), now = Date.now();
  const run = (...args) => spawnSync(process.execPath, [META, 'sync', 'status', ...args, '--machine', a.mf], { env: { ...process.env, META_ROOT: a.meta, META_STATE: '', META_PROJECT: '' }, encoding: 'utf8', windowsHide: true });
  fetchedAt(a, now); seenAt(a, 'b', now - 40 * 60000);
  let r = run();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /home b: heartbeat 40 min old/);
  assert.match(r.stdout, /demo home b: last push 20\d\d-.*last poll 20\d\d-/);
  r = run('--json');
  assert.equal(r.status, 1);
  const s = JSON.parse(r.stdout), rows = s.projects[0].homes;
  assert.deepEqual(rows.map(x => [x.home, x.own]), [['a', true], ['b', false]]);
  assert.equal(rows[1].heartbeat_min, 40); assert.ok(rows[1].last_push, 'the commit time of the fetched tip');
  assert.deepEqual(s.broken.map(x => [x.rule, x.home]), [['heartbeat', 'b']]);
  seenAt(a, 'b', now - 2 * 60000);
  assert.equal(run().status, 0);
  fs.rmSync(path.join(a.st, 'homes', 'b', 'seen.json'));
  r = run();
  assert.equal(r.status, 0, 'a home on the old version breaks no rule');
  assert.match(r.stdout, /demo home b: .*last poll unknown/);
});

// "our mail unread there 112" and 112 lines "broken: ..." while 97 of the 112 were delivered there, only not acknowledged, and the sync worked; "holds mail 2451 of our 2451" counted log entries
test('norn sync status: mail another home has not acknowledged is called that, the unread ones apart, each on a `late:` line; the exit code stays 1', () => {
  const { a, b } = mailHomes(), now = Date.now(), old = { now: () => new Date(now - 40.5 * 60000) };   // half a minute over: a record is stamped a second after the other home's newest event
  const mail = subject => record(a.st, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller@a', to: 'role:controller@b', subject, body: 'x' } }, old).id;
  const taken = mail('one'); fs.copyFileSync(path.join(a.st, 'mail.jsonl'), path.join(b.st, 'homes', 'a', 'mail.jsonl'));
  record(b.st, { kind: 'mail', ev: 'deliver', id: taken, by: 'controller', data: { via: 'cli' } }, old); fs.copyFileSync(path.join(b.st, 'mail.jsonl'), path.join(a.st, 'homes', 'b', 'mail.jsonl'));
  const unread = mail('two');
  fetchedAt(a, now); seenAt(a, 'b', now - 2 * 60000, { a: { 'mail.jsonl': 2 } });
  const r = spawnSync(process.execPath, [META, 'sync', 'status', '--machine', a.mf], { env: { ...process.env, META_ROOT: a.meta, META_STATE: '', META_PROJECT: '' }, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^demo home b: .*, has 2 of our mail log's 2 entries, our mail not acknowledged there 2 \(1 of them unread, oldest 40 min\), waiting here 0$/m);
  assert.deepEqual(r.stdout.split('\n').filter(l => /^(late|broken): /.test(l)).map(l => l.replace(/ \(at b, .*\)/, '')), [
    `late: demo ${taken} to role:controller@b unacked 40 min (limit 30): delivered at b, not acked`, `late: demo ${unread} to role:controller@b unacked 40 min (limit 30): b holds it; nobody there has read it: its controller runs norn mail check`]);
});

test('tickFetch: a stale own poll (or none) runs one fetch pass; a fresh one none; sync off none', async () => {
  const { tickFetch } = await import('../engine/lib/sync.mjs');
  const { b } = mailHomes(), calls = [], pass = cfg => { calls.push(cfg.home_id ?? 'x'); return { homes: [] }; };
  const ft = path.join(b.cfg.dir, 'sync-fetch.json'), T = Date.parse(JSON.parse(fs.readFileSync(ft, 'utf8')).fetched_at);
  assert.equal(tickFetch(b.cfg, { now: T + 60000, pass }), null); assert.deepEqual(calls, [], 'fresh (1 min): no pass');
  assert.ok(tickFetch(b.cfg, { now: T + 3 * 60000, pass })); assert.equal(calls.length, 1, 'stale (3 min): one pass');
  fs.rmSync(ft); tickFetch(b.cfg, { now: T, pass }); assert.equal(calls.length, 2, 'never fetched: one pass');
  assert.equal(tickFetch({ ...b.cfg, remote: null }, { now: T + 9e6, pass }), null); assert.equal(calls.length, 2);
  const real = tickFetch(b.cfg, { now: T + 9e6 });
  assert.deepEqual(real.homes, ['a'], 'the default pass is the real fetch');
});

// a home with no open dashboard polls with its tick (every 15 min, or what norn sched install --every set there), its stamp is rounded down to 5 min and arrives a minute or two
// later: with a limit of 15 min a healthy one was told as silent up to 24 times a day ("heartbeat 16 min old: it fetches nothing"). The texts say the limit: the interval + 10 min
test('syncAlerts: a home that polls with its tick only is never silent between two ticks; one that missed a tick is told once per episode; unknown is never told', async () => {
  const { syncAlerts, alertLimits } = await import('../engine/lib/sync.mjs');
  const { a } = mailHomes(), T = T0 + 3600e3;
  seenAt(a, 'b', T - (15 + 5 + 4) * 60000);
  assert.deepEqual(syncAlerts(a.st, { now: T, polledAt: new Date(T).toISOString() }), []);
  for (const every of [30, 60, 120]) {
    seenAt(a, 'b', T - (every + 5 + 4) * 60000);
    assert.deepEqual(syncAlerts(a.st, { now: T, polledAt: new Date(T).toISOString(), limits: { ...alertLimits(), heartbeat_min: every + 10 } }), [], `a tick every ${every} min`);
  }
  seenAt(a, 'b', T - 31 * 60000);
  const [n] = syncAlerts(a.st, { now: T, polledAt: new Date(T).toISOString() });
  assert.match(n.title, /home b: heartbeat 31 min old/);
  assert.deepEqual(syncAlerts(a.st, { now: T + 60000, polledAt: new Date(T).toISOString() }), [], 'once per episode');
  seenAt(a, 'b', T); syncAlerts(a.st, { now: T, polledAt: new Date(T).toISOString() });
  seenAt(a, 'b', T - 40 * 60000);
  assert.equal(syncAlerts(a.st, { now: T, polledAt: new Date(T).toISOString() }).length, 1, 'a new episode is told again');
  fs.rmSync(path.join(a.st, 'homes', 'b', 'seen.json'));
  assert.deepEqual(syncAlerts(a.st, { now: T + 9e6, polledAt: new Date(T + 9e6).toISOString() }), []);
});

// all this home knows of b is the copy its last fetch took: aged up to now, a home that polls as planned read as "it fetches nothing"
test('the heartbeat of another home is judged at this home\'s last fetch: two healthy homes between two ticks break no rule, and with no fetch for 50 min only this home is told', async () => {
  const { homesStatus, syncAlerts } = await import('../engine/lib/sync.mjs'), a = { st: mkTmp('sync-beat-') }, at = min => new Date(T0 + min * 60000).toISOString();
  w(path.join(a.st, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a' }));
  const told = min => homesStatus(a.st, { now: T0 + min * 60000, polledAt: at(0) }).broken.map(b => b.why);
  seenAt(a, 'b', T0 - 20 * 60000);   // a tick every 15 min on b, its stamp rounded down to 5
  assert.deepEqual(told(14), [], 'the stamp is 34 min old, and no fetch since could have brought a newer one');
  assert.deepEqual(syncAlerts(a.st, { now: T0 + 50 * 60000, polledAt: at(0) }).map(n => n.title), ['home a: heartbeat 50 min old']);
  w(path.join(a.st, 'seen.json'), JSON.stringify({ polled_at: at(0), held: {} }));
  assert.deepEqual(homesStatus(a.st, { now: T0 + 14 * 60000 }).broken, [], 'the digest names no fetch: this home\'s own receipt says when it was');
  seenAt(a, 'b', T0 - 31 * 60000);
  assert.deepEqual(told(5), ['home b: heartbeat 36 min old (last polled 2026-11-20T09:29:00Z; limit 30): it fetches nothing, so it reads no mail'], 'silent at the fetch: told, with its age now');
});
