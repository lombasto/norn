// META-TEND P5 check 20: read evidence from the session transcripts (Read with offset / limit, a Skill call, a shell read) and the
// decisions that cite a file (its line too); never read + never cited in the window = a prune advisory (never a delete). Sandbox only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { readEvidence, paraMarks, transcriptReads, touchedPaths, touchKey, COLD_DAYS } from '../engine/lib/readev.mjs';
import { record, loadState } from '../engine/lib/records.mjs';

after(cleanTmp);
const NOW = Date.parse('2026-11-14T12:00:00.000Z');
const use = (ts, name, input) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id: 'm' + Math.random(), content: [{ type: 'tool_use', id: 't', name, input }] } });

test('readEvidence: reads (whole / a range), skills, shell reads and decision cites per file; never read + never cited = a prune advisory', () => {
  const t = mkTmp('meta-readev-'), root = path.join(t, 'repo').replace(/\\/g, '/'), state = path.join(t, 'state');
  fs.mkdirSync(state, { recursive: true });
  const rows = [
    { id: 'r1', path: `${root}/docs/design.md`, exists: true, load: 'on-demand', kind: 'repo' },
    { id: 'r2', path: `${root}/rules/common.md`, exists: true, load: 'on-demand', kind: 'rules' },
    { id: 'r3', path: `${root}/.claude/skills/tend/SKILL.md`, exists: true, load: 'on-demand', kind: 'skill' },
    { id: 'r4', path: `${root}/docs/old-notes.md`, exists: true, load: 'on-demand', kind: 'repo' },
    { id: 'r5', path: `${root}/CLAUDE.md`, exists: true, load: 'session', kind: 'repo' },
  ];
  const tr = path.join(t, 'sess.jsonl');
  fs.writeFileSync(tr, [
    use('2026-11-10T10:00:00.000Z', 'Read', { file_path: `${root}/docs/design.md`.replace(/\//g, '\\'), offset: 10, limit: 5 }),
    use('2026-11-11T10:00:00.000Z', 'Read', { file_path: `${root}/docs/design.md` }),
    use('2026-11-12T10:00:00.000Z', 'Skill', { skill: 'tend' }),
    use('2026-09-01T10:00:00.000Z', 'Read', { file_path: `${root}/docs/old-notes.md` }),   // older than 30 days: no evidence
    use('2026-11-12T11:00:00.000Z', 'Bash', { command: `sed -n '1,40p' ${root}/rules/common.md` }),
    JSON.stringify({ type: 'user', message: { content: 'docs/old-notes.md is mentioned, not opened' } }), ''].join('\n'));
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'x', question: 'which rule', choice: 'per rules/common.md l.3', why: 'the rule says so' } }, { now: () => new Date('2026-11-13T10:00:00.000Z') });
  const ev = readEvidence(rows, { root, state }, { items: loadState(state).items, files: [tr], now: NOW });
  assert.equal(ev.transcripts, 1);
  assert.deepEqual(ev.files.r1.ranges, [[10, 14], null]); assert.equal(ev.files.r1.reads, 2); assert.equal(ev.files.r1.last, '2026-11-11T10:00:00.000Z');
  assert.equal(ev.files.r3.reads, 1, 'the Skill call = its SKILL.md read');
  assert.equal(ev.files.r2.reads, 1); assert.deepEqual(ev.files.r2.cites, [{ id: 'DEC-1', line: 3 }]);
  assert.equal(ev.files.r4.reads, 0);
  assert.deepEqual(ev.advisories.map(a => [a.check, a.key, a.row, a.severity, a.fix.tier]), [[20, 'never-read', 'r4', 'low', 'card']], 'on-demand only: CLAUDE.md loads every session');
  assert.match(ev.advisories[0].fix.action, /Norn deletes nothing/);
  assert.match(ev.advisories[0].why, /never read in the 5 days the transcripts cover \(1 session transcripts\)/, 'the span the evidence covers, said plainly'); assert.equal(ev.covered_days, 5);
  assert.deepEqual(paraMarks({ line: 12, end: 20 }, ev.files.r1), { read: 2, cited: [] });
  assert.deepEqual(paraMarks({ line: 1, end: 9 }, ev.files.r1), { read: 1, cited: [] });
  assert.deepEqual(paraMarks({ line: 2, end: 4 }, ev.files.r2), { read: 1, cited: ['DEC-1'] });
  assert.equal(readEvidence(rows, { root, state }, { files: [], now: NOW }).advisories.length, 0, 'no transcript = no claim');
  // bug 4: a worker reads its worktree's copy - that is a read of the project's file (its repo-relative path)
  const wt = path.join(t, 'wt.jsonl');
  fs.writeFileSync(wt, [use('2026-11-13T09:00:00.000Z', 'Read', { file_path: `${t}/state/wt/lane-a/docs/old-notes.md`.replace(/\//g, '\\') }), use('2026-11-13T09:01:00.000Z', 'Read', { file_path: `${t}/elsewhere/docs/old-notes.md` }), ''].join('\n'));
  assert.equal(readEvidence(rows, { root, state }, { files: [wt], now: NOW }).files.r4.reads, 1, 'the worktree copy counts; another checkout outside a worktree does not');
  // appended lines are read on the next call (the cache keeps the offset)
  fs.appendFileSync(tr, use('2026-11-13T10:00:00.000Z', 'Read', { file_path: `${root}/docs/old-notes.md` }) + '\n');
  assert.equal(transcriptReads(tr).filter(e => e[1] === 'read').length, 4);
});

// a rules file was said to go to "every full check-in"; two of three worker runs had opened it too: their briefs name it
test('how many worker runs opened a file: each run once, however often it reads; a check-in, a merge run and the reads in total apart', () => {
  const t = mkTmp('meta-readev-'), root = path.join(t, 'repo').replace(/\\/g, '/'), state = path.join(t, 'state'), rows = [{ id: 'r1', path: `${root}/rules/RULES.md`, exists: true, load: 'checkin', kind: 'rules' }];
  fs.mkdirSync(state, { recursive: true });
  for (const [name, d] of Object.entries({ a: { kind: 'worker', stage: 'S1' }, b: { kind: 'worker', stage: 'S2' }, c: { kind: 'checkin' }, m: { kind: 'worker', stage: 'MERGE' } })) {
    const transcript = path.join(t, `${name}.jsonl`); fs.writeFileSync(transcript, Array(2).fill(use('2026-11-13T10:00:00.000Z', 'Read', { file_path: rows[0].path })).join('\n') + '\n');
    record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'x', transcript, ...d } }, { now: () => new Date('2026-11-13T09:00:00.000Z'), run: null });
  }
  const ev = readEvidence(rows, { root, state }, { items: loadState(state).items, now: NOW });
  assert.deepEqual([ev.transcripts, ev.files.r1.reads, ev.files.r1.workers], [4, 8, 2]);
});

test('touchedPaths (doc-findings-view S4): reads AND edits in the cold window, keyed repo-relative (a worktree copy too); the window cut to what the transcripts cover', () => {
  const t = mkTmp('meta-touch-'), root = path.join(t, 'repo').replace(/\\/g, '/'), p ={ root, state: path.join(t, 'state') };
  assert.equal(COLD_DAYS, 14, 'DEC-b-226 Q4 = B');
  const tr = path.join(t, 'a.jsonl');
  fs.writeFileSync(tr, [
    use('2026-10-01T10:00:00.000Z', 'Read', { file_path: `${root}/docs/old.md` }),   // 44 days before NOW: the transcripts cover 14+ days, the window is 14
    use('2026-11-10T10:00:00.000Z', 'Read', { file_path: `${root}/engine/lib/a.mjs`.replace(/\//g, '\\') }),
    use('2026-11-11T10:00:00.000Z', 'Edit', { file_path: `${t}/state/wt/lane-a/engine/lib/b.mjs`, old_string: 'x', new_string: 'y' }),
    use('2026-11-12T10:00:00.000Z', 'Write', { file_path: 'C:/w/notes/x.md', content: '' }),
    use('2026-11-12T11:00:00.000Z', 'NotebookEdit', { notebook_path: `${root}/nb/n.ipynb` }),
    use('2026-11-12T12:00:00.000Z', 'Grep', { pattern: 'x', path: `${root}/engine/lib/c.mjs` }), ''].join('\n'));
  const r = touchedPaths(p, { files: [tr], now: NOW });
  assert.deepEqual([...r.paths.keys()].sort(), ['c:/w/notes/x.md', 'engine/lib/a.mjs', 'engine/lib/b.mjs', 'nb/n.ipynb'], 'reads + edits; a Grep is no read; older than 14 days: out');
  assert.equal(r.days, 14); assert.equal(r.covered_days, 14); assert.equal(r.transcripts, 1);
  assert.deepEqual(transcriptReads(tr).filter(e => e[1] === 'edit').map(e => e[2].split('/').pop()), ['b.mjs', 'x.md', 'n.ipynb']);
  // a machine that kept 5 days of transcripts: the window is those 5 days, said so
  const short = path.join(t, 'b.jsonl');
  fs.writeFileSync(short, [use('2026-11-09T13:00:00.000Z', 'Read', { file_path: `${root}/a.md` }), ''].join('\n'));
  const s = touchedPaths(p, { files: [short], now: NOW });
  assert.equal(s.days, 5); assert.equal(s.covered_days, 5);
  assert.deepEqual(touchedPaths(p, { files: [], now: NOW }), { days: 14, covered_days: 0, transcripts: 0, paths: new Map() }, 'no transcript: the full window, nothing touched');
  assert.equal(touchKey(`${root}/X/Y.md`, p), 'x/y.md'); assert.equal(touchKey('D:/elsewhere/z.md', p), 'd:/elsewhere/z.md');
  // a project whose state folder is in its own repo (Norn's): its lanes' worktrees lie below its root, and their files are still the repo's
  assert.equal(touchKey(`${root}/state/norn/wt/lane-a/CLAUDE.md`, { root, state: `${root}/state/norn` }), 'claude.md'); assert.equal(touchKey(`${root}/.claude/worktrees/fix-1/engine/a.mjs`, p), 'engine/a.mjs');
});
