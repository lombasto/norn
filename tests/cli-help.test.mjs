// W9B (PLAN-W9 3.3, stage B): a command registers from its module. engine/bin/norn.mjs loads engine/bin/cmd/*.mjs and names no command,
// so the help and every usage must stay byte-equal to main's output before the change (tests/fixtures/cli-help/, written first); a name
// two modules export stops the load; a new file in cmd/ is a command with no other file changed; `norn scope` (the hook of every tool
// call) loads no module outside norn.mjs's import closure. The children run norn.mjs, which this file imports (its pick follows).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { main, mergeCommands } from '../engine/bin/norn.mjs';
import { importsOf } from '../engine/lib/cisuite.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), FX = path.join(REPO, 'tests', 'fixtures', 'cli-help');
const cap = argv => { let out = '', err = ''; const code = main(argv, { PATH: process.env.PATH }, s => { out += s + '\n'; }, s => { err += s + '\n'; }); return { code, out, err }; };
const fx = f => fs.readFileSync(path.join(FX, f), 'utf8');
const nodeEnv = root => { const env = { ...process.env, META_ROOT: root }; delete env.META_STATE; delete env.META_PROJECT; return env; };

test('norn help and norn help --all are byte-equal to the output before W9B', () => {
  assert.equal(cap(['help']).out, fx('help.txt'));
  assert.equal(cap([]).out, fx('help.txt'));
  assert.equal(cap(['help', '--all']).out, fx('help-all.txt'));
});

test('norn <command> --help is byte-equal to the output before W9B for every command that had a usage', () => {
  const usages = JSON.parse(fx('usages.json'));
  assert.ok(Object.keys(usages).length >= 65, 'the fixture holds every command of the old USAGES');
  for (const [name, text] of Object.entries(usages)) {
    assert.equal(cap([name, '--help']).out, text, name);
    assert.equal(cap(['help', name]).out, text, `help ${name}`);
  }
});

test('chat help points at the carry runbook', () => {
  assert.match(cap(['help']).out, /norn chat carry /);
  assert.match(cap(['chat', '--help']).out, /norn chat carry --project P --file F.*docs\/CARRY\.md/);
});

test('an unknown command: the same one line and exit 2 (also for a name off the table that an object has, e.g. constructor)', () => {
  for (const n of ['frobnicate', 'constructor']) {
    const r = cap([n]);
    assert.equal(r.code, 2); assert.equal(r.err, `error: unknown command ${n} - see norn help\n`); assert.equal(r.out, '');
  }
  const h = cap(['help', 'frobnicate']); assert.equal(h.code, 2); assert.equal(h.err, 'error: unknown command frobnicate - see norn help\n');
});

test('main([version]) still answers a number, not a promise (30 test files call main synchronously)', () => {
  const r = cap(['version']); assert.equal(typeof r.code, 'number'); assert.equal(r.code, 0); assert.match(r.out, /^norn \S+ \(/);
  assert.equal(cap(['--version']).out, r.out);
});

test('a name two modules export stops the merge naming both files; a module with no COMMANDS adds none', () => {
  const x = { run: () => 0 };
  assert.throws(() => mergeCommands([{ file: 'a.mjs', mod: { COMMANDS: { x } } }, { file: 'shared.mjs', mod: {} }, { file: 'b.mjs', mod: { COMMANDS: { x } } }]), /command x .*a\.mjs and b\.mjs/);
  assert.deepEqual([...mergeCommands([{ file: 'a.mjs', mod: { COMMANDS: { x } } }, { file: 'shared.mjs', mod: {} }]).keys()], ['x']);
});

test('a file added to a copy of cmd/ with one COMMANDS entry runs and is listed, no other file changed; a second module with a taken name stops the load', () => {
  const root = path.dirname(path.dirname(mkTmp('meta-cli-help-'))), eng = path.join(root, 'engine');
  fs.cpSync(path.join(REPO, 'engine'), eng, { recursive: true, filter: s => !/[\\/](node_modules|target)$/.test(s) });
  const norn = path.join(eng, 'bin', 'norn.mjs'), run = (...a) => spawnSync(process.execPath, [norn, ...a], { env: nodeEnv(root), encoding: 'utf8', windowsHide: true });
  fs.writeFileSync(path.join(eng, 'bin', 'cmd', 'zz-hello.mjs'), "export const COMMANDS = { hello: { run: (a, e, o) => { o('hello ' + a.join(' ')); return 0; }, usage: 'norn hello <who>', help: [['Machine', 5, 'norn hello                       says hello']] } };\n");
  const r = run('hello', 'there');
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, 'hello there\n');
  assert.match(run('help').stdout, /\nMachine:\n {2}norn hello {23}says hello\n {2}norn project /);
  assert.equal(run('hello', '--help').stdout, 'usage: norn hello <who>\n');
  fs.writeFileSync(path.join(eng, 'bin', 'cmd', 'zz-dup.mjs'), 'export const COMMANDS = { rec: { run: () => 0 } };\n');
  const d = run('help');
  assert.notEqual(d.status, 0); assert.match(d.stderr, /command rec is in two modules: \S*rec\.mjs and \S*zz-dup\.mjs/);
});

test('norn scope (the PreToolUse hook) loads no module outside the import closure of norn.mjs (its // loads: folder included)', () => {
  const dir = mkTmp('meta-cli-scope-'), list = path.join(dir, 'loaded.txt'), pre = path.join(dir, 'pre.mjs');
  fs.writeFileSync(pre, "import { registerHooks } from 'node:module'; import fs from 'node:fs';\nconst seen = new Set();\n"
    + "registerHooks({ load(url, ctx, next) { if (url.startsWith('file:')) seen.add(url); return next(url, ctx); } });\n"
    + 'process.on(\'exit\', () => fs.writeFileSync(process.env.W9B_LOADED, [...seen].join(\'\\n\')));\n');
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(pre).href, path.join(REPO, 'engine', 'bin', 'norn.mjs'), 'scope', 'check', '--run', 'RUN-1', '--state', dir],
    { env: { ...nodeEnv(path.dirname(path.dirname(dir))), W9B_LOADED: list }, input: '', encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const rel = u => path.relative(REPO, fileURLToPath(u)).split(path.sep).join('/');
  const loaded = fs.readFileSync(list, 'utf8').split('\n').filter(u => u.startsWith('file:')).map(rel).filter(f => f.startsWith('engine/'));
  const tracked = execFileSync('git', ['-C', REPO, 'ls-files'], { encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean);
  const read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return ''; } };   // a tracked file deleted in the work tree: it imports nothing
  const closure = new Set(['engine/bin/norn.mjs']), todo = ['engine/bin/norn.mjs'];
  while (todo.length) { const m = todo.pop(); for (const f of importsOf(m, read(m), () => tracked)) if (!closure.has(f)) { closure.add(f); todo.push(f); } }
  assert.ok(loaded.length > 100, `the hook saw the loads (${loaded.length})`);
  assert.deepEqual(loaded.filter(f => !closure.has(f)), [], `${loaded.length} modules loaded, ${closure.size} in the closure`);
});
