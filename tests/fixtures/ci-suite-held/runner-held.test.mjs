// inbox-hang S1: held.test.mjs's grandchild under the runner's default process isolation, for ci-suite's HANG line. Every row passes and
// the file's subprocess ends, but its detached grandchild inherits the subprocess's stdout/stderr - the runner's pipe to it - so the
// `node --test` runner waits on that pipe to the cap. Run only by tests/ci-suite.test.mjs; the grandchild's pid goes to
// CI_SUITE_HELD_PID (that test kills it) and it ends by itself in 120 s anyway. Its command line names the home dir and the user name,
// as a CI runner's paths do (CI 48216033130: user `runner`): the HANG line must carry neither.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';

test('passes while a grandchild takes over its stdio', () => {
  const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120e3)', os.homedir(), os.userInfo().username], { detached: true, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  fs.writeFileSync(process.env.CI_SUITE_HELD_PID, String(g.pid)); g.unref();
});
