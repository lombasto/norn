// inbox-hang S3: a test file whose one row passes and whose own process then does not exit though at any one moment nothing holds it -
// each time the loop drains, a `beforeExit` handler starts it again (a ref'd 200 ms timer), so between two drains its lists are empty or
// hold one short timer. The probe's beforeExit count and the loop's own row say it. Run only by tests/ci-suite.test.mjs; ci-suite kills
// it at the cap.
import '../../helpers/hangprobe.mjs';
import test from 'node:test';

process.on('beforeExit', () => setTimeout(() => {}, 200));

test('passes and revives the loop each time it drains', () => {});
