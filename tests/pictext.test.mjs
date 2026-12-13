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
import * as chatact from '../engine/lib/chatact.mjs';   // S5r2 (k): picsSaid, read off the module so the rows before it run while it is missing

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

// S5r2: a file the judge cannot read is 'missing' (the dashboard's stat().catch(() => null)); the doors' one call never throws after the write
test('S5r2 (j) picWhy counts a stat that throws as no file; with no stat given the same png is drawn', () => {
  const d = fs.realpathSync.native(mkTmp('s5r2j-')), p = put(path.join(d, 'held.png'));
  assert.equal(picWhy([d], p, { stat: () => { throw Object.assign(new Error('held'), { code: 'EPERM' }); } }), 'missing');
  assert.equal(picWhy([d], p), null);
});
test('S5r2 (k) picsSaid: a roots that throws gives one line and no list; no picture calls no roots; an outside png as rows (a) and (b)', () => {
  const said = (...a) => chatact.picsSaid(...a), boom = () => { throw new Error('state unreadable'); };
  assert.deepEqual(said([`see ${path.join(mkTmp('s5r2k-'), 'a.png')}`], boom), { out: [], lines: ['pictures not checked: state unreadable'] });
  let n = 0; assert.deepEqual(said(['no picture here'], () => { n++; return []; }), { out: [], lines: [] }); assert.equal(n, 0);
  assert.deepEqual(said([`see ${path.join(mkTmp('s5r2k-'), 'gone.png')}`], () => []), { out: [{ name: 'gone.png', why: 'outside' }],
    lines: [`gone.png will not be drawn: ${PIC_WHY.outside}.`, "Put the picture under the project root, its state or the lane's NOTES folder and name that path in a reply."] });
});
