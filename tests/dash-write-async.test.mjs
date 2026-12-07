// dash-speed S7 (RM-b-82, DIR-b-37 "talking to the controller does not feel fluid"): while another process holds the records locks a
// lane's append takes (runs + mail), POST /api/requeue and POST /api/chat/send never wait on the dashboard's thread - S2's sleep counter
// (records.mjs lockSleeps) stays 0 - and both writes land once the locks free. A count, not a speed test: the event loop's max-delay
// ceiling is tier H (Q-b-162 "heavy", docs/TESTING.md T3), tests/heavy/dash-loop-delay.test.mjs; the scenario is tests/heavy/dash-hold.mjs.
import test from 'node:test';
import { holdScenario } from './heavy/dash-hold.mjs';

test('S7: a records lock held by another process 500 ms: requeue and chat send take no sleeping lock wait (0 sleeps), both land after it frees', async () => {
  await holdScenario();
});
