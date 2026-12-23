// The clean-up's steps over what Norn makes again and what a killed process left (engine/lib/cleanstores.mjs): the code graph's store, the Rust builds, the checkers'
// installs, the temp folder, half-written files, the logs, git's own housekeeping. The engine, the temp folder and the process list are the test's own: a pass in a
// test never sees this machine's.
// reads: tools/lint/package-lock.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { STEPS, PASS_MS, cleanPass, tickClean, cleanEnd, removals } from '../engine/lib/clean.mjs';
import { KEEP } from '../engine/lib/cleanstores.mjs';
import { CODE_STORE_SCHEMA, binOf, storeOf } from '../engine/lib/rustbin.mjs';
import { rustDir } from '../engine/lib/codeuse.mjs';
import { TOOL_SETS, lockHash } from '../engine/lib/slop/toolset.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { noHousekeeping } from '../engine/lib/bounded.mjs';
import { mkScratch, makeRunTemp } from '../engine/lib/scratch.mjs';
import { realPath } from '../engine/lib/config.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';

const H = 3600e3, DAY = 24 * H, T0 = Date.now(), has = fs.existsSync, fwd = p => p.split(path.sep).join('/');
const stamp = (f, days) => { const t = new Date(T0 - days * DAY); fs.utimesSync(f, t, t); };
const put = (f, days = 0, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); stamp(f, days); return f; };
// a folder with one file, all of it that old
const dir = (d, days, file = 'f') => { put(path.join(d, file), days); for (let x = path.dirname(path.join(d, file)); x.length >= d.length; x = path.dirname(x)) stamp(x, days); return d; };
function world() {
  const S = mkTmp('clean-stores-', 'proj'), root = path.dirname(S), base = path.dirname(root), repo = path.join(base, 'repo');
  const p = { name: 'proj', state: S, root: fwd(repo), policy: {} };
  // one step's pass, on the test's clock -> { "<path below base>": note }
  const pass = (step, machine, o = {}) => {
    const r = cleanPass(p, { only: [step], ...(machine ? { machine } : {}), now: () => T0, by: 'tick', ...o });
    assert.deepEqual(r.errors, []);
    return Object.fromEntries(r.rows.map(x => [fwd(path.relative(base, x.path)), x.why ?? x.note]));
  };
  return { S, root, base, repo, p, pass };
}

test('the code graph: a folder of an older format goes whole, a snapshot past the newest 40 unless something names it, a fact only when no kept snapshot holds its file, in the root or in the repository deliverables.repo names', () => {
  const f = world(), v = `v${CODE_STORE_SCHEMA}`, second = path.join(f.base, 'second'), store = path.join(f.S, 'code', 'graph'), stores = [store, ...[f.repo, second].map(r => path.join(r, '.git', 'norn', 'code', 'graph'))];
  fastRepo(f.repo, [1, 2, 3].map(n => ({ ref: 'main', msg: `c${n}`, files: { 'a.mjs': `${n}\n`, 'b.mjs': 'b\n' }, ...(n > 1 ? { from: n - 2 } : {}) })), { autocrlf: false });
  fastRepo(second, [{ ref: 'main', msg: 'c1', files: { 's.mjs': 's\n' } }], { autocrlf: false }); f.p.deliverables = { repo: fwd(second) };   // the slop check indexes it into the same store
  const rev = (x, repo = f.repo) => { const r = spawnSync('git', ['-C', repo, 'rev-parse', x], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const tree = c => rev(`${c}^{tree}`), snap = (id, days) => put(path.join(store, 'trees', v, `${id}.json`), days), fact = (id, days) => put(path.join(store, 'blobs', v, 'js', id.slice(0, 2), `${id}.json`), days);
  const [one, two, three] = ['main~2', 'main~1', 'main'], hex = n => String(n).padStart(40, 'e');
  put(path.join(store, 'HEAD'), 0, rev(two) + '\n'); put(path.join(store, 'commits.json'), 0, JSON.stringify([{ commit: rev(two), tree: tree(two) }]));
  const s = { one: snap(tree(one), 30), two: snap(tree(two), 30), three: snap(tree(three), 0), second: snap(rev('main^{tree}', second), 0) }, others = Array.from({ length: KEEP.trees - 2 }, (_, i) => snap(hex(i), 5));
  const b = { one: fact(rev(`${one}:a.mjs`), 30), two: fact(rev(`${two}:a.mjs`), 30), three: fact(rev(`${three}:a.mjs`), 30), both: fact(rev('main:b.mjs'), 30), second: fact(rev('main:s.mjs', second), 30), lost: fact(hex(90), 30), new: fact(hex(91), 1) };
  for (const d of stores) for (const k of ['trees', 'blobs']) { put(path.join(d, k, `v${CODE_STORE_SCHEMA - 1}`, 'js', 'x.json')); put(path.join(d, k, `v${CODE_STORE_SCHEMA + 1}`, 'x.json')); }
  const old = d => `${fwd(path.relative(f.base, d))}/v${CODE_STORE_SCHEMA - 1}`, was = `format v${CODE_STORE_SCHEMA - 1}: this engine reads ${v}`, g = 'state/proj/code/graph', real = makeGit();
  const goes = { ...Object.fromEntries(stores.flatMap(d => ['trees', 'blobs'].map(k => [old(path.join(d, k)), was]))), [`${g}/trees/${v}`]: `snapshots past the newest ${KEEP.trees}: 1` };
  for (const dumb of [f.repo, second]) assert.deepEqual(f.pass('graph', {}, { git: (repo, ...a) => (fwd(repo) === fwd(dumb) ? null : real(repo, ...a)) }), goes, 'a repository gives no answer: every fact stays');
  assert.deepEqual(f.pass('graph'), { ...goes, [`${g}/blobs/${v}`]: 'facts of files no kept snapshot holds: 2' });
  assert.ok(has(s.one) && has(b.lost), 'a look changes nothing');
  f.pass('graph', {}, { apply: true });
  assert.deepEqual([has(s.one), has(s.two), has(s.three), has(s.second), others.every(has)], [false, true, true, true, true], 'the store\'s HEAD names the second one');
  assert.deepEqual(Object.keys(b).filter(k => !has(b[k])), ['one', 'lost']);
  for (const d of stores) for (const k of ['trees', 'blobs']) assert.deepEqual([CODE_STORE_SCHEMA - 1, CODE_STORE_SCHEMA + 1].map(n => has(path.join(d, k, `v${n}`))), [false, true], 'a newer engine\'s format stays');
  assert.deepEqual(f.pass('graph'), {});
  // the project's root: a drive that is not plugged in gives no answer; a plain folder has no files to ask for, so the other repository decides alone
  f.p.root = fwd(path.join(f.base, 'plain')); assert.deepEqual(f.pass('graph'), {}, 'not there'); fs.mkdirSync(f.p.root);
  assert.deepEqual(f.pass('graph', {}, { apply: true }), { [`${g}/blobs/${v}`]: 'facts of files no kept snapshot holds: 3' }); assert.deepEqual(Object.keys(b).filter(k => has(b[k])), ['second', 'new']);
});

test('the Rust builds: one of norn-code goes 14 days after a newer one, never the engine\'s own nor one with counts nobody read; the hook\'s and the jobguard\'s stay for the runs that began with them; a build folder goes when nothing was built in it that long', () => {
  const f = world(), engine = path.join(f.base, 'norn', 'engine'), st = storeOf(engine), exe = process.platform === 'win32' ? '.exe' : '', name = (p, c, cov = '') => `norn-${p}-${c.repeat(12)}${cov}${exe}`;
  const bin = (n, days) => put(path.join(st, 'bin', n), days), bins = () => fs.readdirSync(path.join(st, 'bin')).sort();
  put(path.join(engine, 'code-rs', 'Cargo.toml'), 90, '[package]'); bin(path.basename(binOf('code', { src: path.join(engine, 'code-rs'), store: st })), 95);
  bin(name('code', 'a'), 20); bin(name('code', 'b'), 90); for (const p of ['hook', 'jobguard']) { bin(name(p, 'c'), 20); bin(name(p, 'd'), 90); }   // the newer one: 20 days old
  bin(name('code', '1', '-cov'), 20); bin(name('code', '2', '-cov'), 90); bin(name('code', '3', '-cov'), 95); put(path.join(rustDir(f.S, 'code'), `${'3'.repeat(12)}-7-8.profraw`)); put(path.join(st, 'bin', 'notes.txt'), 90);
  dir(path.join(st, 'target', 'code'), 15, 'release/deps/x.o'); dir(path.join(st, 'target', 'hook'), 15, 'release/deps/x.o'); put(path.join(st, 'target', 'hook', 'release', 'new.o'), 1); dir(path.join(engine, 'code-rs', 'target'), 40);
  assert.deepEqual(f.pass('builds'), {}, 'no engine named: nothing is looked at');
  const at = 'norn/.norn/rust', idle = n => `cargo's build folder, last used ${n} days ago`, old = [name('code', '2', '-cov'), name('code', 'b')], stay = bins().filter(n => !old.includes(n));
  assert.deepEqual(f.pass('builds', { engine }), { [`${at}/target/code`]: idle(15), 'norn/engine/code-rs/target': idle(40), [`${at}/bin`]: `builds of older sources, a newer one 14 days old or more: ${old.join(', ')}` });
  f.pass('builds', { engine }, { apply: true });
  assert.deepEqual(bins(), stay); assert.equal(stay.length, 9);
  assert.deepEqual([path.join(st, 'target', 'code'), path.join(st, 'target', 'hook'), path.join(engine, 'code-rs', 'target')].map(has), [false, true, false]);
});

test('the checkers\' installs: the one of another lock file goes after 14 days, the current one stays; what a killed check or install left in it goes after a day', () => {
  const f = world(), set = path.join(f.root, 'tools', 'lint'), cur = lockHash(fs.readFileSync(path.join(TOOL_SETS, 'lint', 'package-lock.json'))), at = n => path.join(set, n);
  dir(at('a'.repeat(12)), 20); dir(at('b'.repeat(12)), 3); dir(at(`${'c'.repeat(12)}.12-34`), 20); dir(at('kept-by-hand'), 90);
  dir(at(cur), 90, 'node_modules/x.js'); dir(path.join(at(cur), 'run-old'), 2); dir(path.join(at(cur), 'win32-x64.12-34'), 2); dir(path.join(at(cur), 'run-now'), 0); stamp(at(cur), 90);
  const goes = { [`state/tools/lint/${'a'.repeat(12)}`]: 'the install of another lock file', [`state/tools/lint/${'c'.repeat(12)}.12-34`]: 'the install of another lock file', 'state/tools/lint': 'folders of checks and installs that were killed: run-old, win32-x64.12-34' };
  assert.deepEqual(f.pass('tools'), goes);
  f.pass('tools', {}, { apply: true });
  assert.deepEqual(fs.readdirSync(set).sort(), ['b'.repeat(12), cur, 'kept-by-hand'].sort()); assert.deepEqual(fs.readdirSync(at(cur)).sort(), ['node_modules', 'run-now']);
});

test('Norn\'s temp folder: a folder the engine made there goes when nothing in it was written for a day, by name in the look and the log; one a process names and whatever somebody put there stay', () => {
  const f = world(), temp = path.join(f.base, 'tmp', 'norn'), at = n => path.join(temp, n); fs.mkdirSync(temp, { recursive: true });
  const made = path.basename(mkScratch('ci-', temp)), goes = [made, 'lane-fx--pqrstu', 'pr--ABCDEF', 't--123456'], stays = ['ci--used11', 'ci--new111', 'ci--deep11', 'pr-Ab12cD', 'wip-PR1234', 'side-check2', 'backup-221223', 'norn'];
  for (const n of [...goes, ...stays]) dir(at(n), n === 'ci--new111' ? 0 : 2);
  put(path.join(at('ci--deep11'), 'a', 'b', 'c', 'now.log'), 0); for (const d of ['a/b/c', 'a/b', 'a', '.']) stamp(path.join(at('ci--deep11'), d), 2);   // its writer names it in no command line
  put(at('kills.jsonl'), 9); put(at('home.index'), 9); put(at('claims-12-ab12cd34.index'), 2);
  const procs = () => [{ pid: 1, cmd: 'node C:\\TEMP~1\\norn\\ci--used11\\x.mjs' }, { pid: 2 }], says = `temp folders of processes that are gone: ${made}, claims-12-ab12cd34.index, lane-fx--pqrstu and 2 more`;
  assert.deepEqual(f.pass('temp'), {}, 'no temp folder named: nothing is looked at');
  const blind = cleanPass(f.p, { only: ['temp'], machine: { temp, procs: () => [] }, now: () => T0, apply: true, by: 'tick' }); assert.deepEqual([blind.rows, blind.errors, blind.ran], [[], ['temp: no list of the processes: nothing says which temp folders are in use'], []]);
  assert.deepEqual(f.pass('temp', { temp, procs }), { 'tmp/norn': says });
  f.pass('temp', { temp, procs }, { apply: true });
  assert.deepEqual(fs.readdirSync(temp).sort(), [...stays, 'kills.jsonl', 'home.index'].sort()); assert.equal(removals(f.S)[0].note, says);
});

test('the lanes\' temp folders of a state that is gone go 14 days after the last file in them; those of a state that is there, on a drive that is not or that nothing names stay, and so does one with a git worktree in it', () => {
  const f = world(), lanes = path.join(f.base, 'tmp', 'norn-lanes'), at = n => path.join(lanes, n), old = path.join(realPath(f.base), 'old', 'state');
  // as a run makes them, each in the place it has on a machine: a test's state holds its own
  const made = (n, state, days) => { const own = makeRunTemp({ state, lane: 'one', run: 'RUN-1' }); put(path.join(own, 'copy.bin')); fs.mkdirSync(lanes, { recursive: true }); fs.renameSync(path.dirname(own), at(n)); for (const x of ['one/copy.bin', 'one', 'state.path', '.']) stamp(path.join(at(n), x), days); };
  for (const [n, days] of [['moved-1', 20], ['late-1', 9], ['used-1', 20], ['tree-1', 20]]) made(n, path.join(old, n), days);
  made('here-1', f.S, 20); dir(at('by-hand'), 20); fs.rmSync(old, { recursive: true });
  dir(at('drive-1'), 20, 'one/copy.bin'); put(path.join(at('drive-1'), 'state.path'), 20, `${[...'QRSTUVWXYZ'].find(d => !has(`${d}:\\`))}:\\norn\\state\\proj`); stamp(at('drive-1'), 20);   // on a drive that is not there now
  put(path.join(at('moved-1'), 'one', 'clone', '.git', 'HEAD')); put(path.join(at('moved-1'), 'one', 'of-it', '.git'), 0, 'gitdir: ../clone/.git\n');   // a worktree of a clone that goes with it
  fastRepo(f.repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }]); assert.equal(spawnSync('git', ['-C', f.repo, 'worktree', 'add', '-q', '--detach', path.join(at('tree-1'), 'one', 'wt')], { windowsHide: true }).status, 0);
  for (const n of ['moved-1', 'tree-1']) { for (const x of fs.readdirSync(at(n), { recursive: true })) stamp(path.join(at(n), x), 20); stamp(at(n), 20); }
  const procs = () => [{ pid: 1, cmd: 'node C:\\TEMP~1\\norn-lanes\\used-1\\one\\serve.mjs' }], gone = n => `temp folders of lanes whose state is gone: ${fwd(path.join(old, n))}`;
  assert.deepEqual(f.pass('temp', { lanes, procs }), { 'tmp/norn-lanes/moved-1': gone('moved-1'), 'tmp/norn-lanes/tree-1': `${gone('tree-1')}, with a git worktree in one/wt` });
  f.pass('temp', { lanes, procs }, { apply: true }); assert.deepEqual(fs.readdirSync(lanes).sort(), ['by-hand', 'drive-1', 'here-1', 'late-1', 'tree-1', 'used-1']);
});

test('the CI logs the GitHub CLI keeps for good go after a week; a newer one and everything else in its folder stay', () => {
  const f = world(), gh = path.join(f.base, 'gh'), log = (n, days) => put(path.join(gh, `run-log-${n}-1789324241.zip`), days), old = [log(1, 8), log(2, 30)];
  const stay = [log(3, 6), put(path.join(gh, 'device-id'), 90), put(path.join(gh, 'run-log-4.zip'), 90), put(path.join(gh, '3d', 'run-log-5-6.zip'), 90)];
  assert.deepEqual([f.pass('ci-logs'), f.pass('ci-logs', { gh: path.join(f.base, 'none') })], [{}, {}], 'no folder named, or none there');
  assert.deepEqual(f.pass('ci-logs', { gh }), { gh: 'CI logs the GitHub CLI downloaded more than 7 days ago: 2' });
  f.pass('ci-logs', { gh }, { apply: true });
  assert.deepEqual([old.some(has), stay.every(has)], [false, true]);
});

test('half-written files: the temp file of a writer that was killed goes after a day; the lanes\' folders, the graph\'s store and a clone in the state are not looked into', () => {
  const f = world(), at = (...n) => path.join(f.S, ...n);
  const goes = [put(at('branches.json.12.ab12cd.tmp'), 2), put(at('homes', 'a', 'runs.jsonl.tmp-1734'), 2)];
  const stays = [put(at('now.json.12.ab12cd.tmp')), put(at('real.json'), 9), put(at('by-hand.tmp'), 9), ...['wt/x', 'notes/x', 'code/graph/trees', 'ledger'].map(d => put(at(d, 'a.json.12.ab12cd.tmp'), 9))];
  fs.mkdirSync(at('ledger', '.git'));
  assert.deepEqual(f.pass('partial'), { 'state/proj': 'half-written files of processes that are gone: branches.json.12.ab12cd.tmp, runs.jsonl.tmp-1734' });
  f.pass('partial', {}, { apply: true });
  assert.deepEqual([goes.some(has), stays.every(has)], [false, true]);
});

test('the logs: one over 5 MB loses its older half from a line start, a smaller one and a record stay whole; the load times of a port nobody used for 14 days go whole', () => {
  const f = world(), local = path.join(f.base, 'local'), ledger = path.join(f.base, 'ledger.git'), row = i => `${String(i).padStart(6, '0')} ${'x'.repeat(992)}\n`, big = Array.from({ length: 5300 }, (_, i) => row(i)).join('');
  const over = [path.join(f.S, 'tick.log'), path.join(f.S, 'mq', 'run.log'), path.join(ledger, 'sync.log'), path.join(local, 'dash-timing-8737.jsonl')].map(p => put(p, 0, big));
  const whole = [path.join(f.S, 'runs.jsonl'), path.join(f.S, 'progress.md'), path.join(local, 'dash-speed.jsonl')].map(p => put(p, 0, big)); put(path.join(f.S, 'kills.jsonl'), 0, row(1));
  const old = [1, 2].map(n => put(path.join(local, `dash-timing-4000${n}.jsonl`), 15)), rel = p => fwd(path.relative(f.base, p)), was = 'the older half of a log over 5 MB';
  assert.deepEqual(f.pass('logs', { ledger }), { local: 'load times of dashboards on ports nobody uses any more: dash-timing-40001.jsonl, dash-timing-40002.jsonl', ...Object.fromEntries(over.map(p => [rel(p), was])) });
  f.pass('logs', { ledger }, { apply: true });
  for (const p of over) { const t = fs.readFileSync(p, 'utf8'); assert.ok(t.length < big.length / 2 + 1000 && t.startsWith(row(2651)) && t.endsWith(row(5299)), `${rel(p)}: ${t.length} from ${t.slice(0, 6)}`); }
  assert.ok(whole.every(p => fs.statSync(p).size === big.length) && !old.some(has)); assert.deepEqual(f.pass('logs', { ledger }), {});
});

test('git\'s own housekeeping: the lock and the half-written packs of one that was cut go after a day, then git packs 6,700 loose objects or more than 50 packs, in the env of Norn\'s processes too; one under way is left alone; one cut at our limit leaves no lock; what git keeps is said and not counted', () => {
  const f = world(), store = path.join(f.repo, '.git', 'objects'), lock = path.join(store, 'maintenance.lock'), G = 'repo/.git/objects', env = noHousekeeping({}), real = makeGit(), pack = (n, days) => put(path.join(store, 'pack', n), days);
  fastRepo(f.repo, [1, 2].map(n => ({ ref: 'main', msg: `c${n}`, files: { 'a.mjs': `${n}\n` }, ...(n > 1 ? { from: 0 } : {}) })), { autocrlf: false });
  const n = () => Number(/^count: (\d+)/m.exec(real(f.repo, ['count-objects', '-v']))[1]), loose = n(); assert.ok(loose > 3);
  // the count is a big repository's until git has done its work: 6,700 real objects cost a minute
  const git = ends => { let done = false; return Object.assign((repo, args, o) => { if (args[0] === 'maintenance') { assert.equal(o.timeout, 6 * 3600e3); done = ends !== 'nothing'; return ends === 'cut' ? (put(lock), null) : ends ? { code: ends === 'fails' ? 128 : 0, out: '', err: 'fatal: no\nmore' } : real(repo, args, { ...o, env }); }
    return args[0] === 'count-objects' && (!done || ends) ? `count: ${done ? 6900 : 7000}\nsize: ${done ? 1024 : 2048}\nin-pack: 0\npacks: ${done ? 4 : 3}\n` : real(repo, args, o); }, { calls: 0 }); };
  const goes = { [G]: '7000 loose objects and 3 packs, into few packs (git maintenance run)' }, cut = { [`${G}/maintenance.lock`]: 'the lock of a git housekeeping that was cut 19 days ago: git has done none since', [`${G}/pack`]: 'half-written packs of a git that was cut: .tmp-12-pack-ab.pack, tmp_pack_Ab12cD' };
  assert.deepEqual(f.pass('git'), {}, 'nothing due');
  const half = [pack('tmp_pack_Ab12cD', 2), pack('.tmp-12-pack-ab.pack', 2)], stays = [pack('tmp_pack_x9x9x9', 0.5), pack(`pack-${'a'.repeat(40)}.pack`, 90)];
  put(lock, 0.5); assert.deepEqual(f.pass('git', {}, { git: git() }), {}, 'one is under way');
  stamp(lock, 19); assert.deepEqual(f.pass('git', {}, { git: git() }), { ...cut, ...goes });
  assert.deepEqual([has(lock), half.every(has), n()], [true, true, loose], 'a look changes nothing');
  assert.deepEqual(f.pass('git', {}, { git: git('nothing'), apply: true }), { ...cut, [G]: `${goes[G]}; 7000 loose objects and 3 packs stay for a later one` }); assert.deepEqual([half.some(has), stays.every(has)], [false, true]);
  assert.deepEqual([f.pass('git', {}, { git: git('cut'), apply: true }), has(lock)], [{ [G]: 'git was not done in 6 h' }, false]);
  assert.deepEqual(f.pass('git', {}, { git: git('fails'), apply: true }), { [G]: 'git maintenance ended with 128: fatal: no' });
  assert.deepEqual(f.pass('git', {}, { git: git('some'), apply: true }), { [G]: `${goes[G]}; 6900 loose objects and 4 packs stay for a later one` }, 'packed what is named');
  assert.deepEqual(f.pass('git', {}, { git: git(), apply: true }), goes); assert.equal(n(), 0);
  assert.deepEqual(removals(f.S).filter(r => r.path.endsWith('objects')).map(r => [r.end, r.n, r.bytes]), [['gone', 0, 0], ['left', 7003, 2 << 20], ['left', 7003, 2 << 20], ['gone', 99, 1 << 20], ['gone', 7002, 2 << 20]], 'the log counts what went');
  assert.match(real(f.repo, ['log', '--format=%s', 'main']), /^c2\nc1\n$/);
  // due by its packs alone: they count, and the first notice names no size, which would be 0
  const packed = { steps: STEPS.filter(s => s.name === 'git'), git: (repo, args, o) => (args[0] === 'count-objects' ? 'count: 0\nsize: 0\nin-pack: 900\npacks: 60\n' : real(repo, args, o)), now: () => T0 };
  assert.match(cleanEnd(cleanPass(f.p, packed), 'proj')[0], /^60 files and folders would go \(0 B\)/); assert.equal(tickClean(f.p, packed).notice.title, 'Norn will clear old files from tomorrow');
});

test('git\'s own housekeeping: a repository whose owner switched it off is left alone, whatever Norn\'s own switch in the environment says; the root and the repository deliverables.repo names both get theirs, however long the first one takes', () => {
  const f = world(), second = path.join(f.base, 'second'), real = makeGit(), n = 'count: 7000\nsize: 2048\nin-pack: 0\npacks: 3\n';
  for (const r of [f.repo, second]) fastRepo(r, [{ ref: 'main', msg: 'c1', files: { 'a.mjs': '1\n' } }], { autocrlf: false });
  // git as a process of Norn starts it: its own switch in the environment, in either form git reads
  const git = env => (repo, args, o) => (args[0] === 'count-objects' ? n : real(repo, args, { ...o, env: { ...env, ...o?.env } }));
  const row = '7000 loose objects and 3 packs, into few packs (git maintenance run)', own = noHousekeeping({});
  for (const env of [own, { GIT_CONFIG_PARAMETERS: "'maintenance.auto=false'" }]) assert.deepEqual(f.pass('git', {}, { git: git(env) }), { 'repo/.git/objects': row });
  for (const [key, value] of [['gc.auto', '0'], ['gc.auto', '-1'], ['gc.auto', 'soon'], ['maintenance.auto', 'off']]) {   // soon: git refuses the value
    real(f.repo, ['config', key, value]); assert.deepEqual(f.pass('git', {}, { git: git(own) }), {}, `${key} ${value}`); real(f.repo, ['config', '--unset', key]);
  }
  assert.deepEqual(f.pass('git', {}, { git: (repo, args, o) => (args[0] === 'config' ? null : git(own)(repo, args, o)) }), {}, 'git does not say: left alone');
  f.p.deliverables = { repo: fwd(second) }; let t = T0; const slow = (repo, args, o) => (args[0] === 'maintenance' ? (t += 6 * H, null) : git(own)(repo, args, o));
  assert.deepEqual(f.pass('git', {}, { git: slow, now: () => t, until: T0 + PASS_MS, apply: true }), { 'repo/.git/objects': 'git was not done in 6 h', 'second/.git/objects': 'git was not done in 6 h' });
});

test('a step of the machine\'s stores is one project\'s a day, once it is done; the pass that takes it has it for an hour, so one that is cut, fails, is killed or only looks leaves it to the next; a pass in a test knows neither the machine\'s engine nor its temp folder', () => {
  const a = world(), known = []; cleanPass(a.p, { steps: [{ name: 'x', rows: x => { known.push(x.engine, x.temp); return []; } }] }); assert.deepEqual(known, [undefined, undefined]);
  const S = path.join(a.root, 'other'), b = { ...a.p, name: 'other', state: S }, ran = []; fs.mkdirSync(S);
  let t = 0, ends = null; const steps = [{ name: 'shared', every: DAY, machine: true, rows: function* (x) {
    ran.push(x.p.name); if (ends === 'fails') throw new Error('no answer'); if (ends === 'cut') t += PASS_MS;
    yield { path: 'C:/x', note: 'old', why: null, size: () => ({ bytes: 1 }), remove: () => null };
  } }];
  const tick = (p, hour, how = null) => { t = T0 + hour * H; ends = how; const r = tickClean(p, { steps, now: () => t }); return [...r.rows.map(x => x.act), ...r.errors, ...(r.cut ? ['cut'] : [])]; };
  assert.deepEqual([tick(a.p, 0), tick(b, 0.5), tick(b, 1), tick(b, 24), tick(a.p, 24.5), tick(a.p, 25)], [['goes'], [], ['goes'], ['goes'], [], ['gone']], 'the first looks, an hour each; the other project may remove a day after its own');
  assert.deepEqual([tick(b, 25.5), tick(a.p, 48), tick(b, 49)], [[], [], ['gone']], 'done: the day is over 24 hours later');
  assert.deepEqual([tick(a.p, 73, 'cut'), tick(b, 73.9), tick(b, 74, 'fails'), tick(a.p, 74.9), tick(a.p, 75), tick(b, 76)], [['cut'], [], ['shared: no answer'], [], ['gone'], []]);
  assert.deepEqual(ran, ['proj', 'other', 'other', 'proj', 'other', 'proj', 'other', 'proj']);
  // a pass that was killed in the step: only its start is there
  const marks = path.join(a.root, 'clean.json'), left = JSON.parse(fs.readFileSync(marks, 'utf8')); fs.writeFileSync(marks, JSON.stringify({ ...left, begun: { shared: new Date(T0 + 99 * H).toISOString() } }));
  assert.deepEqual([tick(b, 99.9), tick(b, 100)], [[], ['gone']]);
});
