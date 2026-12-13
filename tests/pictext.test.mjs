// pictures-view S5 (RM-b-112): the pure parts of a picture named in a text (engine/lib/pictext.mjs) and the doors' sync judge
// (chatact.mjs picWhy, picsNotDrawn): the same verdict as the dashboard's picOk (routes/controller.mjs) on the same roots.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { imagePaths, PIC_WHY } from '../engine/lib/pictext.mjs';
import { picWhy, picsNotDrawn, showRoots } from '../engine/lib/chatact.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const put = (x, b = PNG) => { fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, b); return x; };

test('S5 (a) imagePaths finds absolute image paths once each; PIC_WHY has the six reasons; picsNotDrawn calls no roots for a text with no picture', () => {
  assert.deepEqual(imagePaths('a C:\\x\\y.PNG b /srv/u/s.webp c http://x/y.png d rel/z.png'), ['C:/x/y.PNG', '/srv/u/s.webp']);
  assert.deepEqual(imagePaths('`C:/a/b.png` and C:/a/b.png, //host/s/c.png'), ['C:/a/b.png'], 'a code span is found, a double is one, a share is none');
  assert.deepEqual(Object.keys(PIC_WHY).sort(), ['absolute', 'image', 'large', 'missing', 'outside', 'secret']);
  let n = 0; const roots = () => { n++; return []; };
  assert.deepEqual(picsNotDrawn(['no picture here', undefined, 'rel/z.png'], roots), []); assert.equal(n, 0, 'roots is not called');
  assert.deepEqual(picsNotDrawn([`see ${path.join(mkTmp('s5a-'), 'gone.png')}`], roots), [{ name: 'gone.png', why: 'outside' }]); assert.equal(n, 1);
});

test('S5 (f) picWhy gives the dashboard\'s picOk verdict on the same roots, path by path', async () => {
  const f = await fixture();
  try {
    const R = f.pa.root, raws = [put(path.join(R, 'shots', 'f-in.png')), put(path.join(mkTmp('s5f-'), 'f-out.png')), put(path.join(R, 'local', 'f-key.png')),
      put(path.join(R, 'sub', '.git', 'f-git.png')), put(path.join(R, 'shots', 'f-note.txt'), 'text'), path.join(R, 'shots', 'f-gone.png'), 'shots/f-rel.png', '//host/share/f-unc.png'];
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'parity', lane: 'gen', options: [{ key: 'a', text: 'all', images: raws }] } }).id;
    const pics = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.id === id).options[0].pics, roots = showRoots(f.pa.state, f.pa);
    const dash = raws.map(r => pics.out.find(o => o.name === path.basename(r))?.why ?? null);
    assert.deepEqual(dash, [null, 'outside', 'secret', 'secret', 'image', 'missing', 'absolute', 'absolute'], 'the dashboard\'s verdicts');
    assert.equal(pics.shown.length, 1);
    assert.deepEqual(raws.map(r => picWhy(roots, r)), dash);
  } finally { await f.done(); }
});
