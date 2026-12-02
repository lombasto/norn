// inbox-thread D1 fault 7 (sappers RUN-574, 580, 584, 587 on 2026-12-02): a worker / planner run may not create a question (the role
// table: controller, checkin, launcher) - meant: a run's asks go in its notes and the launcher posts each as ONE question at the run's
// end (runasks.mjs). But that path had no owner-only mark, so a spec's pick for the owner landed as a plain question a check-in may rule
// (DIR-47) - sappers Q-81 was filed "by launcher" without owner_only - and the runs wrote scripts for the controller instead. Chosen
// form (NOTES-D1 DECIDED-7): a notes section headed "Owner-only questions" is an ask section whose questions are posted owner_only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { questionsFor } from '../engine/lib/runasks.mjs';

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
