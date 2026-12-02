// qsource-para-list (RM-b-84 S5): in a questions section a paragraph followed by a list whose items ALL carry an alternative key is ONE
// question with those options. The fixture is the "Questions for the owner" section of b86-gaps' PLAN.md (2 December 2026): the run end
// of RUN-b-1310 posted one question per list item, each titled with an option's text, and never the question itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerAsks } from '../engine/lib/laneout.mjs';
import { keyedPara } from '../engine/lib/qsource.mjs';

const GAP5 = `## Questions for the owner

Q1 (gap 5). After a pull of the Norn checkout the dashboard keeps running the old code. What should happen?
- (a) Recommended: the dashboard restarts itself within a minute when the pull changed engine code, waiting while a chat answer is in progress. Open pages reload themselves and keep what you typed; a running chat answer is never cut. No click needed.
- (b) The page shows "Norn was updated - Restart" and you press the button.
- (c) One command, \`norn update\`, pulls and restarts. A pull made another way still leaves the old dashboard running.
- (d) Nothing changes: the controller's update tool restarts it after its own pulls.

## Checked and ruled out

- Gap 2 is not the stuck-PR question (deliverables.mjs:443): that one asks the owner after policy.pr.stuck_h (72 h); it does not ask GitHub again.
`;

test('the gap-5 section is ONE question: the paragraph its text, the four keyed items its options, "Recommended:" marks (a)', () => {
  const asks = ownerAsks(GAP5);
  assert.equal(asks.length, 1);
  const [q] = asks;
  assert.equal(q.kind, 'ruling');
  assert.equal(q.line, 3);
  assert.equal(q.text, 'After a pull of the Norn checkout the dashboard keeps running the old code. What should happen?', 'the "Q1 (gap 5)." label is cut');
  assert.deepEqual(q.options.map(o => o.key), ['a', 'b', 'c', 'd']);
  assert.deepEqual(q.options.filter(o => o.rec).map(o => o.key), ['a']);
  assert.match(q.options[0].text, /^the dashboard restarts itself within a minute/, '"Recommended:" is no part of the option');
  assert.equal(q.options[1].text, 'The page shows "Norn was updated - Restart" and you press the button.');
  assert.equal(q.options[3].text, "Nothing changes: the controller's update tool restarts it after its own pulls.");
});

test('two paragraphs in one section, each with its keyed list, are two questions with their own options', () => {
  const asks = ownerAsks(`## Open for the owner

Which cap should the queue use?
- a) two runs
- b) four runs (recommended)

Where does the report go?
Option A: the lane's notes folder
Option B: the project's docs
`.replace(/^Option/gm, '- Option'));
  assert.deepEqual(asks.map(a => [a.text, a.options.map(o => `${o.key} ${o.text}${o.rec ? ' *' : ''}`)]), [
    ['Which cap should the queue use?', ['a two runs', 'b four runs *']],
    ['Where does the report go?', ["A the lane's notes folder", "B the project's docs"]],
  ]);
});

test('a list whose items carry no key stays one question per item; prose before it is no question', () => {
  const asks = ownerAsks(`## Open for the owner

Two things wait on you.
- Whether to keep the old chip.
- Whether the cap is two runs.
`);
  assert.deepEqual(asks.map(a => [a.text, a.options]), [['Whether to keep the old chip.', undefined], ['Whether the cap is two runs.', undefined]]);
  const [sub] = ownerAsks('## Open for the owner\n\n### Q1. The cap\n\nWhich cap?\n- (a) two runs\n- (b) four runs\n');
  assert.deepEqual(sub.options.map(o => o.key), ['a', 'b'], 'under a sub-heading the keyed list stays its options');
  assert.equal(keyedPara(['Two things.', '- (a) one', '- two'], 0, 3), null, 'one item without a key: no option list');
});
