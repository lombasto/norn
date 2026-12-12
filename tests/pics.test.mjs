// pictures-view S2 (RM-b-112): the one picture strip (engine/dash/pics.mjs picStrip) - every picture the page draws goes through it: the
// shown ones as figures loaded through GET /api/file, each refused one as its own line naming the file and the reason, never its path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { picStrip, PIC_WHY, fileUrl } from '../engine/dash/pics.mjs';

const A = 'C:/p/shots/a.png', B = '/srv/p/b one.webp';
const n = (s, re) => (s.match(re) || []).length;

test('S2a two shown pictures and one refused: two figures loaded through /api/file in a new-tab link, one reason line, no refused path', t => {
  const h = picStrip({ shown: [A, B], out: [{ name: 'secret.png', why: 'outside' }] }, 'kes trel'); t.diagnostic(h);
  assert.match(h, /^<div class="pics">/); assert.equal(n(h, /<figure class="pic">/g), 2);
  for (const p of [A, B]) assert.ok(h.includes(`<img src="${fileUrl('kes trel', p).split('&').join('&amp;')}" loading="lazy"`), `${p} through /api/file`);
  assert.ok(fileUrl('kes trel', B).includes(encodeURIComponent(B)) && fileUrl('kes trel', B).includes('project=kes%20trel'), 'project and path encoded');
  assert.equal(n(h, /<a href="\/api\/file\?[^"]*" target="_blank" rel="noopener" title="Open full size"><img /g), 2, 'each image in its link');
  assert.equal(n(h, /class="small mute picout"/g), 1); assert.ok(h.includes(`<span class="mono">secret.png</span> not shown: ${PIC_WHY.outside}`));
  assert.match(h, /<figcaption class="mono">a\.png<\/figcaption>/); assert.ok(!/C:\/rev|\/tmp\//.test(h), 'only the names of a refused one');
});

test('S2b link false: no link in the strip; a label leads the alt', () => {
  const h = picStrip({ shown: [A], out: [] }, 'k', { link: false, label: '(a) ' });
  assert.ok(!h.includes('<a'), h); assert.match(h, /alt="\(a\) a\.png"/);
});

test('S2c nothing to draw gives an empty string; names are escaped everywhere; every reason of S1 has its words', () => {
  for (const p of [undefined, null, { shown: [], out: [] }]) assert.equal(picStrip(p, 'k'), '');
  const h = picStrip({ shown: ['C:/x/<b>"q.png'], out: [{ name: '<i>"r.png', why: 'image' }] }, 'k');
  assert.ok(!/<b>|<i>|"q\.png|"r\.png/.test(h), h);
  assert.match(h, /alt="&lt;b&gt;&quot;q\.png"/); assert.match(h, /<figcaption class="mono">&lt;b&gt;&quot;q\.png</); assert.match(h, /<span class="mono">&lt;i&gt;&quot;r\.png<\/span> not shown/);
  assert.deepEqual(Object.keys(PIC_WHY).sort(), ['absolute', 'image', 'large', 'missing', 'outside', 'secret']);
  assert.ok(Object.values(PIC_WHY).every(w => typeof w === 'string' && w.length > 5));
});
