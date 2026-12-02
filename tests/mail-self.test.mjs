// inbox-thread D1 fault 8 (norn project, 2026-12-02): the Sappers controller, acting as the norn project's controller, mailed
// role:controller - MAIL-a-523, 524 and 542 went from role:controller@a to role:controller@a. 542 came back on the sender's own
// `mail check` (delivered to it 19:52:48Z); 523 / 524 sat until a check-in took them past policy.mail.checkin_take_min (16:16Z, 22 min).
// A role mailing its own address is a loop: the send is refused and says where such mail goes (role:checkin, or a directive).
import test from 'node:test';
import assert from 'node:assert/strict';
import { sendMail } from '../engine/lib/mail.mjs';
import { RecordError } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

test('mail: a controller sending to role:controller (its own address) is refused, naming role:checkin; to role:checkin it is sent', () => {
  const st = mkTmp('meta-mail-self-');
  assert.throws(() => sendMail(st, { by: 'controller', to: 'role:controller', subject: 'Owner 12-02: four usage features', body: 'b' }),
    e => e instanceof RecordError && e.code === 2 && /role:checkin/.test(e.message));
  assert.equal(sendMail(st, { by: 'controller', to: 'role:checkin', subject: 'Owner 12-02: four usage features', body: 'b' }).data.to, 'role:checkin');
});
