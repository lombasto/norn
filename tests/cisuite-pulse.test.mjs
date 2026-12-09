// CI 47077236880: the Windows suite job lost its runner after 53 min in the suite step and GitHub kept no log, so nothing named what ran.
// The pulse: every --pulse S seconds ci-suite prints one line - the files running and for how long, how many are done, the machine's free
// memory and the processes still under the suite - so a lost runner's live log names the file, the memory or the process pile it died on.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pulseLine, suiteEnv } from '../engine/lib/cisuite.mjs';
import './helpers/tmp.mjs';   // the test owner: the ci-suite this file starts takes no machine gate lock and no calling run's identity

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = path.join(REPO, 'engine', 'bin', 'ci-suite.mjs');
const GB = 2 ** 30;

test('pulseLine: elapsed, the running files longest first with their minutes, done of all, free of total memory, the processes under the suite', () => {
  const now = 1_000_000_000;
  assert.equal(pulseLine({ t0: now - 754_000, now, running: [['tests/a.test.mjs', now - 30_000], ['tests/b.test.mjs', now - 400_000]], done: 7, total: 9,
    freeMem: 1.5 * GB, totalMem: 16 * GB, procs: 12 }),
    'ci-suite: pulse 12.6 min: 2 running (tests/b.test.mjs 6.7 min, tests/a.test.mjs 0.5 min), 7 of 9 done, memory free 1.5 of 16.0 GB, 12 process(es) under the suite');
  assert.equal(pulseLine({ t0: now, now, running: [], done: 0, total: 3, freeMem: GB, totalMem: 2 * GB, procs: null }),
    'ci-suite: pulse 0.0 min: 0 running, 0 of 3 done, memory free 1.0 of 2.0 GB, processes not listed');
});

test('ci-suite --pulse S: a pulse line names the hung file while it runs, and on Windows a tcp line; --pulse 0 or no number is a usage error', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [CI, '--file-cap', '4', '--pulse', '1', 'tests/fixtures/ci-suite-hang/*.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: suiteEnv(process.env), timeout: 90000, windowsHide: true });
  assert.equal(r.error, undefined, 'the suite itself ended');
  assert.match(r.stdout, /ci-suite: pulse \d+\.\d min: 1 running \(tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs \d+\.\d min\), 1 of 2 done, memory free \d+\.\d of \d+\.\d GB, (\d+ process\(es\) under the suite|processes not listed)/, r.stdout);
  // CI 48411212189: on Windows each tick also counts the machine's TCP sockets (engine/lib/tcpcount.mjs); elsewhere no line
  if (process.platform === 'win32') assert.match(r.stdout, /^ci-suite: tcp \d+\.\d min: \d+ \((?:[A-Z0-9_]+ \d+(?:, )?)+\)/m, r.stdout);
  else assert.doesNotMatch(r.stdout, /ci-suite: tcp/);
  for (const v of ['0', 'x']) {
    const bad = spawnSync(process.execPath, [CI, '--pulse', v, 'tests/fixtures/ci-suite-hang/ok.test.mjs'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /--pulse needs a number of seconds > 0/);
  }
});
