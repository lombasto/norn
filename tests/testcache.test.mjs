// test-diet S1 item 2: the machine-wide test-result cache (engine/lib/testcache.mjs). Two runs asking for the same test file on the same
// content at once start ONE node process: the second waits for the first's result. A pass is reused, a changed import makes a new key,
// a fail is never reused, a lock left by a dead run is taken over. A temp repo with one slow test file that counts its own starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { repoIndex, keyOf, runCached, cacheLog, caseLog, caseIds, freshPass } from '../engine/lib/testcache.mjs';
import { readsOf, readsMatch } from '../engine/lib/cisuite.mjs';
import { scratchRoot } from '../engine/lib/scratch.mjs';
import * as tc from '../engine/lib/testcache.mjs';

const SLOW = `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { v } from '../engine/m.mjs';
test('slow', async () => { fs.appendFileSync(process.env.COUNT_FILE, 'x\\n'); await new Promise(r => setTimeout(r, 1500)); assert.equal(v, 1); });
`;
function world() {
  const d = mkTmp('meta-tc-'), root = path.join(d, 'repo'), dir = path.join(d, 'cache'), count = path.join(d, 'count.txt');
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.mkdirSync(path.join(root, 'engine'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tests', 'a.test.mjs'), SLOW);
  fs.writeFileSync(path.join(root, 'engine', 'm.mjs'), 'export const v = 1;\n');
  fs.writeFileSync(count, '');
  const starts = () => fs.readFileSync(count, 'utf8').split('\n').filter(Boolean).length;
  const me = Math.round(performance.timeOrigin);
  const go = (run, o = {}) => runCached('tests/a.test.mjs', { ix: repoIndex(root), dir, run, childEnv: { COUNT_FILE: count }, pollMs: 100, alive: () => true, start: () => me, ...o });
  return { root, dir, starts, go };
}

/** the root runCached made for the test file that made own, t-XXXXXX in Norn's folder: what a row may remove itself, and nothing else */
const rootOf = own => { const n = path.relative(scratchRoot(), own).split(path.sep)[0]; assert.match(n, /^t-/, own); return path.join(scratchRoot(), n); };

test('two runs at once on the same test and content: one node process, the second waits for its result; a third run reuses it', async () => {
  const w = world(), said = [];
  const [a, b] = await Promise.all([w.go('RUN-1'), w.go('RUN-2', { say: l => said.push(l) })]);
  assert.equal(w.starts(), 1, 'one node process ran the file');
  assert.deepEqual([a.how, a.ok, a.by], ['ran', true, 'RUN-1']);
  assert.deepEqual([b.how, b.ok, b.by], ['waited', true, 'RUN-1']);
  assert.equal(a.key, b.key);
  assert.equal(a.counts?.pass, 1);
  assert.match(said.join('\n'), /tests\/a\.test\.mjs: already running in RUN-1 on the same content .* waiting for its result instead of a second copy/);
  const c = await w.go('RUN-3');
  assert.deepEqual([c.how, c.ok, c.by, w.starts()], ['reused', true, 'RUN-1', 1]);
  assert.ok(c.saved_ms > 1000, `a reuse spares the file's run time (${c.saved_ms} ms)`);
  const log = cacheLog(w.dir);
  assert.deepEqual(log.map(r => [r.run, r.how, r.ok]), [['RUN-1', 'ran', true], ['RUN-2', 'waited', true], ['RUN-3', 'reused', true]]);
  assert.ok(log.every(r => r.key === a.key && r.file === 'tests/a.test.mjs'));
  assert.equal(fs.readdirSync(w.dir).filter(n => n.endsWith('.lock')).length, 0, 'the lock is freed');
});

test('a test file has its temp folder inside its root, with the job helper in it: nothing stays, whether it is killed or not; a process it left behind in there costs no verdict', async () => {
  const w = world(), at = path.join(w.root, 'at.json'), file = body => fs.writeFileSync(path.join(w.root, 'tests', 'a.test.mjs'), `import test from 'node:test'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
test('t', () => { const tmp = process.env.TMPDIR, own = fs.mkdtempSync(path.join(tmp, 'own-')), home = path.join(tmp, fs.readdirSync(tmp).find(n => n.startsWith('norn')) ?? 'none'), say = o => fs.writeFileSync(process.env.COUNT_FILE, JSON.stringify({ own, scratch: process.env.NORN_SCRATCH ?? null, helper: fs.existsSync(home) && fs.readdirSync(home).some(n => n.startsWith('meta-jobguard-')), ...o }));
  ${body} });\n`), saw = () => JSON.parse(fs.readFileSync(at, 'utf8')), go = () => w.go('RUN-1', { childEnv: { COUNT_FILE: at }, env: { ...process.env, NORN_SCRATCH: path.join(w.root, 'elsewhere'), NORN_KEEP_TMP: undefined } });
  file(`say(); process.kill(process.pid, 'SIGKILL');`);
  const dead = await go(), d = saw(); assert.deepEqual([dead.ok, d.scratch, d.helper, fs.existsSync(d.own)], [false, null, process.platform === 'win32', false]); assert.equal(fs.existsSync(path.dirname(d.own)), false, 'its root is gone');
  file(`const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { cwd: own, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); say({ pid: c.pid });`);
  const green = await go(), g = saw(); try { assert.deepEqual([green.ok, green.how, fs.existsSync(g.own)], [true, 'ran', process.platform === 'win32'], green.tail); } finally { process.kill(g.pid); fs.rmSync(rootOf(g.own), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
});

test('NORN_KEEP_TMP=1 keeps the folders of a red test, also in a file that ends with cleanTmp; without it none stays', async () => {
  const w = world(), at = path.join(w.root, 'at.txt');
  fs.writeFileSync(path.join(w.root, 'tests', 'a.test.mjs'), `import test from 'node:test'; import fs from 'node:fs'; import { mkTmp, cleanTmp } from '${new URL('./helpers/tmp.mjs', import.meta.url)}';
test.after(cleanTmp); test('red', () => { const own = mkTmp('own-'); fs.writeFileSync(process.env.COUNT_FILE, own); throw new Error('look into it'); });\n`);
  for (const keep of ['1', undefined]) {
    fs.writeFileSync(at, ''); const r = await w.go('RUN-1', { childEnv: { COUNT_FILE: at }, env: { ...process.env, NORN_KEEP_TMP: keep } }), own = fs.readFileSync(at, 'utf8'), root = rootOf(own);
    try { assert.deepEqual([r.ok, fs.existsSync(path.join(own, '..', '..', 'reap.json')), fs.existsSync(root)], [false, !!keep, !!keep], r.tail); } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
  }
});

test('an edited import is a new key and runs again; a fail is never reused; a lock left by a dead run is taken over', async () => {
  const w = world();
  const k1 = keyOf('tests/a.test.mjs', repoIndex(w.root)).key;
  assert.equal(keyOf('tests/a.test.mjs', repoIndex(w.root)).key, k1, 'the key is stable');
  assert.ok(keyOf('tests/a.test.mjs', repoIndex(w.root)).deps >= 2, 'the test and the module it imports');
  assert.notEqual(keyOf('tests/a.test.mjs', repoIndex(w.root), 'browser').key, k1, 'extra (the browser mode) is part of the key');
  fs.writeFileSync(path.join(w.root, 'engine', 'm.mjs'), 'export const v = 2;\n');
  assert.notEqual(keyOf('tests/a.test.mjs', repoIndex(w.root)).key, k1);
  const kRun = () => keyOf('tests/a.test.mjs', repoIndex(w.root), '\0').key;   // runCached's extra: the browser mode \0 the node flags
  const k2 = kRun();
  const r1 = await w.go('RUN-1');
  assert.deepEqual([r1.how, r1.ok, r1.key], ['ran', false, k2]);
  assert.match(r1.tail, /strictly equal/, 'a red carries its output tail');
  assert.deepEqual(r1.red, ['slow'], 'a red names its red rows');
  assert.equal(freshPass(w.dir, k2), null);
  const r2 = await w.go('RUN-2');
  assert.deepEqual([r2.how, r2.ok, w.starts()], ['ran', false, 2], 'the fail ran again');
  // back to the passing content, with a lock a dead run left behind
  fs.writeFileSync(path.join(w.root, 'engine', 'm.mjs'), 'export const v = 1;\n');
  const k3 = kRun();
  fs.writeFileSync(path.join(w.dir, `${k3}.lock`), JSON.stringify({ pid: 999999, started: 1, run: 'RUN-dead', file: 'tests/a.test.mjs', at: '2026-11-20T00:00:00Z' }));
  const r3 = await w.go('RUN-3', { alive: () => false });
  assert.deepEqual([r3.how, r3.ok, r3.key, w.starts()], ['ran', true, k3, 3]);
  assert.equal(fs.existsSync(path.join(w.dir, `${k3}.lock`)), false);
  assert.deepEqual(cacheLog(w.dir).map(r => r.how), ['ran', 'ran', 'ran']);
});

// RM-35 page-row: `norn tests run --page` runs a page file with its browser rows on - its own key, so a pass with them skipped is never taken for it
test('`runCached` with the page mark writes `page: true` in its log row; a pass under `browser:skip` is not reused for it', async () => {
  const w = world(), skip = await w.go('RUN-1', { extra: 'browser:skip' });
  assert.deepEqual([skip.how, skip.ok], ['ran', true]);
  const pg = await w.go('RUN-2', { page: true });
  assert.deepEqual([pg.how, pg.ok, w.starts()], ['ran', true, 2], 'the skipped pass is not reused: the file ran again');
  assert.notEqual(pg.key, skip.key);
  assert.deepEqual(cacheLog(w.dir).map(r => [r.run, r.page ?? null]), [['RUN-1', null], ['RUN-2', true]], 'only the page row carries the mark');
  assert.equal((await w.go('RUN-3', { page: true })).how, 'reused', 'a page pass on the same content is reused for a page run');
  assert.equal(cacheLog(w.dir).at(-1).page, true, 'a reused page row is a page row too');
});

// SPEC dash-owner-1123 s.1.1 / T3: per-case times ride a second reporter that runNode adds itself - the key is still keyOf(file, extra \0 node flags)
test('runCached records per-case times: the result json and cases.jsonl get one row per case; a reuse adds none; the key is unchanged', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.root, 'tests', 'a.test.mjs'), `import test from 'node:test';
test('casecheck: fast', () => {});
test('casecheck: busy 30 ms', () => { const t = Date.now(); while (Date.now() - t < 30); });
`);
  const r1 = await w.go('RUN-1', { env: { ...process.env, META_RUN_STATE: path.join(w.root, 'st', 'kestrel') } });
  assert.deepEqual([r1.how, r1.ok, r1.counts?.pass], ['ran', true, 2]);
  assert.equal(r1.key, keyOf('tests/a.test.mjs', repoIndex(w.root), '\0').key, 'the reporter arguments are not part of the key');
  const res = freshPass(w.dir, r1.key);
  assert.deepEqual(res.cases.map(c => [c.id, c.line, c.ok]), [['tests/a.test.mjs::casecheck: fast', 2, true], ['tests/a.test.mjs::casecheck: busy 30 ms', 3, true]]);
  assert.ok(res.cases[1].ms >= 29, `the busy case took its 30 ms (${res.cases[1].ms})`);
  const rows = caseLog(w.dir);
  assert.deepEqual(rows.map(r => [r.run, r.state, r.file, r.id, r.ok]), [['RUN-1', 'kestrel', 'tests/a.test.mjs', 'tests/a.test.mjs::casecheck: fast', true], ['RUN-1', 'kestrel', 'tests/a.test.mjs', 'tests/a.test.mjs::casecheck: busy 30 ms', true]]);
  assert.equal((await w.go('RUN-2')).how, 'reused');
  assert.equal(caseLog(w.dir).length, 2, 'a reused file did not run: no row');
});

// test-rerun-log S2: a red names its rows where the file ends (a worker piping `norn tests run` through `tail` lost them in the 8 KB tail)
test('a red names its leaf rows: a parent that is red by its subtest is left out; a pass carries no `red`', async () => {
  const w = world(), file = path.join(w.root, 'tests', 'a.test.mjs');
  fs.writeFileSync(file, `import test from 'node:test';
import assert from 'node:assert/strict';
test('outer', async t => { await t.test('inner a', () => {}); await t.test('inner b', () => { assert.equal(1, 2); }); });
test('flat', () => { assert.equal(1, 2); });
`);
  const r1 = await w.go('RUN-1');
  assert.deepEqual([r1.ok, r1.red], [false, ['outer::inner b', 'flat']]);
  fs.writeFileSync(file, `import test from 'node:test';
test('outer', async t => { await t.test('inner a', () => {}); });
`);
  const r2 = await w.go('RUN-2');
  assert.equal(r2.ok, true);
  assert.equal('red' in r2, false, 'a pass carries no red');
});

test('`redLines`: one line per red row in the KNOWN-REDS form, `+n more` past the cap, a red file with no row named, none for a pass', async () => {
  const { redLines } = await import('../engine/lib/testcache.mjs');
  assert.deepEqual(redLines([{ file: 'tests/a.test.mjs', ok: false, red: ['x', 'y::z'] }, { file: 'tests/b.test.mjs', ok: true }, { file: 'tests/c.test.mjs', ok: false, red: [] }]), [
    'red: tests/a.test.mjs :: x', 'red: tests/a.test.mjs :: y::z', 'red: tests/c.test.mjs :: no row named (it ended before a row did: read its output above)']);
  const many = Array.from({ length: 12 }, (_, i) => `r${i}`), ls = redLines([{ file: 'tests/m.test.mjs', ok: false, red: many }], 10);
  assert.deepEqual(ls, [...many.slice(0, 10).map(n => `red: tests/m.test.mjs :: ${n}`), 'red: tests/m.test.mjs :: +2 more']);
});

test('caseIds: subtests end before their parent; each gets its title path', () => {
  const rows = [{ name: 'one', nesting: 0, line: 2, ms: 1, ok: true }, { name: 'deep', nesting: 2, line: 4, ms: 1, ok: false }, { name: 'two', nesting: 1, line: 3, ms: 1, ok: true },
    { name: 'three', nesting: 1, line: 5, ms: 1, ok: true }, { name: 'outer', nesting: 0, line: 3, ms: 3, ok: false }];
  assert.deepEqual(caseIds('tests/a.test.mjs', rows).map(c => c.id.split('::').slice(1).join('::')), ['one', 'outer::two::deep', 'outer::two', 'outer::three', 'outer']);
});

// task-NORN-TEST-READS (DEC-a-648): a test that reads a non-JS repo file with fs declares it in its leading comment, `// reads: <globs>`;
// a pass made on main's pr.yml was reused in a worktree whose pr.yml had changed (the file was in no key). Here: in a folder that is no
// git repo (the walk), the declared files are in the key; an undeclared read is not - that is the contract.
const READER = `// reads a workflow: its header declares it
// reads: .github/workflows/*.yml
import test from 'node:test';
import fs from 'node:fs';
test('yml', () => { fs.appendFileSync(process.env.COUNT_FILE, 'x\\n'); fs.readFileSync('.github/workflows/pr.yml', 'utf8'); });
`;
test('readsOf: only the leading comment block counts; several reads lines add up, split on commas, backslashes made forward', () => {
  assert.deepEqual(readsOf('#!/usr/bin/env node\n// x\n// reads: a/*.yml, b\\c.md\n\n// reads: d/**\nimport x from "y";\n// reads: late.md\n'), ['a/*.yml', 'b/c.md', 'd/**']);
  assert.deepEqual(readsOf('import x from "y";\n// reads: late.md\n'), [], 'a reads line after the first code line is no header');
  assert.deepEqual([readsMatch(['.github/workflows/*.yml'], '.github/workflows/pr.yml'), readsMatch(['.github/workflows/*.yml'], '.github/workflows/sub/x.yml'), readsMatch(['**'], 'a/b/c.md')], [true, false, true]);
});
test('a // reads: header puts the matched files in the key: changed, added or deleted -> a new key; an unmatched file or an undeclared read changes nothing; a pass is not reused past a changed yml', async () => {
  const w = world(), wf = f => path.join(w.root, '.github', 'workflows', f), k = (f = 'tests/r.test.mjs') => keyOf(f, repoIndex(w.root)).key;
  fs.mkdirSync(path.dirname(wf('x')), { recursive: true }); fs.writeFileSync(wf('pr.yml'), 'on: pull_request\n');
  fs.writeFileSync(path.join(w.root, 'tests', 'r.test.mjs'), READER); fs.writeFileSync(path.join(w.root, 'tests', 'u.test.mjs'), READER.split('\n').slice(2).join('\n'));
  fs.mkdirSync(path.join(w.root, 'state', 'wt', '.github', 'workflows'), { recursive: true });
  const k0 = k(), u0 = k('tests/u.test.mjs');
  assert.equal(k(), k0, 'the key is stable');
  fs.writeFileSync(wf('pr.yml'), 'on: push\n'); const k1 = k();
  assert.notEqual(k1, k0, 'a matched file changed');
  fs.writeFileSync(wf('nightly.yml'), 'on: schedule\n'); const k2 = k();
  assert.notEqual(k2, k1, 'a matched file added');
  fs.writeFileSync(wf('notes.md'), 'x\n'); fs.writeFileSync(path.join(w.root, 'state', 'wt', '.github', 'workflows', 'pr.yml'), 'x\n');
  assert.equal(k(), k2, 'an unmatched file (and anything under state/) changes nothing');
  fs.rmSync(wf('nightly.yml')); assert.notEqual(k(), k2, 'a matched file deleted');
  assert.equal(k('tests/u.test.mjs'), u0, 'the same test WITHOUT the header keeps its key: an undeclared read is in no key');
  const go = run => runCached('tests/r.test.mjs', { ix: repoIndex(w.root), dir: w.dir, run, childEnv: { COUNT_FILE: path.join(w.root, '..', 'count.txt') }, pollMs: 100 });
  assert.deepEqual([(await go('RUN-1')).how, (await go('RUN-2')).how, w.starts()], ['ran', 'reused', 1]);
  fs.writeFileSync(wf('pr.yml'), 'on: [push, pull_request]\n');
  const r3 = await go('RUN-3');
  assert.deepEqual([r3.how, r3.ok, w.starts()], ['ran', true, 2], 'the yml changed: it runs, it is not reused');
});
// S2: in a git repo the files git lists are the set as listed - a vendored file this repo tracks (engine/dash/vendor/) is in a `**`
// key (lint and layout read every tracked file); git's ignore rules decide the rest; only the top-level state/ is dropped either way.
test('in a git repo a `**` reads key sees a vendor/ file git lists; a git-ignored file and the top-level state/ (ignored or not) change nothing', () => {
  const w = world(), put = (rel, t) => { fs.mkdirSync(path.dirname(path.join(w.root, rel)), { recursive: true }); fs.writeFileSync(path.join(w.root, rel), t); };
  execFileSync('git', ['init', '-q'], { cwd: w.root, stdio: 'ignore', windowsHide: true });
  put('tests/all.test.mjs', "// reads: **\nimport test from 'node:test';\ntest('all', () => {});\n");
  put('engine/dash/vendor/x.js', 'export const x = 1;\n'); put('ignored/y.txt', 'y\n'); put('state/wt/z.md', 'z\n');
  const k = () => keyOf('tests/all.test.mjs', repoIndex(w.root)).key;
  for (const ignore of ['ignored/\nstate/\n', 'ignored/\n']) {
    put('.gitignore', ignore); const k0 = k();
    put('engine/dash/vendor/x.js', `export const x = ${ignore.length};\n`); const k1 = k();
    assert.notEqual(k1, k0, 'a file under vendor/ that git lists changed: a new key');
    put('ignored/y.txt', ignore); assert.equal(k(), k1, 'a git-ignored file changes nothing');
    put('state/wt/z.md', ignore); assert.equal(k(), k1, `a file under the top-level state/ changes nothing (state/ ${ignore.includes('state') ? '' : 'NOT '}ignored)`);
  }
});

// task-NORN-TEST-RECORD (DEC-a-658): the key holds no data file ENGINE CODE reads for a test (an edited prompt left a stale pass reused).
// runCached loads engine/lib/readrec.mjs into the test process and its node children; the repo files they read and the folders they list
// are stored with their hashes beside the pass, which is reused only while none of them changed. The test file names none of them: a
// helper reads data/x.json, tries data/opt.json, lists data/; a node child reads data/child.txt and is killed once it has.
const REC_TEST = `import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { load } from '../engine/h.mjs';
test('rec', async () => {
  fs.appendFileSync(process.env.COUNT_FILE, 'x\\n'); load();
  const c = spawn(process.execPath, ['engine/kid.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => c.stdout.on('data', d => { if (String(d).includes('read')) r(); }));
  const gone = new Promise(r => c.on('exit', r)); c.kill('SIGKILL'); await gone;
});
`;
const REC_HELPER = `import { readFileSync, readdirSync } from 'node:fs';
export const load = () => {
  readFileSync('data/x.json', 'utf8'); readdirSync('data');
  try { readFileSync('data/opt.json'); } catch { /* optional */ }
  for (const f of ['state/s.txt', 'ign/i.txt', process.env.OUTSIDE]) readFileSync(f);
};
`;
const REC_KID = `import { readFile } from 'node:fs/promises';
await readFile('data/child.txt', 'utf8'); process.stdout.write('read\\n'); setInterval(() => {}, 1000);
`;
test('a pass records the repo files its test and node children read: reused while none changed, run again (and said) when one did', async () => {
  const d = mkTmp('meta-tcr-'), root = path.join(d, 'repo'), dir = path.join(d, 'cache'), count = path.join(d, 'count.txt'), outside = path.join(d, 'out.txt');
  const put = (rel, t) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), t); };
  put('tests/r.test.mjs', REC_TEST); put('engine/h.mjs', REC_HELPER); put('engine/kid.mjs', REC_KID); put('.gitignore', 'ign/\nstate/\n');
  put('data/x.json', '{"a":1}\n'); put('data/child.txt', 'c1\n'); put('state/s.txt', 's1\n'); put('ign/i.txt', 'i1\n');
  fs.writeFileSync(outside, 'o1\n'); fs.writeFileSync(count, '');
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore', windowsHide: true });
  const starts = () => fs.readFileSync(count, 'utf8').split('\n').filter(Boolean).length, said = [];
  const k0 = keyOf('tests/r.test.mjs', repoIndex(root), '\0').key;
  const go = async (run, why) => {
    const r = await runCached('tests/r.test.mjs', { ix: repoIndex(root), dir, run, childEnv: { COUNT_FILE: count, OUTSIDE: outside }, pollMs: 100, say: l => said.push(l) });
    assert.equal(r.ok, true, `${run}: ${r.tail}`);
    assert.equal(r.key, k0, `${run}: keyOf is the same (${why})`);
    assert.equal(keyOf('tests/r.test.mjs', repoIndex(root), '\0').key, k0);
    return r.how;
  };
  assert.deepEqual([await go('RUN-1', 'first'), await go('RUN-2', 'again'), starts()], ['ran', 'reused', 1]);
  const rec = freshPass(dir, k0).reads;
  assert.deepEqual(Object.keys(rec.files), ['data/child.txt', 'data/opt.json', 'data/x.json', 'engine/kid.mjs'],
    'the child script (named by path: in no key) is in; the test and its imports (in the key), state/, ignored and outside files are left out');
  assert.equal(rec.files['data/opt.json'], '<missing>');
  assert.deepEqual(Object.keys(rec.dirs), ['data']);
  put('data/x.json', '{"a":2}\n');
  assert.deepEqual([await go('RUN-3', 'x.json edited'), await go('RUN-4', 'again'), starts()], ['ran', 'reused', 2]);
  assert.match(said.join('\n'), /tests\/r\.test\.mjs: its pass of \S+ read data\/x\.json, changed since - running it again/);
  put('data/y.json', '{}\n');
  assert.deepEqual([await go('RUN-5', 'data/ listing'), starts()], ['ran', 3]);
  assert.match(said.at(-1), /read data, changed since/);
  put('data/child.txt', 'c2\n');
  assert.deepEqual([await go('RUN-6', 'the killed child read it'), starts()], ['ran', 4]);
  put('data/opt.json', '{}\n');
  assert.deepEqual([await go('RUN-7', 'the absent file made'), starts()], ['ran', 5]);
  put('state/s.txt', 's2\n'); put('ign/i.txt', 'i2\n'); fs.writeFileSync(outside, 'o2\n');
  assert.deepEqual([await go('RUN-8', 'state/, ignored, outside'), starts()], ['reused', 5]);
  // the old shape: a pass with no record of its reads is not reused
  const rf = path.join(dir, `${k0}.json`), old = JSON.parse(fs.readFileSync(rf, 'utf8')); delete old.reads; fs.writeFileSync(rf, JSON.stringify(old));
  assert.deepEqual([await go('RUN-9', 'a pass without reads'), starts()], ['ran', 6]);
  assert.ok(freshPass(dir, k0).reads, 'the new pass carries its record');
});

// task-NORN-TEST-RECORD-S2 (DEC-a-658): one `git ls-files` that failed once made repoFiles return the walk (no vendor/): foldReads dropped
// the vendored files a test read and stored that pass under its normal key. In a git repo the listing is git's or an Error, never the walk.
const gitFake = fails => { const calls = []; return { calls, git: (file, args) => { calls.push(args); return calls.length <= fails ? { status: 128, stdout: '', stderr: 'fatal: index.lock busy\nmore\n', error: null } : { status: 0, stdout: 'engine/dash/vendor/x.js\0tests/a.test.mjs\0', stderr: '' }; } }; };
test('in a git repo the file listing is git\'s or an Error after 3 tries, never the walk; a folder with no .git above it is walked', () => {
  const w = world();
  execFileSync('git', ['init', '-q'], { cwd: w.root, stdio: 'ignore', windowsHide: true });
  const bad = gitFake(99);
  assert.throws(() => repoIndex(w.root, { git: bad.git }).files(), e => e.message.includes(w.root) && /\b128\b/.test(e.message) && /index\.lock busy/.test(e.message) && /3/.test(e.message));
  assert.equal(bad.calls.length, 3, 'git ls-files was tried 3 times');
  const once = gitFake(1);
  assert.deepEqual(repoIndex(w.root, { git: once.git }).files(), ['engine/dash/vendor/x.js', 'tests/a.test.mjs'], 'git\'s list after one failed try');
  assert.equal(once.calls.length, 2);
  const plain = world(), none = gitFake(99);
  assert.deepEqual(repoIndex(plain.root, { git: none.git }).files(), ['engine/m.mjs', 'tests/a.test.mjs'], 'no .git above: the walk');
});
test('runCached stores no result when the listing fails: the Error passes through', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.root, 'tests', 'a.test.mjs'), "import test from 'node:test';\ntest('ok', () => {});\n");
  execFileSync('git', ['init', '-q'], { cwd: w.root, stdio: 'ignore', windowsHide: true });
  await assert.rejects(runCached('tests/a.test.mjs', { ix: repoIndex(w.root, { git: gitFake(99).git }), dir: w.dir, run: 'RUN-1', pollMs: 100 }), /git ls-files/);
  assert.deepEqual(fs.readdirSync(w.dir).filter(n => n.endsWith('.json') || n.endsWith('.lock')), [], 'no result, no lock left');
});

// NORN-IMPACT-READS: recordedReads - per test file its newest fresh stored pass with a record; a stale pass, a fail and a pass of a test
// not in the list give nothing; a recorded <missing> path is no read
test('recordedReads: the newest fresh pass per listed test file; stale, failed and gone-test passes are left out', async () => {
  const { recordedReads, RESULT_TTL_MS } = await import('../engine/lib/testcache.mjs');
  const dir = mkTmp('meta-tc-rec-'), now = Date.parse('2026-11-26T12:00:00Z'), at = ms => new Date(now - ms).toISOString();
  const put = (k, r) => fs.writeFileSync(path.join(dir, `${k.repeat(40)}.json`), JSON.stringify(r));
  put('a', { ok: true, at: at(3600e3), file: 'tests/a.test.mjs', reads: { files: { 'docs/old.md': 'h' }, dirs: {} } });
  put('b', { ok: true, at: at(60e3), file: 'tests/a.test.mjs', reads: { files: { 'docs/p.md': 'h', 'docs/gone.md': '<missing>' }, dirs: {} } });
  put('c', { ok: true, at: at(RESULT_TTL_MS + 1), file: 'tests/b.test.mjs', reads: { files: { 'docs/p.md': 'h' }, dirs: {} } });
  put('d', { ok: false, at: at(60e3), file: 'tests/c.test.mjs', reads: { files: { 'docs/p.md': 'h' }, dirs: {} } });
  put('e', { ok: true, at: at(60e3), file: 'tests/gone.test.mjs', reads: { files: { 'docs/p.md': 'h' }, dirs: {} } });
  put('f', { ok: true, at: at(60e3), file: 'tests/d.test.mjs' });
  assert.deepEqual(recordedReads(dir, ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs'], now), { 'tests/a.test.mjs': { key: 'b'.repeat(40), at: at(60e3), files: ['docs/p.md'] } });
  assert.deepEqual(recordedReads(path.join(dir, 'none'), ['tests/a.test.mjs'], now), {}, 'no cache folder: nothing');
});

// W9A (PLAN-W9 3.2): a folder-loaded module is in no import line, so without its loader's `// loads:` header a pass cached before a change
// of it would be reused after (PR #332's fault). The fixture's loader says `// loads: lib/parts/*.mjs`; lib/parts/a.mjs imports lib/dep.mjs.
test('// loads: the key of a test that imports a loader changes with a folder-loaded module and with what that module imports', () => {
  const root = path.join(mkTmp('meta-tc-loads-'), 'repo'), put = (rel, t) => fs.appendFileSync(path.join(root, rel), t);
  fs.cpSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ci-suite-loads'), root, { recursive: true });
  const k = () => keyOf('tests/uses.test.mjs', repoIndex(root)).key, other = () => keyOf('tests/other.test.mjs', repoIndex(root)).key;
  const k0 = k(), o0 = other();
  assert.equal(k(), k0, 'the key is stable');
  put('lib/parts/a.mjs', '// changed\n'); const k1 = k();
  assert.notEqual(k1, k0, 'a folder-loaded module changed');
  put('lib/dep.mjs', '// changed\n'); const k2 = k();
  assert.notEqual(k2, k1, 'a module the loaded one imports changed');
  fs.writeFileSync(path.join(root, 'lib', 'parts', 'c.mjs'), 'export const part = 3;\n');
  assert.notEqual(k(), k2, 'a module added to the folder');
  assert.equal(other(), o0, 'a test that does not import the loader keeps its key');
});

// RM-b-114 B1: a backup or scan program held log.jsonl / cases.jsonl open without sharing writes and `norn tests run` died with EBUSY mid-batch.
// A held append waits in memory and is written in front of the next one; endLogs gives each held file one last try, then one stderr line.
const held = (code, n = Infinity) => { let k = 0; return (f, t) => { if (k++ < n) throw Object.assign(new Error(code), { code }); fs.appendFileSync(f, t); }; };
test('B1 (a) a held append (EBUSY) does not throw: its text is written in front of the next append, in order, once each', () => {
  const f = path.join(mkTmp('meta-tc-b1-'), 'log.jsonl'), waits = [], append = held('EBUSY', 3), pause = ms => waits.push(ms);
  tc.appendLog(f, 'a\n', { append, pause });
  assert.equal(fs.existsSync(f), false, 'held for all 3 tries: nothing written yet');
  assert.ok(waits.length === 2 && waits.reduce((a, b) => a + b, 0) <= 150, `3 tries in at most 150 ms (${waits})`);
  tc.appendLog(f, 'b\n', { append, pause });
  assert.equal(fs.readFileSync(f, 'utf8'), 'a\nb\n');
  tc.endLogs({ warn: l => assert.fail(l) });
});
test('B1 (b) EPERM and EACCES are held the same way; ENOSPC is thrown', () => {
  const d = mkTmp('meta-tc-b1-'), pause = () => {};
  for (const code of ['EPERM', 'EACCES']) { const f = path.join(d, `${code}.jsonl`), append = held(code, 3); tc.appendLog(f, 'a\n', { append, pause }); tc.appendLog(f, 'b\n', { append, pause }); assert.equal(fs.readFileSync(f, 'utf8'), 'a\nb\n', code); }
  assert.throws(() => tc.appendLog(path.join(d, 'full.jsonl'), 'a\n', { append: held('ENOSPC'), pause }), { code: 'ENOSPC' });
  tc.endLogs({ warn: l => assert.fail(l) });
});
test('B1 (c) the last try with the file still held: one stderr line with the row count; a second call prints nothing more', () => {
  const f = path.join(mkTmp('meta-tc-b1-'), 'log.jsonl'), lines = [], warn = l => lines.push(l), append = held('EBUSY'), pause = () => {};
  tc.appendLog(f, '{"a":1}\n', { append, pause }); tc.appendLog(f, '{"a":2}\n', { append, pause });
  tc.endLogs({ append, warn });
  assert.deepEqual(lines, ['test cache: 2 time row(s) not recorded: log.jsonl is held by another program (EBUSY).']);
  tc.endLogs({ append, warn });
  assert.equal(lines.length, 1);
});
test('B1 (d) runCached over two passing files with every log append held: both ok, both result files, nothing thrown', async () => {
  const w = world(), append = held('EBUSY'), lines = [];
  fs.writeFileSync(path.join(w.root, 'tests', 'b.test.mjs'), `import test from 'node:test';\ntest('b', () => {});\n`);
  const a = await w.go('RUN-1', { append, pause: () => {} }), b = await runCached('tests/b.test.mjs', { ix: repoIndex(w.root), dir: w.dir, run: 'RUN-1', append, pause: () => {} });
  assert.deepEqual([a.ok, b.ok], [true, true]);
  assert.ok(freshPass(w.dir, a.key) && freshPass(w.dir, b.key), 'both result files');
  tc.endLogs({ append, warn: l => lines.push(l) });
  assert.deepEqual(lines, ['test cache: 2 time row(s) not recorded: cases.jsonl is held by another program (EBUSY).', 'test cache: 2 time row(s) not recorded: log.jsonl is held by another program (EBUSY).']);
});
const oldLog = (firstDays, now) => { const dir = mkTmp('meta-tc-b1p-'), at = d => new Date(now - d * 86400e3).toISOString(), pad = 'x'.repeat(1000);
  const rows = [{ at: at(firstDays), n: 0, pad }, ...Array.from({ length: 300 }, (_, i) => ({ at: at(1), n: i + 1, pad }))];
  fs.writeFileSync(path.join(dir, 'log.jsonl'), rows.map(r => JSON.stringify(r) + '\n').join('')); return dir; };
test('B1 (e) prune rewrites a log past its floor only when its first row is past LOG_DAYS + 1 days, through a temp file', () => {
  const now = Date.parse('2026-12-12T12:00:00Z'), young = oldLog(7.5, now), before = fs.readFileSync(path.join(young, 'log.jsonl'));
  tc.prune(young, now);
  assert.ok(fs.readFileSync(path.join(young, 'log.jsonl')).equals(before), 'first row 7.5 days old: no rewrite');
  const old = oldLog(9, now);
  tc.prune(old, now);
  assert.deepEqual(cacheLog(old).map(r => r.n), Array.from({ length: 300 }, (_, i) => i + 1), 'the 9-day row gone, the young ones in order');
  assert.deepEqual(fs.readdirSync(old), ['log.jsonl'], 'no temp file left');
});
test('prune: the lock a killed run left in the cache goes after a day, a younger one and any other file stay', () => {
  const dir = mkTmp('meta-tc-lock-'), now = Date.now(), at = (n, days) => { const f = path.join(dir, n), t = new Date(now - days * 86400e3); fs.writeFileSync(f, '{}'); fs.utimesSync(f, t, t); return n; };
  at(`${'a'.repeat(40)}.lock`, 2); const stay = [at(`${'b'.repeat(40)}.lock`, 0.5), at('other.lock', 9)];
  tc.prune(dir, now); assert.deepEqual(fs.readdirSync(dir).sort(), stay.sort());
});
test('B1 (f) prune with the rename held (EBUSY): no throw, the log whole, no temp file left', () => {
  const now = Date.parse('2026-12-12T12:00:00Z'), dir = oldLog(9, now), before = fs.readFileSync(path.join(dir, 'log.jsonl')), rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
  try { tc.prune(dir, now); } finally { fs.renameSync = rename; }
  assert.ok(fs.readFileSync(path.join(dir, 'log.jsonl')).equals(before));
  assert.deepEqual(fs.readdirSync(dir), ['log.jsonl']);
});
test('B1 (g) two appends with nothing held: two lines in order, no warning at the end', () => {
  const f = path.join(mkTmp('meta-tc-b1-'), 'cases.jsonl');
  tc.appendLog(f, '1\n'); tc.appendLog(f, '2\n');
  assert.equal(fs.readFileSync(f, 'utf8'), '1\n2\n');
  tc.endLogs({ warn: l => assert.fail(l) });
});
