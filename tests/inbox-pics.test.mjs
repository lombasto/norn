// controller-window I2 (PLAN 3.6, 6 I2): an option can carry pictures (its `images`: paths). GET /api/inbox judges each by the roots
// GET /api/file serves (the project root, its state, its runs' and lanes' worktrees and NOTES folders): one inside is drawn on the option's
// card (the controller window's inbox panel, X2e: its one home), loaded through /api/file; one outside is not drawn, and its
// path reaches neither the page nor the answer. And one flow: a reply to his message in a question's thread reaches the conversation's
// read (GET /api/home's question row, its thread) within the kill's 2 s of its record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record, loadState } from '../engine/lib/records.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { showDirs } from '../engine/lib/chatact.mjs';
import { PIC_WHY } from '../engine/lib/pictext.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const raw = (url, r) => new Promise((res, rej) => http.get(url + r, { agent: false }, x => { const b = []; x.on('data', c => b.push(c)); x.on('end', () => res({ status: x.statusCode, type: x.headers['content-type'] })); x.on('error', rej); }).on('error', rej));
const card = (html, id) => html.match(new RegExp(`<article class="q openq" id="q-${id}">[\\s\\S]*?</article>`))?.[0] ?? '';
const fwd = p => p.split('\\').join('/');

test('S2f (S1c) I2 an option\'s picture inside the allowed roots is drawn; one outside is not; a picture is served through the file route, never a raw path in the page', async () => {
  const f = await fixture();
  try {
    const inside = path.join(f.pa.root, 'shots', 'relief-a.png'), outside = path.join(mkTmp('i2-out-'), 'secret.png'), text = path.join(f.pa.root, 'shots', 'notes.txt');
    fs.mkdirSync(path.dirname(inside), { recursive: true }); fs.writeFileSync(inside, PNG); fs.writeFileSync(outside, PNG); fs.writeFileSync(text, 'not an image');
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which relief look?', lane: 'gen',
      options: [{ key: 'a', text: 'the soft one', images: [inside, outside, text, 'shots/relative.png'] }, { key: 'b', text: 'no picture' }] } }).id;
    const r = await f.get('/api/inbox?project=kestrel'); assert.equal(r.status, 200);
    const q = r.data.items.find(i => i.id === id), [a, b] = q.options, json = JSON.stringify(r.data), dir = path.dirname(outside);
    assert.deepEqual(a.pics?.shown, [fwd(fs.realpathSync.native(inside))], `only the picture inside the roots is shown (got ${JSON.stringify(a.pics)})`);
    assert.deepEqual(a.pics.out, [{ name: 'secret.png', why: 'outside' }, { name: 'notes.txt', why: 'image' }, { name: 'relative.png', why: 'absolute' }], 'the three it withheld: by name and why');
    assert.ok(!b.pics, 'an option with no pictures carries none');
    assert.ok(!/"images(_out)?"/.test(json), 'no row carries an images key or a withheld count');
    for (const d of [dir, fwd(dir), JSON.stringify(dir).slice(1, -1)]) assert.ok(!json.includes(d), 'the outside folder is not in the answer');
    const ctx = { project: 'kestrel', now: Date.now() };
    for (const [home, html] of [['panel', card(inboxPanel('needs', r.data, ctx), id)]]) {
      const imgs = [...html.matchAll(/<img [^>]*src="([^"]*)"/g)].map(m => m[1].split('&amp;').join('&'));
      assert.equal(imgs.length, 1, `${home}: one picture drawn on option a`);
      assert.match(html, /<div class="opt" data-key="a"[\s\S]*?<div class="pics"><figure class="pic"><button type="button" class="picopen" [^>]*><img src="\/api\/file\?project=kestrel&amp;path=[^"]*relief-a\.png" loading="lazy" alt="\(a\) relief-a\.png">/, `${home}: on its option's card, in the button that opens the viewer (the card's own tap skips a button)`);
      assert.ok(imgs.every(u => u.startsWith('/api/file?')), `${home}: every picture loads through /api/file (${imgs})`);
      assert.ok(![path.dirname(outside), fwd(path.dirname(outside))].some(d => html.includes(d)), `${home}: the outside folder is not in the page`);
      for (const [nm, why] of [['secret.png', 'outside'], ['notes.txt', 'image'], ['relative.png', 'absolute']]) assert.ok(html.includes(`<span class="mono">${nm}</span> not shown: ${PIC_WHY[why]}`), `${home}: ${nm} its own line with its reason`);
      assert.ok(!/pictures? not shown/.test(html) && !html.includes('<a href="/api/file'), `${home}: no line for all of them, no link on a card`);
      const got = await raw(f.url, imgs[0]); assert.equal(got.status, 200); assert.equal(got.type, 'image/png');
    }
    const out = await raw(f.url, `/api/file?project=kestrel&path=${encodeURIComponent(outside)}`);
    assert.equal(out.status, 403, 'the file route refuses the outside picture too');
  } finally { await f.done(); }
});

test('I2 kill: a reply to his thread message is in the conversation\'s read in the first read after its record', async t => {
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
  } finally { await f.done(); }
});

// pictures-view S1: a question's body and its thread's messages carry `pics` too, judged by the one judge (routes/controller.mjs picOk)
const png = x => { fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, PNG); return fwd(x); };
const ask = (f, data) => record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'gen', ...data } }).id;
const rowOf = async (f, id) => (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.id === id);
const realFwd = x => fwd(fs.realpathSync.native(x));

test('S1d a question\'s body: the picture inside the roots is shown, the one outside is out by name and why', async () => {
  const f = await fixture();
  try {
    const inside = png(path.join(f.pa.root, 'shots', 'in.png')), outside = png(path.join(mkTmp('s1d-out-'), 'out.png'));
    const q = await rowOf(f, ask(f, { title: 'which?', body: `compare ${inside} with ${outside}` }));
    assert.deepEqual(q.pics, { shown: [realFwd(inside)], out: [{ name: 'out.png', why: 'outside' }] });
  } finally { await f.done(); }
});

test('S1e a thread message naming a picture carries pics: an open, a held and a resolved question\'s row', async () => {
  const f = await fixture();
  try {
    const pic = png(path.join(f.pa.root, 'shots', 'e.png')), R = e => record(f.pa.state, { kind: 'question', ...e });
    const open = ask(f, { title: 'open one' }); R({ ev: 'reply', id: open, by: 'checkin', data: { text: `see ${pic}` } });
    const held = ask(f, { title: 'held one' }); R({ ev: 'say', id: held, by: 'dashboard', data: { text: 'and?', via: 'dashboard' } });
    R({ ev: 'answer', id: held, by: 'dashboard', data: { text: 'go', via: 'dashboard' } }); R({ ev: 'reply', id: held, by: 'checkin', data: { text: `done: ${pic}` } });
    const done = ask(f, { title: 'resolved one' }); R({ ev: 'say', id: done, by: 'dashboard', data: { text: `like ${pic}`, via: 'dashboard' } });
    R({ ev: 'answer', id: done, by: 'dashboard', data: { text: 'ok', via: 'dashboard' } });
    const items = (await f.get('/api/inbox?project=kestrel')).data.items;
    for (const [id, type] of [[open, 'question'], [held, 'question'], [done, 'resolved']]) {
      const row = items.find(i => i.id === id && i.type === type), m = row?.thread.find(x => String(x.text).includes(pic));
      assert.deepEqual(m?.pics, { shown: [realFwd(pic)], out: [] }, `${type} ${id}: its message carries the picture`);
      assert.ok(row.thread.filter(x => x !== m).every(x => !('pics' in x)), `${id}: a message naming none carries no pics`);
    }
  } finally { await f.done(); }
});

test('S1f a question naming no picture: no pics key on its row, its messages or its options', async () => {
  const f = await fixture();
  try {
    const id = ask(f, { title: 'plain', body: 'no picture here', options: [{ key: 'a', text: 'yes' }, { key: 'b', text: 'no' }], recommend: { key: 'a' } });
    record(f.pa.state, { kind: 'question', ev: 'say', id, by: 'dashboard', data: { text: 'hm', via: 'dashboard' } });
    const q = await rowOf(f, id);
    assert.ok(!('pics' in q)); assert.ok(q.thread.length && q.thread.every(x => !('pics' in x))); assert.ok(q.options.every(o => !('pics' in o)));
  } finally { await f.done(); }
});

test('S1g one answer resolves the show roots once for all its pictures (async, one realpath per folder), and not at all with none', async () => {
  const f = await fixture();
  try {
    const rp = fs.promises.realpath, counted = async (dirs, fn) => { let n = 0;   // show-roots R1: the roots are resolved on fs.promises, once per fold
      fs.promises.realpath = function (p, ...a) { if (dirs.has(path.resolve(String(p)))) n++; return rp.call(this, p, ...a); };
      try { await fn(); } finally { fs.promises.realpath = rp; } return n; };
    const dirs = () => new Set(showDirs(Object.values(loadState(f.pa.state).items), f.pa.state, f.pa));
    assert.equal(await counted(dirs(), () => f.get('/api/inbox?project=kestrel')), 0, 'no picture named: no roots');
    for (const k of [1, 2, 3]) ask(f, { title: `q${k}`, body: `${png(path.join(f.pa.root, 'g', `${k}a.png`))} and ${png(path.join(f.pa.root, 'g', `${k}b.png`))}` });
    const all = dirs(); assert.ok(all.size > 0);
    assert.equal(await counted(all, () => f.get('/api/inbox?project=kestrel')), all.size, 'three questions, six pictures: the roots once');
  } finally { await f.done(); }
});

test('S1h a picture under a local folder inside the root is out as secret', async () => {
  const f = await fixture();
  try {
    const q = await rowOf(f, ask(f, { title: 'key?', body: `look ${png(path.join(f.pa.root, 'local', 'k.png'))}` }));
    assert.deepEqual(q.pics, { shown: [], out: [{ name: 'k.png', why: 'secret' }] });
  } finally { await f.done(); }
});

// pictures-view S2: the panel draws the row's pics with the one strip (pics.mjs picStrip): after the body (never inside its clamp), inside
// each thread message's <li>; a refused picture is a line with its name and reason
const panelOf = async (f, id) => { const d = (await f.get('/api/inbox?project=kestrel')).data; return { d, html: card(inboxPanel('needs', d, { project: 'kestrel', now: Date.now() }), id) }; };
test('S2d the body\'s picture: one strip right after the .qbody, not inside it', async () => {
  const f = await fixture();
  try {
    const id = ask(f, { title: 'which?', body: `look at ${png(path.join(f.pa.root, 'shots', 'd.png'))} please` }), { html } = await panelOf(f, id);
    const b = html.indexOf('<div class="qbody">'), s = html.indexOf('<div class="pics">'), mid = html.slice(b, s), cnt = re => (mid.match(re) || []).length;
    assert.ok(b >= 0 && s > b && html.split('<div class="pics">').length === 2, html);
    assert.equal(cnt(/<div\b/g), cnt(/<\/div>/g), 'the body closed before the strip'); assert.match(mid, /<\/div>\s*$/, 'the strip is the body\'s next sibling');
    assert.match(html.slice(s), /^<div class="pics"><figure class="pic"><button [^>]*><img src="\/api\/file\?[^"]*d\.png"/);
  } finally { await f.done(); }
});

test('S2e a thread reply\'s picture is inside its message; one outside every root is a line with its reason, its folder in no strip and no pics', async () => {
  const f = await fixture();
  try {
    const inside = png(path.join(f.pa.root, 'shots', 'e-in.png')), outside = png(path.join(mkTmp('s2e-out-'), 'e-out.png')), dir = path.dirname(outside);
    const id = ask(f, { title: 'thread?' }), R = text => record(f.pa.state, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text } });
    R(`here: ${inside}`); R(`and ${outside}`);
    const { d, html } = await panelOf(f, id), lis = [...html.matchAll(/<li class="qmsg[\s\S]*?<\/li>/g)].map(m => m[0]);
    assert.match(lis.find(l => l.includes('e-in.png')) ?? '', /<div class="pics"><figure class="pic">[\s\S]*e-in\.png[\s\S]*<\/div><\/li>$/, 'the strip inside the message');
    const out = lis.find(l => l.includes('e-out.png')) ?? '', strip = out.slice(out.indexOf('<div class="pics">')), pics = JSON.stringify(d.items.find(i => i.id === id).thread.map(m => m.pics));
    assert.ok(strip.startsWith(`<div class="pics"><div class="small mute picout"><span class="mono">e-out.png</span> not shown: ${PIC_WHY.outside}</div></div>`), out);
    // the message's own words name the path (its prose, as before S2); the strip and the row's pics name the file only
    for (const x of [dir, fwd(dir), JSON.stringify(dir).slice(1, -1)]) { assert.ok(!strip.includes(x), 'not in the strip'); assert.ok(!pics.includes(x), 'not in the pics'); }
  } finally { await f.done(); }
});

// pictures-view S3 (RM-b-112): the viewer (picview.mjs) steps through one group - in the panel a question's body, its thread and its options
const groups = h => [...h.matchAll(/class="picopen" data-act="pic-open" data-pic="[^"]*" data-group="([^"]*)"/g)].map(m => m[1]);
test('S3j the panel: a question\'s body, thread and option pictures share the group q:<id>, the option\'s a button inside its card; another question has its own', async () => {
  const f = await fixture();
  try {
    const P = n => png(path.join(f.pa.root, 'shots', `${n}.png`));
    const one = ask(f, { title: 'one?', body: `see ${P('j-body')}`, options: [{ key: 'a', text: 'soft', images: [P('j-opt')] }, { key: 'b', text: 'hard' }] });
    record(f.pa.state, { kind: 'question', ev: 'reply', id: one, by: 'checkin', data: { text: `and ${P('j-th')}` } });
    const two = ask(f, { title: 'two?', body: `see ${P('j-two')}` });
    const { html } = await panelOf(f, one), h2 = (await panelOf(f, two)).html;
    assert.deepEqual(groups(html), [`q:${one}`, `q:${one}`, `q:${one}`], html);
    assert.match(html, /<div class="opt" data-key="a"[^>]*>(?:(?!<div class="opt" )[\s\S])*<button type="button" class="picopen" [^>]*><img [^>]*alt="\(a\) j-opt\.png"/, 'the option\'s picture is a button inside its card');
    assert.deepEqual(groups(h2), [`q:${two}`]);
  } finally { await f.done(); }
});

test('S5 (g) an option\'s text names its picture: drawn on that option; with images too, both once each; an outside one is out by name', async () => {
  const f = await fixture();
  try {
    const a = png(path.join(f.pa.root, 'shots', 'g-a.png')), b = png(path.join(f.pa.root, 'shots', 'g-b.png')), far = png(path.join(mkTmp('s5g-out-'), 'g-far.png'));
    const q = await rowOf(f, ask(f, { title: 'which?', options: [{ key: 'a', text: `this ${a}` }, { key: 'b', text: `that ${b} or ${a}`, cost: `\`${b}\``, images: [a] }, { key: 'c', text: `far ${far}` }] }));
    assert.deepEqual(q.options.map(o => o.pics), [{ shown: [realFwd(a)], out: [] }, { shown: [realFwd(a), realFwd(b)], out: [] }, { shown: [], out: [{ name: 'g-far.png', why: 'outside' }] }]);
    assert.ok(!JSON.stringify(q.options.map(o => o.pics)).includes(path.dirname(far).split('\\').join('/')), 'the outside folder is in no pics (the option\'s own text holds it, as written)');
  } finally { await f.done(); }
});
