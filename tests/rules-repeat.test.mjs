// RM-b-87 S8 owner report (2026-12-02): the repeat detector said "said 5 times" for solve-shack DIR-32..36, which are ONE directive
// written five times (each superseded by the next), clustered Norn's own "Fix all (DEC-n)" directives (DIR-8/11/20/23), and named a
// rule line ("it is line N of CLAUDE.md") whose words barely overlap. Now: a correction counts once per chain, only the owner's
// words count (no machine-made directive, no revoked / expired one), a cluster of near copies asks to fold them into the newest, and
// a rule line is named only above a believed match. Pure: ruleLedger on a temp rule file and folded items built here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { ruleLedger, RULE_MATCH_J } from '../engine/lib/rules.mjs';

const T = '2026-12-01T10:00:00Z';
const dir = (n, text, o = {}) => ({ id: `DIR-${n}`, kind: 'directive', state: 'active', created: `2026-11-${String(10 + n % 20).padStart(2, '0')}T10:00:00Z`, by: 'owner', history: [], data: { text, via: 'chat', ...(o.data || {}) }, ...o.it });
const items = (...ds) => Object.fromEntries(ds.map(d => [d.id, d]));
function ledger(its, rule = '- Never add attribution trailers to a commit message.') {
  const d = mkTmp('rules-repeat-'), f = path.join(d, 'CLAUDE.md');
  fs.writeFileSync(f, `# Rules\n${rule}\n`);
  return ruleLedger([{ id: 'r1', path: f, kind: 'repo', exists: true, chars: 200 }], { items: its, now: Date.parse(T), tracked: () => false });
}
const ZOOM = '## 10. Graph zoom / pan is slow: no hardware acceleration in the graph view; the canvas redraws every node on each wheel tick. Render the graph on the GPU layer and batch the redraws.';
const TRAIL = ['no attribution trailers on commits, I said this already', 'again: commits carry no attribution trailers', 'still seeing attribution trailers on commit messages - never add them'];

test('a supersede chain counts once: DIR-32..36 (one directive written five times) is no cluster; its live end joins a real one', () => {
  const chain = [32, 33, 34, 35, 36].map(n => dir(n, ZOOM, { it: n < 36 ? { state: 'superseded', superseded_by: `DIR-${n + 1}` } : {} }));
  assert.equal(ledger(items(...chain)).cards.length, 0, 'four older wordings of one directive are not four repeats');
  const ts = TRAIL.map((t, i) => dir(40 + i, t));
  const tchain = [dir(38, TRAIL[0], { it: { state: 'superseded', superseded_by: 'DIR-39' } }), dir(39, TRAIL[0] + ' - no Co-Authored-By either', { it: { state: 'superseded', superseded_by: 'DIR-40' } })];
  const c = ledger(items(...chain, ...ts, ...tchain)).cards;
  assert.equal(c.length, 1);
  assert.match(c[0].why, /said 3 times \(DIR-40, DIR-41, DIR-42\)/, 'the chain DIR-38 -> 39 -> 40 stands as DIR-40 alone');
});

test("Norn's own directives are no correction: Fix all (data.fixall), a card approval, an audit hunk accept, a fixer verdict", () => {
  const fix = [8, 11, 20, 23].map((n, i) => dir(n, `Fix all (DEC-${n + 1}): the engine starts the fixer by code (1 run of at most 8 findings) on ${3 + i} finding(s). A check-in never reads these ids. It drafts every change and edits nothing. A-1${n} A-2${n}`, { data: { fixall: `DEC-${n + 1}`, findings: [`A-1${n}`] }, it: { by: 'dashboard' } }));
  assert.equal(ledger(items(...fix)).cards.length, 0, 'the Fix all boilerplate never clusters');
  const audit = [1, 2, 3].map(n => dir(n, `Apply audit hunk (advisory A-00${n}, audit RUN-${n}) to CLAUDE.md: the attribution trailers line is stale. Patch:\n- x\n- apply it as one commit; the next 3 runs are watched for the failure it might cause.`, { it: { by: 'dashboard' } }));
  const verdict = [4, 5, 6].map(n => dir(n, `Apply the fixer hunks of RUN-${n} (Fix all DIR-8, DEC-9): 2 hunk(s) in engine/a.mjs. The diffs are the \`### file:line\` blocks of notes/x.md. Apply the 2 as written attribution trailers.`, { it: { by: 'dashboard' } }));
  const fold = [7, 9, 10].map(n => dir(n, `Fold (advisory A-0${n}, the repeat detector): the same directive said 2 times (DIR-1, DIR-2) attribution trailers commits. Draft: norn rec supersede`, { it: { by: 'dashboard' } }));
  assert.equal(ledger(items(...audit, ...verdict, ...fold)).cards.length, 0);
});

test('a revoked or expired directive is no longer the owner\'s wish; a done one still counts', () => {
  const rev = TRAIL.map((t, i) => dir(1 + i, t, { it: { state: 'revoked' } }));
  assert.equal(ledger(items(...rev)).cards.length, 0, 'revoked');
  const exp = TRAIL.map((t, i) => dir(1 + i, t, { data: { expires_utc: '2026-11-30T00:00:00Z' } }));
  assert.equal(ledger(items(...exp)).cards.length, 0, 'expired before now');
  const live = TRAIL.map((t, i) => dir(1 + i, t, { data: { expires_utc: '2027-01-01T00:00:00Z' }, it: i ? {} : { state: 'done' } }));
  assert.match(ledger(items(...live)).cards[0]?.why || '', /said 3 times/, 'not yet expired, and done = carried out, still said');
});

test('near copies of one directive: the card asks to fold them into the newest, not to make a rule; different wordings still ask for enforcement', () => {
  const same = [3, 7, 12].map((n, i) => dir(n, `The graph zoom and pan is slow because there is no hardware acceleration in the graph view; render it on the GPU layer${i ? ' please' : ''}.`));
  const c = ledger(items(...same)).cards;
  assert.equal(c.length, 1);
  assert.match(c[0].why, /^the same directive said 3 times \(DIR-3, DIR-7, DIR-12\)/);
  assert.match(c[0].why, /fold them into DIR-12/i);
  assert.doesNotMatch(c[0].why, /Make it|still broken/);
  assert.match(c[0].fix.action, /supersede the older by DIR-12; one directive stays$/);
  assert.match(c[0].fix.patch, /norn rec supersede DIR-3 --by DIR-12/);
  assert.match(c[0].fix.patch, /norn rec supersede DIR-7 --by DIR-12/);
  assert.match(c[0].approve, /^Fold \(advisory A-[0-9a-f]+, the repeat detector\): the same directive said 3 times/);
  const diff = ledger(items(...TRAIL.map((t, i) => dir(1 + i, t)))).cards;
  assert.match(diff[0].why, /^said 3 times .*Make it a Norn merge gate\?$/);
  assert.match(diff[0].approve, /^Enforce \(advisory /);
});

test('a rule line is named only above the match floor; a weak overlap says no rule line says it yet', () => {
  const ts = items(...TRAIL.map((t, i) => dir(1 + i, t)));
  const strong = ledger(ts).cards[0];
  assert.match(strong.why, /it is line 2 of CLAUDE\.md, and still broken/);
  assert.equal(strong.severity, 'medium');
  const weak = ledger(ts, '- Never let a long review thread wander: the attribution trailers of each finding, every commit hash and the messages of the reviewers must stay listed in the report, sorted by file, with the owner told which items were skipped and why the queue waited.').cards[0];
  assert.ok(weak.match.n >= 3 && weak.match.j < RULE_MATCH_J, 'it shares 3 words, below the floor');
  assert.match(weak.why, /no rule line says it yet/);
  assert.equal(weak.severity, 'low');
  assert.ok(RULE_MATCH_J > 0 && RULE_MATCH_J < 1);
});
