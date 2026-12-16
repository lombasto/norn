// F39: fault the two Windows run helpers in disposable builds only. Stop at the return from CreateProcess, before even the
// first post-create call: killing a helper after the child has run cannot expose a gap before assignment.
// reads: engine/jobguard-rs/src/main.rs, engine/lib/jobguard.cs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { boundedSync, boundedAsync } from '../engine/lib/bounded.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const read = f => fs.readFileSync(new URL(`../engine/${f}`, import.meta.url), 'utf8');
// On a regression never abandon the unguarded child: terminate just that handle and report 43 instead of 42.
function instrument(src, rust) {
  const start = src.indexOf(rust ? 'fn run()' : 'static int Run(');
  assert.ok(start >= 0);
  let body = src.slice(start);
  const edit = (pattern, change) => { assert.match(body, pattern); body = body.replace(pattern, change); };
  if (rust) {
    edit(/let job = CreateJobObjectW\(.*;/, `$&
        let fault = std::env::var("JG_FAULT").unwrap();
        if fault == "setup" { CloseHandle(job); }`);
    edit(/if CreateProcessW\([\s\S]*?\n        }/, `$&
        std::fs::write("pid", pi.pid.to_string()).unwrap();
        if fault == "interrupt" {
            extern "system" {
                fn IsProcessInJob(p: Handle, j: Handle, member: *mut i32) -> i32;
                fn TerminateProcess(p: Handle, code: u32) -> i32;
            }
            let mut member = 0;
            if IsProcessInJob(pi.process, job, &mut member) == 0 || member == 0 {
                TerminateProcess(pi.process, 1);
                std::process::exit(43);
            }
            std::process::exit(42);
        }`);
    // A resume on the run path must not be needed. Make any such call fail without affecting CloseHandle.
    body = body.replace(/ResumeThread\(pi.thread\)/g, 'ResumeThread(if fault == "resume" { std::ptr::null_mut() } else { pi.thread })');
    for (const [call, fault] of [['WaitForSingleObject', 'wait'], ['GetExitCodeProcess', 'exit']])
      edit(new RegExp(`${call}\\(pi\\.process,`), `${call}(if fault == "${fault}" { std::ptr::null_mut() } else { pi.process },`);
  } else {
    edit(/IntPtr job = CreateJobObject\(.*;/, `$&
    string fault = Environment.GetEnvironmentVariable("JG_FAULT");
    if (fault == "setup") CloseHandle(job);`);
    edit(/if \(!CreateProcess\([\s\S]*?\n    }/, `$&
    System.IO.File.WriteAllText("pid", pi.pid.ToString());
    if (fault == "interrupt") {
      bool member;
      if (!IsProcessInJob(pi.hProcess, job, out member) || !member) { TerminateProcess(pi.hProcess, 1); return 43; }
      TerminateProcess(GetCurrentProcess(), 42);
    }`);
    body = body.replace(/ResumeThread\(pi.hThread\)/g, 'ResumeThread(fault == "resume" ? IntPtr.Zero : pi.hThread)');
    for (const [call, fault] of [['WaitForSingleObject', 'wait'], ['GetExitCodeProcess', 'exit']])
      edit(new RegExp(`${call}\\(pi\\.hProcess,`), `${call}(fault == "${fault}" ? IntPtr.Zero : pi.hProcess,`);
  }
  return src.slice(0, start) + body;
}

function build(rust) {
  const cwd = mkTmp('meta-jg-build-'), exe = path.join(cwd, 'guard.exe'), file = rust ? 'guard.rs' : 'guard.cs';
  fs.writeFileSync(path.join(cwd, file), instrument(read(rust ? 'jobguard-rs/src/main.rs' : 'lib/jobguard.cs'), rust));
  const csc = ['Framework64', 'Framework'].map(f => path.join(process.env.SystemRoot, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find(f => fs.existsSync(f));
  const env = { ...process.env, CARGO_PKG_VERSION: '0.0.0', NORN_SOURCE: 'fixture' };
  // CI-49742473015: no time cap - a cold rustc on a loaded CI shard (its Rust bins come from cache, so this is its first rustc) passed 60 s;
  // the build waits for the compiler's exit, a hung one is the suite's per-file wall cap (ci-suite FILE_CAP_S)
  const r = spawnSync(rust ? 'rustc' : csc, rust ? ['--edition=2021', file, '-o', exe] : ['-nologo', `-out:${exe}`, file],
    { cwd, env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${r.error || ''}${r.stdout}${r.stderr}`);
  return exe;
}

function gone(pid) {
  try { process.kill(pid, 0); return false; } catch (e) { if (e.code === 'ESRCH') return true; throw e; } // only a missing pid proves exit
}

// CI-49742473015: the builds are setup, not a row under test - built once before the rows, never inside the first row's run
const exes = {};
test.before(() => { if (process.platform === 'win32') for (const name of ['Rust', 'C#']) exes[name] = build(name === 'Rust'); });
for (const name of ['Rust', 'C#']) {
  for (const fault of ['normal', 'setup', 'interrupt', 'resume', 'wait', 'exit', 'timeout', 'missing']) {
    test(`jobguard run ${name}: ${fault}`, { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
      const exe = exes[name];
      for (const run of [boundedSync, boundedAsync]) {
        const cwd = mkTmp('meta-jg-run-'), pidFile = path.join(cwd, 'pid'), env = { ...process.env, JG_FAULT: fault };
        const file = fault === 'missing' ? path.join(cwd, 'absent.exe') : process.execPath;
        const child = ['interrupt', 'wait', 'timeout'].includes(fault) ? 'setTimeout(() => {}, 60000)' : 'process.exit(23)';
        const timeout = fault === 'timeout' ? 1 : fault === 'resume' ? 5000 : 20000;
        const r = await run(file, ['-e', child], { cwd, env, exe, timeout });
        if (fault === 'setup' || fault === 'missing') assert.equal(fs.existsSync(pidFile), false);
        else {
          const pid = Number(fs.readFileSync(pidFile, 'utf8'));
          assert.ok(pid > 0);
          for (let i = 0; i < 200 && !gone(pid); i++) await new Promise(resolve => setTimeout(resolve, 25));
          assert.ok(gone(pid), `child ${pid} outlived ${name} ${fault}`);
        }
        const error = { setup: 'EIO', wait: 'EIO', exit: 'EIO', timeout: 'ETIMEDOUT', missing: 'ENOENT' }[fault];
        assert.equal(r.error?.code, error, `${run.name}: ${r.status} ${r.stderr}`);
        assert.equal(r.status, error ? null : fault === 'interrupt' ? 42 : 23, `${run.name}: ${r.stderr}`);
        if (fault === 'wait' || fault === 'exit') assert.match(r.stderr, fault === 'wait' ? /jobguard-err WaitForSingleObject/ : /jobguard-err GetExitCodeProcess/);
        if (fault === 'timeout') assert.match(r.stderr, /jobguard-timeout 1 ms/);
      }
    });
  }
}
