// inbox-hang S2: a test file whose one row passes and whose own process then does not exit for a reason inside it - an unref'd Worker
// blocked in a sync read (read-worker.mjs) that node's exit joins: the loop has ended, the 'exit' handler says it. Measured (node 26): a
// Worker in Atomics.wait is ended by the exit's terminate and holds nothing; a sync read on a pipe that never ends (the runner's stdin to
// this subprocess) holds the exit until it ends. Run only by tests/ci-suite.test.mjs; ci-suite kills it at the cap, which ends the pipe.
import '../../helpers/hangprobe.mjs';
import test from 'node:test';
import { Worker } from 'node:worker_threads';

test('passes and leaves an unref\'d worker blocked in a sync read', async () => {
  const w = new Worker(new URL('./read-worker.mjs', import.meta.url)); w.unref();
  await new Promise(r => w.once('message', r));   // it is in the read: an exit before would only terminate a starting worker
});
