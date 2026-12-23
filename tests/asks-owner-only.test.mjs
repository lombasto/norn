// inbox-thread D1 fault 7 (sappers RUN-574, 580, 584, 587 on 2026-12-02): a worker / planner run may not create a question (the role
// table: controller, checkin, launcher) - meant: a run's asks go in its notes and the launcher posts each as ONE question at the run's
// end (runasks.mjs). But that path had no owner-only mark, so a spec's pick for the owner landed as a plain question a check-in may rule
// (DIR-47) - sappers Q-81 was filed "by launcher" without owner_only - and the runs wrote scripts for the controller instead. Chosen
// form (NOTES-D1 DECIDED-7): a notes section headed "Owner-only questions" is an ask section whose questions are posted owner_only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { questionsFor, postRunAsks } from '../engine/lib/runasks.mjs';
import { ownerAsks } from '../engine/lib/laneout.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const run = { kind: 'run', id: 'RUN-9', created: '2026-12-02T18:00:00Z', state: 'exited', data: { lane: 'admin', notes: 'C:/fx/notes/admin/NOTES.md' },
  history: [{ ev: 'start' }, { ev: 'end' }], end: { outcome: 'done' } };
const ask = head => `# NOTES\n\n## ${head}\n\n### Q1. May the admin login tests make a throwaway SSH key in a temp folder?\n\n- yes: two Ed25519 pairs from ssh-keygen, removed at the end (I would take this)\n- no: a mocked key check only\n`;

test('a run\'s "Owner-only questions" section is posted owner_only, one question per ask; a "Questions for the owner" section stays a plain ask', () => {
  const only = questionsFor(run, {}, { dir: 'C:/fx/notes/admin', files: { 'NOTES.md': ask('Owner-only questions') } });
  assert.equal(only.length, 1, 'the owner-only section is an ask section: one question');
  assert.equal(only[0].owner_only, true);
  const plain = questionsFor(run, {}, { dir: 'C:/fx/notes/admin', files: { 'NOTES.md': ask('Questions for the owner') } });
  assert.equal(plain.length, 1);
  assert.equal(plain[0].owner_only, undefined, 'a plain ask is not owner-only (DIR-47: a check-in may rule it)');
});

// inbox-thread S5: the posted record carries the mark (records.mjs NORN-WATCH S3: an open owner_only Q no check-in rules), a lead-in
// line "Owner-only questions:" before a list marks its items too, and a section that says it has none ("None new (checklist 5)",
// NOTES-D1.md) is no ask: the heading alone must not post an owner-only "None" question
test('postRunAsks files an "Owner-only questions" ask with owner_only on the record; a lead-in line marks its list; "None ..." is no ask', () => {
  const root = mkTmp('asks-owner-only-'), state = path.join(root, 'state'), dir = path.join(state, 'notes', 'admin');
  fs.mkdirSync(dir, { recursive: true });
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'admin', stage: 'plan', agent: 'planner', brief: path.join(state, 'b.md'), notes: path.join(dir, 'NOTES.md') } });
  fs.writeFileSync(path.join(dir, 'NOTES.md'), ask('Owner-only questions'));
  record(state, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  assert.equal(postRunAsks(state, 'RUN-1').length, 1);
  const [q] = Object.values(loadState(state).items).filter(i => i.kind === 'question');
  assert.equal(q.by, 'launcher'); assert.equal(q.data.owner_only, true);
  assert.deepEqual(q.data.options.map(o => o.key), ['yes', 'no']); assert.equal(q.data.recommend.key, 'yes');
  const lead = ownerAsks('# NOTES\n## Picks\nOwner-only questions:\n- Which palette for the title screen? (a) warm; (b) cold. I would take (a).\n\nOther prose.\n');
  assert.equal(lead.length, 1); assert.equal(lead[0].owner_only, true);
  assert.deepEqual(ownerAsks('# NOTES\n## Owner-only questions\nNone new (checklist 5). Fault 3 waits on PLAN R1 owner question 1.\n'), []);
  assert.deepEqual(ownerAsks('# NOTES\n## Questions for the owner\n- None.\n'), []);
  assert.equal(ownerAsks('# NOTES\n## Questions for the owner\n- None of the three fits: merge, rebase or squash? (a) merge; (b) squash. I would take (b).\n').length, 1, '"None of" opens a real ask');
});
