// pictures-view S2 (RM-b-112): the one picture strip (engine/dash/pics.mjs picStrip) - every picture the page draws goes through it: the
// shown ones as figures loaded through GET /api/file, each refused one as its own line naming the file and the reason, never its path.
// S3: each figure's picture is a button that opens the viewer (picview.mjs) on its group; no link leaves the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { picStrip, PIC_WHY, fileUrl } from '../engine/dash/pics.mjs';

const A = 'C:/p/shots/a.png', B = '/srv/p/b one.webp';
const n = (s, re) => (s.match(re) || []).length;

const BTN = /<button type="button" class="picopen" data-act="pic-open" data-pic="([^"]*)" data-group="([^"]*)" aria-label="Open ([^"]*) large">([\s\S]*?)<\/button>/g;
test('S3a each shown picture is one button that opens the viewer (its path, its group, one lazy img through /api/file); no link, no data-id; one refused line', t => {
  const h = picStrip({ shown: [A, B], out: [{ name: 'secret.png', why: 'outside' }] }, 'kes trel', { group: 'q:Q-1' }); t.diagnostic(h);
  assert.match(h, /^<div class="pics">/); assert.equal(n(h, /<figure class="pic">/g), 2); assert.equal(n(h, /<button /g), 2);
  const b = [...h.matchAll(BTN)]; assert.deepEqual(b.map(m => m.slice(1, 4)), [[A, 'q:Q-1', 'a.png'], [B, 'q:Q-1', 'b one.webp']]);
  for (const [i, p] of [A, B].entries()) { assert.equal(n(b[i][4], /<img /g), 1); assert.ok(b[i][4].startsWith(`<img src="${fileUrl('kes trel', p).split('&').join('&amp;')}" loading="lazy"`), `${p} through /api/file`); }
  assert.ok(fileUrl('kes trel', B).includes(encodeURIComponent(B)) && fileUrl('kes trel', B).includes('project=kes%20trel'), 'project and path encoded');
  assert.ok(!/<a\b|href=|target=|data-id=/.test(h), 'no link and no data-id in the strip');
  assert.equal(n(h, /class="small mute picout"/g), 1); assert.ok(h.includes(`<span class="mono">secret.png</span> not shown: ${PIC_WHY.outside}`));
  assert.match(h, /<figcaption class="mono">a\.png<\/figcaption>/); assert.ok(!/C:\/rev|\/tmp\//.test(h), 'only the names of a refused one');
});

test('S3b a label leads the alt and the button\'s words; a path with " and < is escaped in data-pic, the alt and the caption', () => {
  assert.match(picStrip({ shown: [A], out: [] }, 'k', { group: 'g', label: '(a) ' }), /aria-label="Open \(a\) a\.png large"><img [^>]*alt="\(a\) a\.png"/);
  const h = picStrip({ shown: ['C:/x/<b>"q.png'], out: [] }, 'k', { group: 'g', label: '(a) ' });
  assert.ok(h.includes('data-pic="C:/x/&lt;b&gt;&quot;q.png"'), h); assert.ok(h.includes('alt="(a) &lt;b&gt;&quot;q.png"')); assert.ok(h.includes('<figcaption class="mono">&lt;b&gt;&quot;q.png</figcaption>'));
  assert.ok(h.includes('aria-label="Open (a) &lt;b&gt;&quot;q.png large"')); assert.ok(!/<b>|"q\.png/.test(h));
});

test('S2c nothing to draw gives an empty string; names are escaped everywhere; every reason of S1 has its words', () => {
  for (const p of [undefined, null, { shown: [], out: [] }]) assert.equal(picStrip(p, 'k'), '');
  const h = picStrip({ shown: ['C:/x/<b>"q.png'], out: [{ name: '<i>"r.png', why: 'image' }] }, 'k');
  assert.ok(!/<b>|<i>|"q\.png|"r\.png/.test(h), h);
  assert.match(h, /alt="&lt;b&gt;&quot;q\.png"/); assert.match(h, /<figcaption class="mono">&lt;b&gt;&quot;q\.png</); assert.match(h, /<span class="mono">&lt;i&gt;&quot;r\.png<\/span> not shown/);
  assert.deepEqual(Object.keys(PIC_WHY).sort(), ['absolute', 'image', 'large', 'missing', 'outside', 'secret']);
  assert.ok(Object.values(PIC_WHY).every(w => typeof w === 'string' && w.length > 5));
});
