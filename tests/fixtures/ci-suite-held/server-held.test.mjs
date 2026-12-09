// inbox-hang S2: a test file whose one row passes and whose own process then does not exit for a reason inside it - a ref'd handle, a
// `net` server left listening (no child, as inbox-live's CI 48208355532 hang). The loop stays held: the probe's timer says it. Run only
// by tests/ci-suite.test.mjs; ci-suite kills it at the cap.
import '../../helpers/hangprobe.mjs';
import test from 'node:test';
import net from 'node:net';

test('passes and leaves a server listening', async () => {
  const s = net.createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r));
});
