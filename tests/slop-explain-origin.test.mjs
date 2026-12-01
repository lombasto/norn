// RM-27 S2: a SloppaChoppa finding on a generated file (a K14 pack `norn gen` writes) or a test fixture says so, and what that means
// for fixing it; ONE function (slop/classes.mjs originOf) decides from the path, every place that tells a finding reads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { originOf } from '../engine/lib/slop/classes.mjs';
import { explainLines, explained, findingLine, waiverCmd } from '../engine/lib/slop/host.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const pack = 'C:/Users/x/state/norn/packs/implementer.claude.md';   // the K14 file: gen's own pack target, absolute

test('originOf: a K14 pack is generated, a test fixture is a fixture, plain code has none', () => {
  assert.equal(originOf(pack), 'generated');
  assert.equal(originOf('package-lock.json'), 'generated');
  assert.equal(originOf('tests/fixtures/runs/banner.log'), 'fixture');
  assert.equal(originOf('engine/lib/x.mjs'), null);
  assert.equal(originOf('tests/x.test.mjs'), null, 'a test is not a fixture');
  assert.equal(originOf('docs/packs.md'), null);
  const dir = mkTmp('slop-origin-');
  assert.equal(originOf(path.join(dir, 'tests', 'fixtures', 'a.json'), dir), 'fixture', 'an absolute path is read from the project dir');
  assert.equal(originOf(path.join(dir, 'engine', 'x.mjs'), dir), null);
});

test('a finding on a generated file carries origin generated and the line: fix the generator, not the file', () => {
  const f = { rule: 'K14', file: pack, line: 0, msg: 'stale', fp: 'f1' }, x = explained(f);
  assert.equal(x.origin, 'generated');
  assert.ok(x.explain?.fix, 'the rule explanation still rides along');
  const ls = explainLines(f), o = ls.filter(l => l.includes('origin:'));
  assert.equal(o.length, 1);
  assert.match(o[0], /origin: generated .*fix the generator or its input, not this file/);
  assert.match(findingLine(f), /\(generated\)/);
});

test('a finding on a fixture says it is test data on purpose and names the waiver path', () => {
  const f = { rule: 'K2', file: 'tests/fixtures/k2/bad.mjs', line: 3, msg: 'x', fp: 'f2' }, x = explained(f);
  assert.equal(x.origin, 'fixture');
  const o = explainLines(f).filter(l => l.includes('origin:'));
  assert.equal(o.length, 1);
  assert.match(o[0], /origin: fixture .*test data on purpose/);
  assert.ok(o[0].includes(waiverCmd(f)), 'the waiver path is named');
  assert.match(findingLine(f), /\(fixture\)/);
});

test('a finding on a plain file carries no origin and no origin line', () => {
  const f = { rule: 'K2', file: 'engine/lib/x.mjs', line: 1, msg: 'x', fp: 'f3' }, x = explained(f);
  assert.equal('origin' in x, false);
  assert.equal(explainLines(f).some(l => l.includes('origin:')), false);
  assert.equal(findingLine(f), 'K2 `engine/lib/x.mjs:1` x [f3]');
});
