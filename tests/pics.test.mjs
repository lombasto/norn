// pictures-view S2 (RM-b-112): the one picture strip (engine/dash/pics.mjs picStrip) - every picture the page draws goes through it: the
// shown ones as figures loaded through GET /api/file, each refused one as its own line naming the file and the reason, never its path.
// S3: each figure's picture is a button that opens the viewer (picview.mjs) on its group; no link leaves the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { picStrip, fileUrl, picFailWords, picOutLine, createPicFail } from '../engine/dash/pics.mjs';
import { PIC_WHY } from '../engine/lib/pictext.mjs';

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

// pictures-view S4: a picture that does not load says why, in words - the page asks its URL once more and reads the server's key (`why`)
test('S4a picFailWords: the server\'s key gives its PIC_WHY words, whatever the status', () => {
  for (const s of [403, 404, 400]) for (const w of Object.keys(PIC_WHY)) assert.equal(picFailWords(s, { why: w }), PIC_WHY[w], `${s} ${w}`);
});
test('S4b picFailWords: no key (or one PIC_WHY lacks) is the HTTP form, no answer at all "did not load"; no reason guessed from a status', () => {
  assert.equal(picFailWords(403, {}), 'did not load (HTTP 403)'); assert.equal(picFailWords(500, { error: 'x' }), 'did not load (HTTP 500)');
  assert.equal(picFailWords(0), 'did not load'); assert.equal(picFailWords(undefined, {}), 'did not load');
  for (const w of ['nope', 'constructor', '<b>']) assert.equal(picFailWords(415, { why: w }), 'did not load (HTTP 415)', w);
});
test('S4c picOutLine escapes the name and the words; picStrip\'s refused line is exactly picOutLine\'s', () => {
  const l = picOutLine('<a&b>.png', 'x < y'); assert.equal(l, '<div class="small mute picout"><span class="mono">&lt;a&amp;b&gt;.png</span> not shown: x &lt; y</div>');
  assert.equal(picStrip({ shown: [], out: [{ name: 'r.png', why: 'secret' }] }, 'k'), `<div class="pics">${picOutLine('r.png', PIC_WHY.secret)}</div>`);
});
// a small fake page: figure.pic > button > img + figcaption; a figure's outerHTML set is its replacement
const el = (tag, cls = '', kids = []) => { const e = { tagName: tag.toUpperCase(), className: cls, children: kids, parentNode: null, attrs: {}, textContent: '',
  getAttribute: k => e.attrs[k] ?? null, closest: s => { for (let x = e; x; x = x.parentNode) if (s.split('.').every((p, i) => (i ? x.className.split(' ').includes(p) : !p || x.tagName === p.toUpperCase()))) return x; return null; },
  querySelector: t => e.children.find(c => c.tagName === t.toUpperCase()) ?? null, set outerHTML(h) { e.replaced = h; } }; for (const k of kids) k.parentNode = e; return e; };
const fig = (src, name = 'plot.png') => { const img = el('img'), cap = el('figcaption', 'mono'); img.attrs.src = src; cap.textContent = name;
  const f = el('figure', 'pic', [el('button', 'picopen', [img]), cap]); el('div', 'pics', [f]); return { f, img }; };
const fakeFetch = answer => { const calls = []; return { calls, fetch: async u => { calls.push(u); return answer(); } }; };
const res = (status, body) => ({ status, ok: status < 300, body: null, json: async () => (typeof body === 'string' ? JSON.parse(body) : body) });
test('S4d an img of a figure.pic that fails: its src asked once, the whole figure replaced by the line with the key\'s words', async () => {
  const f = fakeFetch(() => res(403, { error: 'Outside ...', why: 'outside' })), onError = createPicFail({ fetch: f.fetch }), a = fig('/api/file?path=C%3A%2Fplot.png');
  await onError({ target: a.img }); assert.deepEqual(f.calls, ['/api/file?path=C%3A%2Fplot.png']); assert.equal(a.f.replaced, picOutLine('plot.png', PIC_WHY.outside));
});
test('S4e the same src failing again (a second figure, a row drawn again): replaced from the memo, no second request', async () => {
  const f = fakeFetch(() => res(403, { why: 'outside' })), onError = createPicFail({ fetch: f.fetch }), [a, b] = [fig('/u'), fig('/u')];
  await Promise.all([onError({ target: a.img }), onError({ target: b.img })]); await onError({ target: fig('/u').img });
  assert.equal(f.calls.length, 1); assert.equal(b.f.replaced, picOutLine('plot.png', PIC_WHY.outside));
});
test('S4f an error whose target is no img, or an img outside .pic: nothing asked, nothing replaced', async () => {
  const f = fakeFetch(() => res(403, { why: 'outside' })), onError = createPicFail({ fetch: f.fetch }), a = fig('/u'), lone = el('img'), box = el('div', 'x', [lone]); lone.attrs.src = '/u';
  for (const t of [a.f, a.f.children[1], lone, el('script'), null]) await onError({ target: t });
  assert.equal(f.calls.length, 0); assert.equal(a.f.replaced, undefined); assert.equal(box.replaced, undefined);
});
test('S4g no answer at all: "did not load"; a body that is no JSON: the HTTP form; a 200 now (a passing fault): the figure kept, never asked again', async () => {
  const off = createPicFail({ fetch: async () => { throw new TypeError('Failed to fetch'); } }), a = fig('/u'); await off({ target: a.img });
  assert.equal(a.f.replaced, picOutLine('plot.png', 'did not load')); assert.ok(a.f.replaced.includes('plot.png</span> not shown: did not load<'));
  const odd = createPicFail({ fetch: async () => res(502, '<html>') }), c = fig('/u'); await odd({ target: c.img }); assert.equal(c.f.replaced, picOutLine('plot.png', 'did not load (HTTP 502)'));
  const f = fakeFetch(() => res(200, {})), ok = createPicFail({ fetch: f.fetch }), b = fig('/v'); await ok({ target: b.img }); await ok({ target: fig('/v').img });
  assert.equal(b.f.replaced, undefined); assert.equal(f.calls.length, 1);
});
