// NORN-RUST-FRESH: Norn's Rust parts are named by their source content in one store every checkout of the clone shares, and built
// (rustbin.mjs ensurePart / ensurePartAsync / ensureParts) when missing; one that cannot be had is ONE reason naming the part, the
// cause and the build command. Fake crate dirs and an injected cargo, but for the last test: real cargo builds a tiny crate.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { RUST_PARTS, storeOf, srcOf, sourceHash, binOf, buildOf, partsOf, partProblem, ensurePart, ensurePartAsync, ensureParts, targetOf, lockOf, graphReads, llvmTools, hookEntry, BUILD_MS, CODE_STORE_SCHEMA } from '../engine/lib/rustbin.mjs';
import claude from '../engine/lib/harness/claude.mjs';
import { useLayout } from './helpers/codeuse-fixture.mjs';
import { fwd } from '../engine/lib/config.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const EXE = process.platform === 'win32' ? '.exe' : '';
/** a fake Norn checkout at `root`: engine/<dir>/Cargo.toml + src/main.rs (and a target/ the hash must ignore) */
function checkout(root, { dirs = ['hook-rs'], main = 'fn main() {}\n' } = {}) {
  for (const d of dirs) {
    const c = path.join(root, 'engine', d);
    fs.mkdirSync(path.join(c, 'src'), { recursive: true }); fs.mkdirSync(path.join(c, 'target', 'release'), { recursive: true });
    fs.writeFileSync(path.join(c, 'Cargo.toml'), '[package]\nname = "x"\n'); fs.writeFileSync(path.join(c, 'src', 'main.rs'), main);
  }
  return path.join(root, 'engine');
}
// a fake binary is the JSON its `version` answers, as a built one does: { crate, store_schema, source: the hash of the sources it was
// built from }; version(exe) is that answer (the `run` partProblem asks with)
const fakeBin = (src, extra = {}) => JSON.stringify({ crate: '0.1.0', store_schema: path.basename(src) === 'code-rs' ? CODE_STORE_SCHEMA : null, source: sourceHash(src), ...extra });
const version = exe => ({ status: 0, stdout: fs.readFileSync(exe, 'utf8') + '\n', stderr: '' });
const srcArg = args => path.dirname(args[args.indexOf('--manifest-path') + 1]);
// an injected cargo: records its args; a build writes <target-dir>/release/<bin> as a real build would, a clean succeeds (cargoSync:
// spawnSync's shape, for the sync form's run; fakeCargo: the async form's)
const cargoSync = (bin, calls = []) => args => { calls.push(args); if (args[0] === 'clean') return { status: 0, stdout: '', stderr: '' }; const t = args[args.indexOf('--target-dir') + 1]; fs.mkdirSync(path.join(t, 'release'), { recursive: true }); fs.writeFileSync(path.join(t, 'release', bin + EXE), fakeBin(srcArg(args))); return { status: 0, stdout: '', stderr: '' }; };
const fakeCargo = (bin, calls) => async args => cargoSync(bin, calls)(args);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a fresh part: no cargo call (an args array: the async form's cargo; 'cargo': the sync form's run), only its version asked
const noCargo = c => (c === 'cargo' || Array.isArray(c) ? assert.fail('a fresh part costs no build') : version(c));
/** the sync form's run over a cargo(args): cargo calls go to it, a version ask is answered by the file */
const syncRun = cargo => (c, a) => (c === 'cargo' ? cargo(a) : version(c));

test('storeOf: the main checkout and each of its worktrees share <git common dir>/norn/rust; no git = the root\'s own', () => {
  const t = mkTmp('rb-store-'), main = path.join(t, 'main'), wt = path.join(t, 'wt'), gd = path.join(main, '.git', 'worktrees', 'wt');
  fs.mkdirSync(gd, { recursive: true }); fs.mkdirSync(path.join(wt, 'engine'), { recursive: true }); fs.mkdirSync(path.join(main, 'engine'));
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gd}\n`); fs.writeFileSync(path.join(gd, 'commondir'), '../..\n');
  assert.equal(storeOf(path.join(main, 'engine')), path.join(main, '.git', 'norn', 'rust'));
  assert.equal(storeOf(path.join(wt, 'engine')), path.join(main, '.git', 'norn', 'rust'));
  const bare = path.join(t, 'bare'); fs.mkdirSync(path.join(bare, 'engine'), { recursive: true });
  assert.equal(storeOf(path.join(bare, 'engine')), path.join(bare, '.norn', 'rust'));
});

test('sourceHash: the same sources = the same binary name whatever the folder; a changed file = another; target/ does not count', () => {
  const t = mkTmp('rb-hash-'), a = checkout(path.join(t, 'a')), b = checkout(path.join(t, 'b')), src = d => path.join(d, 'hook-rs');
  assert.equal(sourceHash(src(a)), sourceHash(src(b)));
  assert.equal(path.basename(binOf('hook', { src: src(a), store: t })), path.basename(binOf('hook', { src: src(b), store: t })));
  fs.writeFileSync(path.join(src(b), 'target', 'release', 'junk'), 'x');
  assert.equal(sourceHash(src(a)), sourceHash(src(b)), 'target/ is no source');
  fs.writeFileSync(path.join(src(b), 'src', 'main.rs'), 'fn main() { }\n');
  assert.notEqual(sourceHash(src(a)), sourceHash(src(b)), 'a pull that changes the part names a new binary');
  assert.equal(sourceHash(path.join(t, 'none')), 'nosource');
});

test('partsOf: a Norn worktree adds its own engine\'s parts; a project worktree adds none', () => {
  const t = mkTmp('rb-parts-'), eng = checkout(path.join(t, 'wt'), { dirs: ['hook-rs', 'code-rs'] });
  const l = partsOf({ parts: [], worktree: path.join(t, 'wt') });
  assert.deepEqual(l.map(x => x.p), ['hook', 'code']);
  assert.equal(l[0].src, path.join(eng, 'hook-rs')); assert.equal(l[0].store, storeOf(eng));
  assert.equal(l[0].exe, binOf('hook', { src: path.join(eng, 'hook-rs'), store: storeOf(eng) }));
  fs.mkdirSync(path.join(t, 'project'));
  assert.deepEqual(partsOf({ parts: [], worktree: path.join(t, 'project') }), []);
});

test('ensurePartAsync: a missing part is built into the store\'s target dir and stored under its hash; a fresh one costs no build', async () => {
  const t = mkTmp('rb-build-'), src = path.join(checkout(path.join(t, 'wt')), 'hook-rs'), store = path.join(t, 'store'), calls = [];
  const exe = binOf('hook', { src, store });
  assert.match(partProblem('hook', { src, exe }), /^norn-hook is not built for its source \(/);
  const r = await ensurePartAsync('hook', { src, store, run: version, cargo: fakeCargo('norn-hook', calls) });
  assert.deepEqual(r, { ok: true, built: true });
  const args = c => [c, ...(c === 'clean' ? ['-p', 'norn-hook', '--release', '--locked'] : ['--release', '--locked']), '--target-dir', targetOf('hook', store), '--manifest-path', path.join(src, 'Cargo.toml')];
  // CI-47341763753: a clean of a target dir that is not there yet removes nothing, yet it is cargo's first call on that dir (its rustc
  // probe, a cold toolchain on a loaded runner) and ran out of CLEAN_MS - so no clean then: no build state there can be called fresh
  assert.deepEqual(calls, [args('build')], 'no target dir yet: the build alone');
  assert.equal(JSON.parse(fs.readFileSync(exe, 'utf8')).source, sourceHash(src));
  fs.rmSync(exe); calls.length = 0;
  assert.deepEqual(await ensurePartAsync('hook', { src, store, run: version, cargo: fakeCargo('norn-hook', calls) }), { ok: true, built: true });
  assert.deepEqual(calls, [args('clean'), args('build')], 'a target dir with a build in it: the clean of the package by cargo itself, then the build: no layout of the target dir assumed');
  assert.equal(partProblem('hook', { src, exe, run: version }), null);
  assert.deepEqual(await ensurePartAsync('hook', { src, store, run: noCargo, cargo: noCargo }), { ok: true, built: false });
  assert.deepEqual(ensurePart('hook', { src, store, run: noCargo }), { ok: true, built: false }, 'the sync form reads the same store');
});

test('ensurePartAsync: cargo absent, a failed build and no C compiler are each ONE reason naming the part, the cause and the build command', async () => {
  const t = mkTmp('rb-fail-'), eng = checkout(path.join(t, 'wt'), { dirs: ['hook-rs', 'code-rs'] }), store = path.join(t, 'store');
  const src = path.join(eng, 'hook-rs'), cmd = /build command: cargo build --release --locked --target-dir "[^"]+\/target\/hook" --manifest-path "[^"]+\/hook-rs\/Cargo\.toml"$/;
  const absent = await ensurePartAsync('hook', { src, store, cargo: async () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn cargo ENOENT'), { code: 'ENOENT' }) }) });
  assert.equal(absent.ok, false); assert.equal(absent.part, 'hook');
  assert.match(absent.why, /^norn-hook \(the per-tool-call hooks of every claude run\) cannot build: cargo is not on PATH \(install Rust: https:\/\/rustup\.rs\); /);
  assert.match(absent.why, cmd);
  const errs = [];
  const failed = await ensurePartAsync('hook', { src, store, err: s => errs.push(s), cargo: async a => a[0] === 'clean' ? { status: 0 } : ({ status: 101, stdout: '', stderr: '   Compiling norn-hook\nerror: failed to remove file `x\\norn-hook.exe`\n\nCaused by:\n  Access is denied. (os error 5)\n' }) });
  assert.equal(failed.ok, false);
  assert.match(failed.why, /^norn-hook \(.*\) did not build \(cargo exit 101: error: failed to remove file `x\\norn-hook\.exe`\); /);
  assert.match(failed.why, cmd);
  assert.match(errs.join('\n'), /Access is denied/, 'cargo\'s own output goes to err');
  assert.equal(fs.existsSync(binOf('hook', { src, store })), false, 'a failed build stores nothing');
  fs.mkdirSync(targetOf('hook', store), { recursive: true });   // a target dir: its clean is due
  const unclean = await ensurePartAsync('hook', { src, store, cargo: async a => a[0] === 'clean' ? { status: 101, stdout: '', stderr: 'error: x is locked\n' } : assert.fail('no build after a failed clean') });
  assert.match(unclean.why, /^norn-hook \(.*\) did not build \(cargo clean exit 101: error: x is locked\); clean command: cargo clean -p norn-hook --release --locked --target-dir "[^"]+\/target\/hook" --manifest-path "[^"]+\/hook-rs\/Cargo\.toml"; /);
  assert.match(unclean.why, cmd, 'a failed clean is the ONE reason, like a failed build');
  const csrc = path.join(eng, 'code-rs');
  const noCc = await ensurePartAsync('code', { src: csrc, store, cc: () => 'no C compiler found (x): install y', cargo: () => assert.fail('no cargo without a C compiler') });
  assert.match(noCc.why, /^norn-code \(the code graph \(docs\/code-graph\.md\)\) cannot build: no C compiler found \(x\): install y; build command: cargo build /);
});

// NORN-PART-PROOF (MAIL-b-165): a binary of another engine's sources (a lane worktree's engine, partsOf({ worktree })) is proved by its
// source hash; its store schema is that engine's business. This engine's own norn-code is still held to CODE_STORE_SCHEMA
test('partProblem: the store schema is asked of this engine\'s own norn-code only; another engine\'s is proved by its source alone', async () => {
  const t = mkTmp('rb-schema-'), src = path.join(checkout(path.join(t, 'wt'), { dirs: ['code-rs'] }), 'code-rs'), store = path.join(t, 'store');
  const says = (n, s) => () => ({ status: 0, stdout: JSON.stringify({ crate: '0.1.0', store_schema: n, source: s }) + '\n' });
  const ok = await ensurePartAsync('code', { src, store, cc: () => null, run: version, cargo: fakeCargo('norn-code', []) });
  assert.deepEqual(ok, { ok: true, built: true });
  assert.equal(partProblem('code', { src, exe: binOf('code', { src, store }), run: says(CODE_STORE_SCHEMA + 1, sourceHash(src)) }), null,
    'a lane engine that bumped its schema: its binary is its own source\'s, so no problem');
  const own = binOf('code', { store }); fs.writeFileSync(own, '');
  assert.equal(partProblem('code', { exe: own, run: says(CODE_STORE_SCHEMA, sourceHash(srcOf('code'))) }), null);
  assert.equal(partProblem('code', { exe: own, run: says(CODE_STORE_SCHEMA - 1, sourceHash(srcOf('code'))) }),
    `norn-code at ${fwd(own)} answers store_schema ${CODE_STORE_SCHEMA - 1}, this engine reads ${CODE_STORE_SCHEMA}`);
});

// NORN-PART-PROOF: each binary prints the hash of the sources it was built from (its build.rs, `version`); an entry that answers another
// is not this source's binary, whatever put it there (a racer, a stale cargo state, a hand copy), and is rebuilt and replaced
test('partProblem: an entry that answers another source (or none) is not this source\'s binary, both hashes named; ensurePart replaces it', async () => {
  const t = mkTmp('rb-proof-'), store = path.join(t, 'store');
  const [A, B] = ['a', 'b'].map(n => path.join(checkout(path.join(t, n), { main: `// ${n}\n` }), 'hook-rs')), exe = binOf('hook', { src: A, store });
  fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, fakeBin(B));
  const not = why => `norn-hook at ${fwd(exe)} is not this source's binary: it answers source ${why}, its name says ${sourceHash(A)}`;
  assert.equal(partProblem('hook', { src: A, exe, run: version }), not(sourceHash(B)));
  assert.equal(partProblem('hook', { src: A, exe, run: () => ({ status: 2, stdout: '', stderr: 'usage: norn-hook mail|scope ...' }) }), not('n/a (exit 2)'),
    'a binary from before the source hash answers no version');
  assert.equal(partProblem('hook', { src: A, exe, run: () => ({ status: 0, stdout: '{"crate":"0.1.0","store_schema":null}\n' }) }), not('n/a (no source in its version answer)'));
  const calls = [];
  assert.deepEqual(await ensurePartAsync('hook', { src: A, store, run: version, cargo: fakeCargo('norn-hook', calls) }), { ok: true, built: true });
  assert.deepEqual(calls.map(a => a[0]), ['build'], 'no target dir yet: no clean');
  assert.equal(JSON.parse(fs.readFileSync(exe, 'utf8')).source, sourceHash(A), 'replaced by its own source\'s build');
  fs.writeFileSync(exe, fakeBin(B));
  assert.deepEqual(ensurePart('hook', { src: A, store, run: syncRun(cargoSync('norn-hook')) }), { ok: true, built: true }, 'the sync form');
  assert.equal(partProblem('hook', { src: A, exe, run: version }), null);
});

test('ensurePart: a wrong entry that cannot be replaced is the ONE reason, naming the entry and the cause; no temp copy is left', () => {
  const t = mkTmp('rb-stuck-'), store = path.join(t, 'store'), src = path.join(checkout(path.join(t, 'a')), 'hook-rs'), exe = binOf('hook', { src, store });
  fs.mkdirSync(path.join(exe, 'x'), { recursive: true });   // a folder under the entry's name: no file is renamed over it (as over a running exe on Windows)
  const r = ensurePart('hook', { src, store, run: (c, a) => (c === 'cargo' ? cargoSync('norn-hook')(a) : { status: null, stdout: '', error: Object.assign(new Error('x'), { code: 'EACCES' }) }) });
  assert.equal(r.ok, false); assert.equal(r.part, 'hook');
  assert.match(r.why, new RegExp(`^norn-hook \\(the per-tool-call hooks of every claude run\\) built, but the wrong binary at ${esc(fwd(exe))} could not be replaced \\(E[A-Z]+\\): `));
  assert.match(r.why, /; build command: cargo build --release --locked /);
  assert.deepEqual(fs.readdirSync(path.dirname(exe)).filter(f => f.endsWith('.tmp')), [], 'no temp copy left');
});

test('ensureParts: every part in order, what was built named; the first that cannot be had is the ONE reason and stops the list', async () => {
  const t = mkTmp('rb-list-'), wt = path.join(t, 'wt'); checkout(wt, { dirs: ['hook-rs', 'code-rs'] });
  const list = partsOf({ parts: [], worktree: wt }), calls = [];
  const r = await ensureParts(list.slice(0, 1), { run: version, cargo: fakeCargo('norn-hook', calls) });
  assert.deepEqual(r, { ok: true, built: [list[0].exe.split(path.sep).join('/')] });
  const seen = [];
  const f = await ensureParts(list, { run: version, cc: () => 'no C compiler found (x): install y', cargo: async a => { seen.push(a); return { status: 0 }; } });
  assert.equal(f.ok, false); assert.equal(f.part, 'code'); assert.match(f.why, /^norn-code .* cannot build: no C compiler found/);
  assert.deepEqual(f.built, [], 'the hook was fresh: no build');
  assert.equal(seen.length, 0);
});

// RM-a-95 S4: the coverage variant of a part (`norn code use rust build`), the same build with the profile counters compiled in
test('the cov variant of a part is named <bin>-<sha12>-cov and built with instrument-coverage into its own target dir', () => {
  const t = mkTmp('rb-cov-'), src = path.join(checkout(path.join(t, 'wt'), { dirs: ['code-rs'] }), 'code-rs'), store = path.join(t, 'store'), calls = [];
  const exe = binOf('code', { src, store, cov: true }), sha = sourceHash(src);
  assert.equal(path.basename(exe), `norn-code-${sha}-cov${EXE}`);
  assert.equal(path.dirname(exe), path.dirname(binOf('code', { src, store })), 'beside the release binary in the one store');
  assert.equal(targetOf('code', store, true), path.join(store, 'target', 'code-cov'));
  assert.match(buildOf('code', { src, store, cov: true }), /^RUSTFLAGS="-C instrument-coverage" LLVM_PROFILE_FILE="[^"]+\/target\/code-cov\/build-%m\.profraw" cargo build --release --locked --target-dir "[^"]+\/target\/code-cov" /);
  const run = (c, a, o) => { calls.push({ c, a, o }); return c === 'cargo' ? cargoSync('norn-code', [])(a) : version(c); };
  assert.deepEqual(ensurePart('code', { src, store, cov: true, cc: () => null, run }), { ok: true, built: true });
  const cargo = calls.filter(x => x.c === 'cargo');
  assert.deepEqual(cargo.map(x => x.a[0]), ['build']);
  assert.equal(cargo[0].a[cargo[0].a.indexOf('--target-dir') + 1], targetOf('code', store, true));
  assert.equal(cargo[0].o.env.RUSTFLAGS, '-C instrument-coverage'); assert.equal(cargo[0].o.windowsHide, true);
  assert.equal(fs.existsSync(binOf('code', { src, store })), false, 'the release binary is not touched');
  assert.equal(JSON.parse(fs.readFileSync(exe, 'utf8')).source, sha);
  const asks = calls.filter(x => x.c === exe);
  assert.ok(asks.length && asks.every(x => x.o.env.LLVM_PROFILE_FILE === path.join(targetOf('code', store, true), 'version.profraw')), 'its version ask writes no profile into the cwd');
  assert.equal(partProblem('code', { src, exe, cov: true, run: version }), null, 'the -cov name carries its source hash');
  assert.deepEqual(ensurePart('code', { src, store, cov: true, run: (c, a, o) => (c === 'cargo' ? assert.fail('built once') : version(c, a, o)) }), { ok: true, built: false });
});

// RM-a-95 S4fix (PR #741): RUSTFLAGS instruments the build scripts and proc macros too, which write LLVM's default_%m_%p.profraw into
// their package's folder at every build (measured: engine/code-rs and the cargo registry). So every process of the cov build and its
// checks is told where its profile goes: under the cov target dir, never unset
test('every process the cov variant\'s build and its checks start has LLVM_PROFILE_FILE under the cov target dir', async () => {
  const t = mkTmp('rb-covenv-'), src = path.join(checkout(path.join(t, 'wt'), { dirs: ['code-rs'] }), 'code-rs'), store = path.join(t, 'store'), tgt = targetOf('code', store, true);
  fs.mkdirSync(tgt, { recursive: true });
  const under = f => typeof f === 'string' && path.relative(tgt, f) !== '' && !path.relative(tgt, f).startsWith('..') && !path.isAbsolute(path.relative(tgt, f));
  const seen = [], run = (c, a, o) => { seen.push({ c, a0: a[0], env: o?.env }); return c === 'cargo' ? cargoSync('norn-code', [])(a) : version(c); };
  assert.deepEqual(ensurePart('code', { src, store, cov: true, cc: () => null, run }), { ok: true, built: true });
  fs.rmSync(binOf('code', { src, store, cov: true }));
  assert.deepEqual(await ensurePartAsync('code', { src, store, cov: true, cc: () => null, run, cargo: async (a, ms, env) => run('cargo', a, { env }) }), { ok: true, built: true });
  assert.deepEqual(seen.filter(x => x.c === 'cargo').map(x => x.a0), ['clean', 'build', 'clean', 'build'], 'the sync and the async form, each with its clean');
  for (const x of seen) assert.ok(under(x.env?.LLVM_PROFILE_FILE), `${x.c === 'cargo' ? `cargo ${x.a0}` : 'version'}: LLVM_PROFILE_FILE ${x.env?.LLVM_PROFILE_FILE ?? 'unset'}`);
});

test('setup and run start never build the cov variant: partsOf / ensureParts name release binaries only; only `norn code use rust build` asks for cov', async () => {
  const t = mkTmp('rb-nocov-'), wt = path.join(t, 'wt'); checkout(wt, { dirs: ['hook-rs', 'code-rs', 'jobguard-rs'] });
  const list = partsOf({ parts: [], worktree: wt }), seen = [];
  assert.ok(list.every(x => !/-cov(\.exe)?$/.test(x.exe)));
  const r = await ensureParts(list, { run: version, cc: () => null, cargo: async (a, ms, env) => { seen.push({ a, env }); return cargoSync(path.basename(srcArg(a)) === 'code-rs' ? 'norn-code' : path.basename(srcArg(a)) === 'hook-rs' ? 'norn-hook' : 'norn-jobguard')(a); } });
  assert.equal(r.ok, true, r.why);
  assert.ok(seen.length >= 3 && seen.every(x => !/instrument-coverage/.test(x.env?.RUSTFLAGS ?? '') && !/-cov$/.test(x.a[x.a.indexOf('--target-dir') + 1])));
  const engine = path.join(import.meta.dirname, '..', 'engine'), mjs = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? mjs(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []);
  const askers = mjs(engine).filter(f => /\bcov: true\b/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(engine, f).split(path.sep).join('/'));
  assert.deepEqual(askers, ['lib/codeusecli.mjs'], 'setup, smoke, the supervisor and the Done check never pass cov');
});

test('no llvm-tools is one reason naming the rustup command; found, both tools are the toolchain\'s own', () => {
  const t = mkTmp('rb-llvm-'), sys = path.join(t, 'sysroot'), bin = path.join(sys, 'lib', 'rustlib', 'x86_64-pc-windows-msvc', 'bin');
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(path.join(sys, 'lib', 'rustlib', 'etc'));
  const calls = [], run = (c, a, o) => { calls.push({ c, a, o }); return { status: 0, stdout: sys + '\n', stderr: '' }; };
  const none = llvmTools({ run });
  assert.equal(none.ok, false);
  assert.match(none.why, /^llvm-profdata and llvm-cov are not in the Rust toolchain \(.+\): rustup component add llvm-tools-preview$/);
  assert.deepEqual(calls.map(x => [x.c, x.a, x.o.windowsHide]), [['rustc', ['--print', 'sysroot'], true]]);
  fs.writeFileSync(path.join(bin, `llvm-profdata${EXE}`), '');
  assert.match(llvmTools({ run }).why, /^llvm-cov is not in the Rust toolchain .*: rustup component add llvm-tools-preview$/);
  fs.writeFileSync(path.join(bin, `llvm-cov${EXE}`), '');
  assert.deepEqual(llvmTools({ run }), { ok: true, profdata: path.join(bin, `llvm-profdata${EXE}`), cov: path.join(bin, `llvm-cov${EXE}`) });
  const noRustc = llvmTools({ run: () => ({ status: null, stdout: '', error: Object.assign(new Error('spawn rustc ENOENT'), { code: 'ENOENT' }) }) });
  assert.match(noRustc.why, /^rustc is not on PATH \(install Rust: https:\/\/rustup\.rs\), then: rustup component add llvm-tools-preview$/);
});

test('graphReads: the ONE condition for norn-code - an `imports` rule with a root the worktree holds; no such root or rule = no graph', () => {
  const t = mkTmp('rb-reads-'), k10 = { id: 'K10', kind: 'imports', roots: ['engine/'] }, other = { id: 'K15', kind: 'names', roots: ['engine/'] };
  assert.equal(graphReads([other, k10], t), false, 'the worktree holds no root');
  fs.mkdirSync(path.join(t, 'engine'));
  assert.equal(graphReads([other, k10], t), true);
  assert.equal(graphReads([other], t), false, 'no imports rule');
  assert.equal(graphReads([{ id: 'P-x', kind: 'imports' }], t), false, 'an imports rule without roots');
});

test('ensurePartAsync / ensurePart: start(p) is said once before cargo runs, never for a fresh part', async () => {
  const t = mkTmp('rb-start-'), src = path.join(checkout(path.join(t, 'wt')), 'hook-rs'), store = path.join(t, 'store'), said = [], calls = [];
  const cargo = fakeCargo('norn-hook', calls), seen = args => { assert.deepEqual(said, ['hook'], 'said before cargo'); return cargo(args); };
  assert.deepEqual(await ensurePartAsync('hook', { src, store, start: p => said.push(p), run: version, cargo: seen }), { ok: true, built: true });
  assert.deepEqual(said, ['hook']);
  await ensurePartAsync('hook', { src, store, start: p => said.push(p), run: noCargo, cargo: noCargo });
  ensurePart('hook', { src, store, start: p => said.push(p), run: noCargo });
  assert.deepEqual(said, ['hook'], 'a fresh part: nothing said');
  const s2 = path.join(checkout(path.join(t, 'wt2'), { main: 'fn main() { }\n' }), 'hook-rs'), sync = [];
  ensurePart('hook', { src: s2, store, start: p => sync.push(p), run: (c, a) => { if (c !== 'cargo') return version(c); assert.deepEqual(sync, ['hook']); return cargoSync('norn-hook')(a); } });
  assert.deepEqual(sync, ['hook'], 'the sync form says it too');
});

// NORN-DONE-FRESH S2, S3: a fake cargo that models the store's shared target dir as cargo 1.100 was measured: ONE output file
// <target>/release/norn-hook for every checkout's sources, and ONE build state of the package whatever its source path
// (<target>/release/build/norn-hook/<hash>/) - while it is there a build reads "fresh" and leaves the output as it is; `clean -p` drops
// it; else the build's output = the built source's main.rs, and the state is written. The real-cargo test below proves the real thing
function sharedCargo(log = []) {
  return args => {
    const t = args[args.indexOf('--target-dir') + 1], src = path.dirname(args[args.indexOf('--manifest-path') + 1]);
    const rel = path.join(t, 'release'), st = path.join(rel, 'build', 'norn-hook');
    if (args[0] === 'clean') { fs.rmSync(st, { recursive: true, force: true }); return { status: 0, stdout: '', stderr: '' }; }
    const fresh = fs.existsSync(st);
    log.push(`${path.basename(path.dirname(path.dirname(src)))} ${fresh ? 'fresh' : 'built'}`);
    if (!fresh) { fs.mkdirSync(path.join(st, '0123456789abcdef'), { recursive: true }); fs.writeFileSync(path.join(rel, 'norn-hook' + EXE), fakeBin(src, { main: fs.readFileSync(path.join(src, 'src', 'main.rs'), 'utf8') })); }
    return { status: 0, stdout: '', stderr: '' };
  };
}
/** two checkouts a and b of one part with different sources, and one store */
function twoSources(prefix) {
  const t = mkTmp(prefix), store = path.join(t, 'store');
  const [A, B] = ['a', 'b'].map(n => path.join(checkout(path.join(t, n), { main: `// ${n}\n` }), 'hook-rs'));
  return { t, store, A, B, holds: s => JSON.parse(fs.readFileSync(binOf('hook', { src: s, store }), 'utf8')).main };
}
const tick = () => new Promise(res => setImmediate(res));

for (const form of ['sync', 'async']) {
  test(`two sources of one part into one store (${form}): A B A, then A's entry deleted and A again - each entry holds its own source's output`, async () => {
    const { store, A, B, holds } = twoSources('rb-two-'), log = [], cargo = sharedCargo(log);
    const build = s => form === 'sync' ? ensurePart('hook', { src: s, store, run: syncRun(cargo) }) : ensurePartAsync('hook', { src: s, store, run: version, cargo: async a => cargo(a) });
    for (const s of [A, B, A]) assert.equal((await build(s)).ok, true);
    assert.equal(holds(A), '// a\n'); assert.equal(holds(B), '// b\n');
    assert.deepEqual(log, ['a built', 'b built'], 'the second A is its stored file: no build');
    fs.rmSync(binOf('hook', { src: A, store }));
    assert.deepEqual(await build(A), { ok: true, built: true });
    assert.equal(holds(A), '// a\n', 'the package was cleaned first: A was built, not called fresh with B\'s output');
    assert.equal(holds(B), '// b\n');
    assert.deepEqual(log, ['a built', 'b built', 'a built']);
  });
}

test('the race: a build of other sources that would replace the shared output before the first build copies it cannot - one lock per part', async () => {
  const { store, A, B, holds } = twoSources('rb-race-'), log = [], cargo = sharedCargo(log);
  let pB;
  const cargoA = async a => {
    if (a[0] === 'clean') return cargo(a);
    const r = cargo(a);   // A's output is in <target>/release; before it is copied out, B's build of the same part starts
    pB = ensurePartAsync('hook', { src: B, store, run: version, cargo: async b => cargo(b) });
    for (let i = 0; i < 10; i++) await tick();
    return r;
  };
  assert.deepEqual(await ensurePartAsync('hook', { src: A, store, run: version, cargo: cargoA }), { ok: true, built: true });
  assert.deepEqual(await pB, { ok: true, built: true });
  assert.equal(holds(A), '// a\n', 'A\'s entry holds A\'s build, never B\'s');
  assert.equal(holds(B), '// b\n');
  assert.deepEqual(log, ['a built', 'b built']);
  assert.equal(fs.existsSync(lockOf('hook', store)), false, 'released');
});

test('a held lock: the async form waits with its event loop free (a supervisor\'s heartbeat beats on); the sync form holds it over cargo', async () => {
  const { store, A, B, holds } = twoSources('rb-held-'), lock = lockOf('hook', store), calls = [];
  fs.mkdirSync(store, { recursive: true }); fs.writeFileSync(lock, JSON.stringify({ pid: 1, ts: new Date().toISOString() }));
  let settled = false, beats = 0;
  const p = ensurePartAsync('hook', { src: A, store, run: version, cargo: fakeCargo('norn-hook', calls) }).finally(() => { settled = true; });
  for (; beats < 20; beats++) await tick();
  assert.equal(beats, 20, 'the event loop ran while the build waited');
  assert.equal(settled, false); assert.equal(calls.length, 0, 'no cargo while another build holds the part');
  fs.unlinkSync(lock);
  assert.deepEqual(await p, { ok: true, built: true });
  assert.deepEqual(calls.map(a => a[0]), ['build']); assert.equal(fs.existsSync(lock), false, 'released');
  let held = null;
  assert.deepEqual(ensurePart('hook', { src: B, store, run: (c, a) => { if (c !== 'cargo') return version(c); held = JSON.parse(fs.readFileSync(lock, 'utf8')).pid; return sharedCargo()(a); } }), { ok: true, built: true });
  assert.equal(held, process.pid, 'the sync form holds the lock while cargo runs');
  assert.equal(holds(B), '// b\n'); assert.equal(fs.existsSync(lock), false, 'released');
});

test('a dead holder does not block: a lock older than any build can hold it is broken, in the sync and the async form', async () => {
  const { store, A, B, holds } = twoSources('rb-dead-'), lock = lockOf('hook', store), dead = () => fs.writeFileSync(lock, JSON.stringify({ pid: 1, ts: new Date(Date.now() - 2 * BUILD_MS - 3600e3).toISOString() }));
  fs.mkdirSync(store, { recursive: true });
  dead();
  assert.deepEqual(ensurePart('hook', { src: A, store, run: syncRun(sharedCargo()) }), { ok: true, built: true });
  dead();
  assert.deepEqual(await ensurePartAsync('hook', { src: B, store, run: version, cargo: async a => sharedCargo()(a) }), { ok: true, built: true });
  assert.equal(holds(A), '// a\n'); assert.equal(holds(B), '// b\n'); assert.equal(fs.existsSync(lock), false);
});

// NORN-DONE-FRESH S3: REAL cargo, because a fake models a layout and cargo's changes (1.100 keeps a package's fingerprint under
// <target>/release/build/<package>/<hash>/, one dir for every source path, and called another source's build fresh). A tiny crate with
// no dependencies (its `fn main` prints one letter), in two source dirs that differ in that letter, registered as a part for this test
// only; after each step the stored file is RUN and must answer its own source's letter. A short temp folder (docs/code-graph.md).
// NORN-PART-PROOF: the crate carries norn-hook's build.rs and answers `version` as every part does, so it is also the shared test
// vector of the source-hash rule: its files (VECTOR below) hashed by build.rs (Rust) and by sourceHash (JavaScript) give one 12 hex
const cargoOn = () => assert.equal(spawnSync('cargo', ['--version'], { windowsHide: true }).error?.code, undefined, 'cargo is not on PATH: install Rust (https://rustup.rs)');
// names that sort one way by UTF-16 unit (JavaScript's sort) and the other by UTF-8 byte (U+FF5E vs U+1F600), '-' before '/', a
// target/ below the root (left out at any depth), an empty file and bytes that are no text
const VECTOR = { 'data/～.txt': 'bmp', 'data/\u{1f600}.txt': 'astral', 'src-x.txt': 'dash', 'data/target/skip.txt': 'never hashed', 'data/empty': '', 'data/bytes.bin': Buffer.from([0, 255, 0, 10, 13]) };
// RM-a-95 S5: the run's two hook entries under the counting rule (codeuse.mjs rustUse; a layout whose project root holds this engine, its
// temp folder elsewhere; this process's env carries the test marks, so each row gives its own). A store under mkTmp with an empty cov file
const hookWorld = ({ cov = true } = {}) => {
  const L = useLayout(), st = mkTmp('meta-rust-hook-'), c = binOf('hook', { store: st, cov: true });
  fs.mkdirSync(path.dirname(c), { recursive: true }); if (cov) fs.writeFileSync(c, '');
  return { L, st, cov: c, rule: { tmp: L.tmp }, env: { META_ROOT: L.root } };
};
test('a counted run\'s hook entries name the cov norn-hook and its profile folder, one run in N; the claude settings carry it as the session env', () => {
  const w = hookWorld(), counted = { store: w.st, env: w.env, rule: w.rule, rand: () => 0 }, sha = sourceHash(srcOf('hook'));
  for (const sub of ['mail', 'scope']) {
    const h = hookEntry(sub, w.L.state, counted);
    assert.equal(h.command, fwd(w.cov), sub);
    assert.deepEqual(h.env, { LLVM_PROFILE_FILE: `${w.L.state}/code/use/rust/hook/${sha}-%p-%m.profraw` }, sub);
    assert.equal(hookEntry(sub, w.L.state, { ...counted, rand: () => 0.999 }).command, fwd(binOf('hook', { store: w.st })), `${sub}: not drawn, the release binary`);
  }
  // Claude Code passes a hook the session's env, not an entry's own: the entry's env goes up to the settings, the entry loses it
  const run = claude.command({ exe: 'claude', promptText: 'x', mail_hook: hookEntry('mail', w.L.state, counted) }).args, set = JSON.parse(run[run.indexOf('--settings') + 1]);
  assert.deepEqual(set.env, { LLVM_PROFILE_FILE: `${w.L.state}/code/use/rust/hook/${sha}-%p-%m.profraw` });
  assert.equal(set.hooks.PostToolUse[0].hooks[0].env, undefined);
  assert.equal(set.hooks.PostToolUse[0].hooks[0].command, fwd(w.cov));
});
test('an uncounted run, a fixture state or a lane worktree\'s engine gets the release binary; a cov variant not built: the release binary and one reason, no build', () => {
  const w = hookWorld(), release = fwd(binOf('hook', { store: w.st })), o = { store: w.st, env: w.env, rule: w.rule, rand: () => 0 };
  for (const x of [{ env: { ...w.env, NODE_TEST_CONTEXT: 'child-v8' } }, { rule: { ...w.rule, engine: w.L.base + '/worktree/engine' } }]) {
    const h = hookEntry('mail', w.L.state, { ...o, ...x });
    assert.deepEqual([h.command, h.env], [release, undefined]);
  }
  assert.equal(hookEntry('scope', w.L.tmp + '/state/x', o).command, release, 'a fixture: the run state under the temp folder');
  const run = claude.command({ exe: 'claude', promptText: 'x', mail_hook: hookEntry('mail', w.L.state, { ...o, rand: () => 0.999 }) }).args;
  assert.equal(JSON.parse(run[run.indexOf('--settings') + 1]).env, undefined, 'no counted entry: no settings env');
  const u = hookWorld({ cov: false }), calls = [];
  const h = hookEntry('mail', u.L.state, { store: u.st, env: u.env, rule: u.rule, rand: () => { calls.push(1); return 0; } });
  assert.deepEqual([h.command, h.env, calls.length], [fwd(binOf('hook', { store: u.st })), undefined, 1]);
  assert.match(fs.readFileSync(path.join(u.L.state, 'code', 'use', 'rust', 'hook', 'unbuilt'), 'utf8'), /^the hook part's cov variant is not built for its source .*: norn code use rust build hook\n$/);
  assert.equal(fs.existsSync(path.join(u.st, 'target')), false, 'no build started');
});

test('build.rs: one file in every crate, the source-hash rule of rustbin.mjs sourceHash', () => {
  assert.equal(fs.readFileSync(path.join(srcOf('code'), 'build.rs'), 'utf8'), fs.readFileSync(path.join(srcOf('hook'), 'build.rs'), 'utf8'), 'engine/code-rs/build.rs = engine/hook-rs/build.rs');
  assert.equal(fs.readFileSync(path.join(srcOf('jobguard'), 'build.rs'), 'utf8'), fs.readFileSync(path.join(srcOf('hook'), 'build.rs'), 'utf8'), 'engine/jobguard-rs/build.rs = engine/hook-rs/build.rs');
});
test('real cargo: two sources of one part into one store - A B A; A B, A\'s entry deleted, A; A and B at once - each stored file answers its own source', async t => {
  cargoOn();
  RUST_PARTS.tiny = { dir: 'tiny-rs', bin: 'norn-tiny', why: 'a test crate', cc: false };
  t.after(() => { delete RUST_PARTS.tiny; });
  // a lock without cargo's header comment: a cargo call that may write it (a clean without --locked) adds the header, so the source
  // changes and its binary is looked for under another name
  const d = mkTmp('rbc-'), src = n => path.join(d, n, 'engine', 'tiny-rs'), lock = 'version = 4\n\n[[package]]\nname = "norn-tiny"\nversion = "0.1.0"\n';
  for (const n of ['a', 'b']) {
    fs.mkdirSync(path.join(src(n), 'src'), { recursive: true });
    fs.writeFileSync(path.join(src(n), 'Cargo.toml'), '[package]\nname = "norn-tiny"\nversion = "0.1.0"\nedition = "2021"\n');
    fs.writeFileSync(path.join(src(n), 'Cargo.lock'), lock);
    fs.copyFileSync(path.join(srcOf('hook'), 'build.rs'), path.join(src(n), 'build.rs'));
    fs.writeFileSync(path.join(src(n), 'src', 'main.rs'), `fn main() {\n    if std::env::args().nth(1).as_deref() == Some("version") {\n        print!("{{\\"crate\\":\\"0.1.0\\",\\"store_schema\\":null,\\"source\\":\\"{}\\"}}", env!("NORN_SOURCE"));\n    } else {\n        print!("${n}");\n    }\n}\n`);
    for (const [f, b] of Object.entries(VECTOR)) { fs.mkdirSync(path.dirname(path.join(src(n), f)), { recursive: true }); fs.writeFileSync(path.join(src(n), f), b); }
  }
  const answers = (n, store) => spawnSync(binOf('tiny', { src: src(n), store }), [], { encoding: 'utf8', windowsHide: true }).stdout;
  const err = s => process.stderr.write(s + '\n'), s1 = path.join(d, 's');
  for (const [n, built] of [['a', true], ['b', true], ['a', false]]) {
    const r = ensurePart('tiny', { src: src(n), store: s1, err });
    assert.deepEqual(r, { ok: true, built }, r.why);
    assert.equal(answers(n, s1), n, `after ${n}: its stored file answers its own source`);
  }
  for (const n of ['a', 'b']) {
    const v = JSON.parse(spawnSync(binOf('tiny', { src: src(n), store: s1 }), ['version'], { encoding: 'utf8', windowsHide: true }).stdout);
    assert.deepEqual(v, { crate: '0.1.0', store_schema: null, source: sourceHash(src(n)) }, 'the vector: build.rs (Rust) = sourceHash (JavaScript)');
  }
  fs.rmSync(binOf('tiny', { src: src('a'), store: s1 }));
  assert.deepEqual(ensurePart('tiny', { src: src('a'), store: s1, err }), { ok: true, built: true });
  assert.equal(answers('a', s1), 'a', 'A rebuilt after B: A\'s, never B\'s called fresh');
  assert.equal(answers('b', s1), 'b');
  const s2 = path.join(d, 't'), both = await Promise.all(['a', 'b'].map(n => ensurePartAsync('tiny', { src: src(n), store: s2, err })));
  assert.deepEqual(both, [{ ok: true, built: true }, { ok: true, built: true }], both.map(r => r.why).join('; '));
  assert.equal(answers('a', s2), 'a'); assert.equal(answers('b', s2), 'b');
  for (const n of ['a', 'b']) assert.equal(fs.readFileSync(path.join(src(n), 'Cargo.lock'), 'utf8'), lock, 'no cargo call wrote the source\'s Cargo.lock');
});

// NORN-PART-PROOF: the real norn-hook (seconds to build: no dependencies) of this engine into a temp store. Its `version` answers its
// source hash; a copy of it under another source's name (B: the same crate with one line more) is refused, both hashes named, and
// ensurePart replaces it. While a process runs that copy, Windows cannot replace it (the ONE reason, the entry left as it was); the
// next ensure after the process ends does. Other systems replace a running file
test('real cargo: norn-hook answers its source hash; a copy under another source\'s name is refused naming both, and ensurePart replaces it', async () => {
  cargoOn();
  const d = mkTmp('rbh-'), store = path.join(d, 's'), A = srcOf('hook'), B = path.join(d, 'b', 'hook-rs'), err = s => process.stderr.write(s + '\n');
  fs.cpSync(A, B, { recursive: true, filter: s => path.basename(s) !== 'target' });
  fs.appendFileSync(path.join(B, 'src', 'main.rs'), '// another source\n');
  const ask = exe => JSON.parse(spawnSync(exe, ['version'], { encoding: 'utf8', windowsHide: true }).stdout);
  const exeA = binOf('hook', { src: A, store }), exeB = binOf('hook', { src: B, store }), hA = sourceHash(A), hB = sourceHash(B);
  const a = ensurePart('hook', { src: A, store, err });
  assert.deepEqual(a, { ok: true, built: true }, a.why);
  assert.deepEqual(ask(exeA), { crate: '0.1.0', store_schema: null, source: hA });
  fs.copyFileSync(exeA, exeB);
  assert.equal(partProblem('hook', { src: B, exe: exeB }), `norn-hook at ${fwd(exeB)} is not this source's binary: it answers source ${hA}, its name says ${hB}`);
  const live = spawn(exeB, ['scope', '--state', d, '--node', 'x', '--norn', 'x'], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });   // waits on its stdin
  await once(live, 'spawn');
  const r = ensurePart('hook', { src: B, store, err });
  if (process.platform === 'win32') {
    assert.equal(r.ok, false);
    assert.match(r.why, new RegExp(`^norn-hook \\(.*\\) built, but the wrong binary at ${esc(fwd(exeB))} could not be replaced \\(E[A-Z]+\\): `));
    assert.equal(ask(exeB).source, hA, 'left as it was');
  } else { assert.deepEqual(r, { ok: true, built: true }, r.why); }
  live.stdin.end(); await once(live, 'exit');
  const again = ensurePart('hook', { src: B, store, err });
  assert.deepEqual(again, { ok: true, built: process.platform === 'win32' }, again.why);
  assert.deepEqual(ask(exeB), { crate: '0.1.0', store_schema: null, source: hB });
  assert.equal(partProblem('hook', { src: B, exe: exeB }), null);
});
