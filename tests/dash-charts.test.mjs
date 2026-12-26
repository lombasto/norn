// UX review 6: a time chart says what it plots - a labelled 0 baseline, the top of the y axis with its unit, the first / last point and
// the period on the x axis - and a ranked list of bars can carry one limit as a tick on every bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bars, lines } from '../engine/dash/widgets.mjs';

const yax = h => [...h.matchAll(/<div class="wyax[^>]*><span>([^<]*)<\/span><span>([^<]*)<\/span><\/div>/g)].map(m => [m[1], m[2]]);
const xax = h => [...h.matchAll(/<div class="wcolax small mute"><span>([^<]*)<\/span><span>([^<]*)<\/span><span>([^<]*)<\/span><\/div>/g)].map(m => m.slice(1));

test('lines: the y axis runs from a labelled 0 to the largest value with its unit; the x axis names the ends and the number of days; the aria label names the dates', () => {
  const days = ['2026-11-01', '2026-11-02'], h = lines([{ key: 'a', label: 'A', points: [{ x: days[0], y: 2 }, { x: days[1], y: 5 }] }], { days, title: 'standing tokens', unit: 'tokens' });
  assert.deepEqual(yax(h), [['5 tokens', '0']]);
  assert.deepEqual(xax(h), [['2026-11-01', '2 days', '2026-11-02']]);
  assert.match(h, /aria-label="standing tokens \(tokens\), 2026-11-01 to 2026-11-02: A 5"/);
  assert.match(h, /<line class="lnax" x1="0" y1="146"/, 'the baseline sits at 0');
  const one = lines([{ key: 'a', label: 'A', points: [{ x: days[0], y: 0 }] }], { days: days.slice(0, 1) });
  assert.match(one, /<circle cx="300\.0" cy="146\.0"/, 'a zero lies on the baseline'); assert.equal(xax(one)[0][1], '1 day');
});

test('bars: each bar on the scale of the largest value or a given one; a limit is a tick at the same place on every bar; a value below 0 has no bar and keeps its number', () => {
  const rows = [{ label: 'a', value: 50 }, { label: 'b <', value: -5, cls: 'over' }, { label: 'c', value: null, note: 'why' }], marks = h => [...h.matchAll(/<i style="width:([\d.]+)%"><\/i>(?:<u style="left:([\d.]+)%"><\/u>)?/g)].map(m => [m[1], m[2] ?? null]);
  const plain = bars(rows), limited = bars(rows, { fmt: n => `${n} l`, max: 200, mark: 100, id: 'x' });
  assert.deepEqual(marks(plain), [['100.0', null], ['0.0', null], ['0', null]], 'no limit: no tick');
  assert.deepEqual(marks(limited), [['25.0', '50.0'], ['0.0', '50.0'], ['0', '50.0']]);
  assert.match(limited, /^<ol class="wbars" id="x">/); assert.match(limited, /<span class="wbn">b &lt;<\/span><b class="mono">-5 l<\/b><\/div>\s*<div class="bar over">/); assert.match(plain, /<div class="small mute wbnote">why<\/div>/);
});
