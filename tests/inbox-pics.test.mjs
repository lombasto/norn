// controller-window I2 (PLAN 3.6, 6 I2): an option can carry pictures (its `images`: paths). GET /api/inbox judges each by the roots
// GET /api/file serves (the project root, its state, its runs' and lanes' worktrees and NOTES folders): one inside is drawn on the option's
// card (the Inbox page's and the controller window's panel: one component), loaded through /api/file; one outside is not drawn, and its
// path reaches neither the page nor the answer. And one flow: a reply to his message in a question's thread reaches the conversation's
// read (GET /api/home's question row, its thread) within the kill's 2 s of its record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const raw = (url, r) => new Promise((res, rej) => http.get(url + r, { agent: false }, x => { const b = []; x.on('data', c => b.push(c)); x.on('end', () => res({ status: x.statusCode, type: x.headers['content-type'] })); x.on('error', rej); }).on('error', rej));
const card = (html, id) => html.match(new RegExp(`<article class="q openq" id="q-${id}">[\\s\\S]*?</article>`))?.[0] ?? '';
const fwd = p => p.split('\\').join('/');

test('I2 an option\'s picture inside the allowed roots is drawn; one outside is not; a picture is served through the file route, never a raw path in the page', async () => {
  const f = await fixture();
  try {
    const inside = path.join(f.pa.root, 'shots', 'relief-a.png'), outside = path.join(mkTmp('i2-out-'), 'secret.png'), text = path.join(f.pa.root, 'shots', 'notes.txt');
    fs.mkdirSync(path.dirname(inside), { recursive: true }); fs.writeFileSync(inside, PNG); fs.writeFileSync(outside, PNG); fs.writeFileSync(text, 'not an image');
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which relief look?', lane: 'gen',
      options: [{ key: 'a', text: 'the soft one', images: [inside, outside, text, 'shots/relative.png'] }, { key: 'b', text: 'no picture' }] } }).id;
    const r = await f.get('/api/inbox?project=kestrel'); assert.equal(r.status, 200);
    const q = r.data.items.find(i => i.id === id), [a, b] = q.options;
    assert.equal(a.images.length, 1, `only the picture inside the roots is carried (got ${JSON.stringify(a.images)})`);
    assert.equal(fwd(fs.realpathSync.native(a.images[0])), fwd(fs.realpathSync.native(inside)));
    assert.equal(a.images_out, 3, 'the three it withheld are counted: outside the roots, not an image, not an absolute path');
    assert.ok(!b.images, 'an option with no pictures carries none');
    assert.ok(!JSON.stringify(r.data).includes('secret.png'), 'the outside path is not in the answer');
    const ctx = { project: 'kestrel', now: Date.now() };
    for (const [home, html] of [['page', card(renderTab('inbox', r.data, ctx), id)], ['panel', card(inboxPanel('needs', r.data, ctx), id)]]) {
      const imgs = [...html.matchAll(/<img [^>]*src="([^"]*)"/g)].map(m => m[1].split('&amp;').join('&'));
      assert.equal(imgs.length, 1, `${home}: one picture drawn on option a`);
      assert.match(html, /<div class="opt" data-key="a"[\s\S]*?<img [^>]*src="\/api\/file\?project=kestrel&amp;path=[^"]*relief-a\.png"/, `${home}: on its option's card`);
      assert.ok(imgs.every(u => u.startsWith('/api/file?')), `${home}: every picture loads through /api/file (${imgs})`);
      assert.ok(!html.includes('secret.png'), `${home}: the outside picture is not drawn`);
      assert.match(html, /3 pictures not shown/, `${home}: the card says pictures were withheld`);
      const got = await raw(f.url, imgs[0]); assert.equal(got.status, 200); assert.equal(got.type, 'image/png');
    }
    const out = await raw(f.url, `/api/file?project=kestrel&path=${encodeURIComponent(outside)}`);
    assert.equal(out.status, 403, 'the file route refuses the outside picture too');
  } finally { await f.done(); }
});

test('I2 kill: a reply to his thread message is in the conversation\'s read within 2 s of its record', async t => {
  const f = await fixture();
  try {
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which seabed?', lane: 'gen', options: [{ key: 'a', text: 'sand' }] } }).id;
    record(f.pa.state, { kind: 'question', ev: 'say', id, by: 'dashboard', data: { text: 'why sand?', via: 'dashboard' } });
    await f.get('/api/home?project=kestrel');   // the page's read before the reply
    const t0 = Date.now();
    record(f.pa.state, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text: 'it is the cheapest to render' } });
    const r = await f.get('/api/home?project=kestrel'), ms = Date.now() - t0;
    const e = r.data.events.find(x => x.kind === 'question' && x.id === id);
    assert.deepEqual((e?.thread ?? []).map(x => [x.ev, x.text]), [['say', 'why sand?'], ['reply', 'it is the cheapest to render']], 'his message and the reply ride the question row the conversation reads');
    t.diagnostic(`the reply is in the read ${ms} ms after its record`);
    assert.ok(ms < 2000, `the reply is in the read ${ms} ms after its record (kill: 2 s)`);
  } finally { await f.done(); }
});
