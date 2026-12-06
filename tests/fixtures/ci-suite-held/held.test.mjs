// close-exit: a file whose node process exits while a detached grandchild still holds its stdout/stderr, for ci-suite's end-on-exit
// bound. Run only by tests/ci-suite.test.mjs, under --test-isolation=none (the grandchild then holds the pipe ci-suite reads, not the
// runner's); the grandchild's pid goes to CI_SUITE_HELD_PID so that test kills it, and it ends by itself in 120 s anyway.
import test from 'node:test';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

test('exits while a grandchild holds its stdio', () => {
  const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120e3)'], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  fs.writeFileSync(process.env.CI_SUITE_HELD_PID, String(g.pid)); g.unref();
});
