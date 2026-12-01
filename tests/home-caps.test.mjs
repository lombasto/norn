// header-agents S4a (RM-a-77, DEC-a-742): each home publishes its effective caps per synced project (<state>/caps.json); the other home
// reads its copy (homes/<h>/caps.json). effectiveCaps is pure; writeCaps rewrites only on a changed value; homeCaps reads a copy or null.
// The publish + fetch between two homes is in tests/sync.test.mjs (its two-home helper).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { effectiveCaps, writeCaps, homeCaps, CAPS_FILE } from '../engine/lib/homecaps.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const T0 = Date.parse('2026-11-30T12:00:00Z'), iso = ms => new Date(ms).toISOString();
const FULL = { max_claude_workers: 4, merge_workers: 2, max_codex: 3, max_astra: 1, max_sol: 2, max_local: 0, weekly_stop_pct: 50, claude_model: 'x',
  project_workers: { kestrel: { reserve_claude_workers: 1, max_claude_workers_project: 3 } } };

test('effectiveCaps: every cap as dispatch enforces it; own caps per executor; the project share; numbers only', () => {
  const c = effectiveCaps({ budget: FULL, project: 'kestrel', home: 'a', now: T0 });
  assert.deepEqual(c, { at: iso(T0), home: 'a', project: 'kestrel', max_claude_workers: 4, merge_workers: 2, max_codex: 3,
    accounts: { max_astra: 1, max_local: 0, max_sol: 2 }, reserve: 1, ceiling: 3 });
  assert.deepEqual(JSON.parse(JSON.stringify(c)), c);
  assert.deepEqual(effectiveCaps({ budget: FULL, project: 'other', home: 'a', now: T0 }).ceiling, 4, 'no share of its own: the machine cap');
  assert.equal(effectiveCaps({ budget: FULL, project: 'other', home: 'a', now: T0 }).reserve, 0);
});

test('effectiveCaps: a budget with no cap = null (no cap); merge slots the default; no share', () => {
  for (const budget of [{}, undefined, null, { max_claude_workers: 'x', max_codex: 1.5, merge_workers: -1 }])
    assert.deepEqual(effectiveCaps({ budget, project: 'kestrel', home: 'b', now: T0 }), { at: iso(T0), home: 'b', project: 'kestrel', max_claude_workers: null,
      merge_workers: 1, max_codex: null, accounts: {}, reserve: 0, ceiling: null });
});

test('writeCaps: writes once, not again for the same values (at alone never rewrites), again when one value changes', () => {
  const st = path.join(mkTmp('home-caps-'), 'state', 'kestrel'), f = path.join(st, CAPS_FILE);
  fs.mkdirSync(st, { recursive: true });
  const c0 = effectiveCaps({ budget: FULL, project: 'kestrel', home: 'a', now: T0 });
  assert.equal(writeCaps(st, c0), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), c0);
  const m0 = fs.statSync(f).mtimeMs, b0 = fs.readFileSync(f, 'utf8');
  assert.equal(writeCaps(st, { ...c0, at: iso(T0 + 3600e3) }), false);
  assert.equal(fs.readFileSync(f, 'utf8'), b0, 'the time of the first write stays');
  assert.equal(fs.statSync(f).mtimeMs, m0);
  const c1 = effectiveCaps({ budget: { ...FULL, max_codex: 5 }, project: 'kestrel', home: 'a', now: T0 + 7200e3 });
  assert.equal(writeCaps(st, c1), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), c1);
  assert.deepEqual(fs.readdirSync(st), [CAPS_FILE], 'no temp file left');
  fs.writeFileSync(f, '{broken');
  assert.equal(writeCaps(st, c1), true, 'a broken file is rewritten');
});

test('homeCaps: the copy of another home, or null (missing, unreadable, not an object)', () => {
  const st = path.join(mkTmp('home-caps-'), 'state', 'kestrel'), f = path.join(st, 'homes', 'a', CAPS_FILE);
  assert.equal(homeCaps(st, 'a'), null, 'an older engine publishes none');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const c = effectiveCaps({ budget: FULL, project: 'kestrel', home: 'a', now: T0 });
  fs.writeFileSync(f, JSON.stringify(c));
  assert.deepEqual(homeCaps(st, 'a'), c);
  for (const bad of ['{broken', '[1,2]', 'null', '7', '"x"']) { fs.writeFileSync(f, bad); assert.equal(homeCaps(st, 'a'), null, bad); }
  assert.equal(homeCaps(st, '../a'), null, 'not a home id');
});
