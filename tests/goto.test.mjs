// ui-pass S2 (RM-b-38 S2, FIND IT): the one go-to box - goto.mjs turns a typed name into the page that holds it, and the bar (shell.mjs)
// carries the box at its end, inside the More sheet on a phone. A name no page shows (WVR, MAIL) is "not found: <text>".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseGoto } from '../engine/dash/goto.mjs';
import { renderBar, renderMore, pageActions } from '../engine/dash/shell.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

test('each kind of name opens its page', () => {
  assert.deepEqual(parseGoto('RUN-b-1212'), { tab: 'runs', run: 'RUN-b-1212' });
  assert.deepEqual(parseGoto(' run-b-1212 '), { tab: 'runs', run: 'RUN-b-1212' }, 'trimmed, the prefix upper-cased');
  assert.deepEqual(parseGoto('L:ui-pass'), { tab: 'lanes', find: 'ui-pass' });
  assert.deepEqual(parseGoto('ui-pass'), { tab: 'lanes', find: 'ui-pass' }, 'a bare lane name');
  assert.deepEqual(parseGoto('Q-b-80'), { panel: 'Q-b-80' }, 'X2d: a question opens the window\'s panel on it');
  assert.deepEqual(parseGoto('MAIL-b-9'), { tab: 'records', mail: 'MAIL-b-9' }, 'X2d: a mail opens Records with Mail on (pages/ledger-acts.mjs mailGo)');
  assert.deepEqual(parseGoto('DEC-a-824'), { tab: 'records', find: 'DEC-a-824' });
  assert.deepEqual(parseGoto('DIR-12'), { tab: 'records', find: 'DIR-12' });
  assert.deepEqual(parseGoto('RM-b-38'), { tab: 'roadmap', rm: 'RM-b-38' });
  assert.deepEqual(parseGoto('DLV-b-139'), { dlv: 'DLV-b-139' });
  assert.deepEqual([parseGoto('RM-b2-3'), parseGoto('dec-B2-41')], [{ tab: 'roadmap', rm: 'RM-b2-3' }, { tab: 'records', find: 'DEC-b2-41' }], 'a home whose id holds a digit (nid.mjs)');
  for (const t of ['#350', 'PR 350', 'pr #350', 'PR350']) assert.deepEqual(parseGoto(t), { tab: 'lanes', find: '#350' }, t);
  assert.deepEqual(parseGoto('engine/dash/shell.mjs'), { tab: 'code', file: 'engine/dash/shell.mjs' });
  assert.deepEqual(parseGoto('engine\\dash\\shell.mjs'), { tab: 'code', file: 'engine/dash/shell.mjs' }, 'a Windows path');
  assert.deepEqual(parseGoto('./CLAUDE.md'), { tab: 'code', file: 'CLAUDE.md' }, 'a known extension, no slash');
  assert.deepEqual(parseGoto('ruff config'), { tab: 'lanes', find: 'ruff config' }, 'anything else: the Lanes filter');
});

test('a name no page shows, or nothing typed, opens nothing', () => {
  assert.equal(parseGoto('WVR-a-3'), null);
  assert.equal(parseGoto(''), null); assert.equal(parseGoto('   '), null); assert.equal(parseGoto(undefined), null);
});

test('the box sits at the end of the bar and in the More sheet; a miss shows on its own line', () => {
  const bar = renderBar('lanes', { project: 'p' });
  assert.match(bar, /data-act="more"[^]*<\/button><form class="goto" role="search" data-goto>[^]*<\/form><\/nav>$/, 'the box after More, at the end of the bar');
  assert.match(bar, /<input id="goto" type="search" name="q" aria-label="Go to" placeholder="go to"/);
  const sh = renderMore('lanes', { project: 'p' });
  assert.match(sh, /<form class="goto" role="search" data-goto><input id="goto-m" /, 'the phone box, in the sheet');
  assert.ok(!/goto-miss/.test(bar), 'no miss line until a miss');
  const m = renderBar('lanes', { project: 'p', goto: { text: 'WVR-a-3', miss: 'WVR-a-3' } });
  assert.match(m, /value="WVR-a-3"/, 'a repaint keeps the typed text');
  assert.match(m, /<div class="goto-miss" role="status">not found: WVR-a-3<\/div>/);
  assert.match(renderBar('lanes', { goto: { text: '"><b>', miss: '<b>' } }), /value="&quot;&gt;&lt;b&gt;"[^]*not found: &lt;b&gt;/, 'escaped');
});

// round 4: the box alone has its own breakpoint - in the bar from 900 px up, in the More sheet below (the desktop dropdown from 701 to
// 899 px, the phone's bottom sheet at 700 and under), so it never squeezes a tab label
test('the bar box shows from 900 px up, the sheet box below 900 px (dropdown and phone sheet alike); the sheet box fits its width', () => {
  const css = fs.readFileSync(new URL('../engine/dash/css/base.css', import.meta.url), 'utf8');
  assert.match(css, /\.sheet \.goto\{display:none\}/);
  const narrow = css.match(/@media \(max-width:899px\)\{([^\n]*)\}\n/)?.[1] ?? '';
  assert.match(narrow, /^\.pagebar \.goto\{display:none\}/, 'below 900 px the bar has no box');
  assert.match(narrow, /\.sheet \.goto\{display:block;margin:0;padding:6px 14px 8px\}/, 'the sheet has it, padded like the sheet links (14 px), dropdown and phone sheet alike');
  assert.match(narrow, /\.sheet \.goto-miss\{position:static;[^}]*white-space:normal;overflow-wrap:anywhere\}/, 'the miss line stays inside the sheet');
  assert.ok(css.indexOf('@media (max-width:899px){') > css.indexOf('.sheet .goto{display:none}'), 'the narrow rule comes after the wide one');
  // X2c: docked, the controller window takes 460 px of the viewport, so the same move holds below 900 px of page (a 1,360 px viewport)
  const docked = css.match(/@media \(max-width:1359px\)\{([^\n]*)\}\n/)?.[1] ?? '';
  assert.equal(docked, narrow.split('.pagebar ').join('.cw-docked .pagebar ').split('.sheet ').join('.cw-docked .sheet '), 'docked: the narrow rules under .cw-docked');
  assert.equal(css.match(/(?<!\.cw-docked )\.pagebar \.goto\{display:none\}/g)?.length, 1, 'one rule hides the bar box undocked (no second copy in the phone block)');
  assert.equal(css.match(/(?<!\.cw-docked )\.sheet \.goto\{display:block/g)?.length, 1, 'one rule shows the sheet box undocked');
  assert.match(css, /\.goto input\[type=search\]\{[^}]*min-width:0/, 'the input shrinks: no sideways scroll at 390 px');
});

test('the bar box stays inside its form: its input rule outweighs the page-wide input[type=search] width; no tab label is cut', () => {
  const css = fs.readFileSync(new URL('../engine/dash/css/base.css', import.meta.url), 'utf8');
  // the cause of round 2's sideways scroll: input[type=search]{width:260px} (0,1,1) came after a bare `.goto input` (0,1,1) and won
  const wide = css.indexOf('input[type=search]{background:var(--panel);width:260px}'), own = css.search(/\.goto input\[type=search\]\{width:100%;min-width:0;box-sizing:border-box\}/);
  assert.ok(wide > 0 && own > 0, 'both rules are there');
  assert.ok(!/\.goto input\{/.test(css), 'no bare `.goto input{` rule: the later page-wide width would beat it');
  assert.match(css, /\.goto\{[^}]*flex:0 0 208px/, 'the bar box is 208 px: from 900 px up there is room, below it the sheet has the box');
  assert.ok(!/flex:0 99 208px|min-width:96px/.test(css), 'no squeezed box');
  for (const n of ['../engine/dash/css/base.css', '../engine/dash/norn/norn.css']) {
    const c = fs.readFileSync(new URL(n, import.meta.url), 'utf8');
    for (const r of c.match(/[^{}]*\.pagebar[^{}]*\.bl[^{}]*\{[^}]*\}/g) ?? []) assert.ok(!/text-overflow:\s*ellipsis|overflow:\s*hidden/.test(r), `${n}: no ellipsis on the bar's labels, at any width: ${r.trim()}`);
  }
  assert.ok(!/\.pagebar\{[^}]*overflow:hidden/.test(css), 'not hidden by clipping the bar');
});

test('index.html sends the parse through the existing jumps: the id chip (ridGo), the run feed, the DLV drawer, the Code file', () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  assert.match(html, /import \{ parseGoto \} from '\/goto\.mjs'/);
  assert.equal((html.match(/S\.laneShow = new Set\(LANE_SHOW\.map/g) || []).length, 1, 'one id-chip jump, called by the chip and the box, not copied');
  assert.match(html, /if \(rid\) \{ e\.preventDefault\(\); ridGo\(rid\.dataset\.rid, rid\.dataset\.project\); return; \}/, 'the chip calls it, with its project (a planned row\'s chip in All projects, lanes-planned S4)');
  const sub = html.slice(html.indexOf('function gotoOpen'), html.indexOf('function gotoOpen') + 900);
  for (const x of ['feedGo(', 'openDlv(', 'ridGo(', 'S.codeFile']) assert.ok(sub.includes(x), `the box uses ${x}`);
});

// round 2: server.mjs serves page modules by a named list; /goto.mjs was off it, so index.html's import failed and the whole page stayed blank
test('the dashboard serves /goto.mjs as JavaScript', async () => {
  const f = await fixture();
  try {
    const r = await fetch(f.url + '/goto.mjs');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type') ?? '', /javascript/); assert.match(await r.text(), /export function parseGoto/);
  } finally { await f.done(); }
});

test('every module index.html imports by an absolute path is served (a module off the server list turns this red, not the page blank)', async () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const mods = [...new Set([...html.matchAll(/(?:from\s*|import\s*\(\s*)'(\/[^']+\.mjs)'/g)].map(m => m[1]))];
  assert.ok(mods.length >= 20 && mods.includes('/goto.mjs') && mods.includes('/pages/lanes.mjs') && mods.includes('/norn/look.mjs'), mods.join(' '));
  const f = await fixture();
  try { for (const m of mods) assert.equal((await fetch(f.url + m)).status, 200, m); } finally { await f.done(); }
});

// readable-text S2: a path chip opens its file, a chip its record in its project; the prose acts live in one acts module
test('the prose acts (open a doc or a file, copy a path, more / less, open an alarm) are in pages/inbox-acts.mjs, joined into the one acts table, not also in index.html', async () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const { acts } = await import('../engine/dash/pages/inbox-acts.mjs');
  const registered = pageActions({ count() {} });
  for (const a of ['open-doc', 'open-file', 'copy-path', 'prose-more', 'open-alarm']) {
    assert.equal(typeof acts[a], 'function', a);
    assert.equal(typeof registered[a], 'function', `${a} in the shell`);
    assert.ok(!html.includes(`d.act === '${a}'`), `${a} is not handled in index.html too`);
  }
  assert.ok(!/function proseFit/.test(html), 'the kept "more" state is the acts module\'s');
  assert.match(html, /proseLinks\(C\)/, 'every paint asks about its unresolved chips');
});

test('the prose acts: a file opens Code at its line as a new history entry; a doc opens Docs at its line; a chip of another project switches to it; an alarm opens its run', async () => {
  const { acts } = await import('../engine/dash/pages/inbox-acts.mjs');
  const pushed = [], src = [], feeds = []; let streams = 0, renders = 0;
  globalThis.history = { pushState: (a, b, u) => pushed.push(u) };
  try {
    const S = { project: 'kestrel', tab: 'inbox', sub: 'x' }, C = { S, tabUrl: () => `?project=${S.project}&tab=${S.tab}${S.codeFile ? '&file=' + S.codeFile : ''}`, render: () => { renders++; }, openStream: () => { streams++; }, openSrc: (f, l) => src.push([f, l]), feedGo: (p, r) => feeds.push([p, r]) };
    acts['open-file']({ dataset: { file: 'engine/dash/ui.mjs', line: '40-44', project: 'kestrel' } }, C);
    assert.deepEqual([S.tab, S.sub, S.codeFile, pushed, src, streams, renders], ['code', null, 'engine/dash/ui.mjs', ['?project=kestrel&tab=code&file=engine/dash/ui.mjs'], [['engine/dash/ui.mjs', 40]], 0, 1]);
    acts['open-file']({ dataset: { file: 'a.md' } }, C);
    assert.deepEqual(src.at(-1), ['a.md', null], 'no line: the file at its top');
    acts['open-doc']({ dataset: { doc: 'doc-0', line: '3', project: 'other' } }, C);
    assert.deepEqual([S.project, S.tab, S.doc, S.docLine, S.docScroll, streams], ['other', 'docs', 'doc-0', 3, true, 1], 'another project: switched, its stream opened');
    acts['open-alarm']({ dataset: { run: 'RUN-b-7', project: 'kestrel' } }, C);
    assert.deepEqual(feeds, [['kestrel', 'RUN-b-7']], 'the run document, on Summary where its alarm card is');
  } finally { delete globalThis.history; }
});

test('the page asks about a chip once a session: an unresolved path or GRD id is not asked again; a project of its own per request; All projects asks nothing', async () => {
  const { proseAsk } = await import('../engine/dash/pages/inbox-acts.mjs');
  const seen = new Map();
  const first = proseAsk([{ project: 'kestrel', path: 'a.md' }, { project: 'kestrel', path: 'a.md' }, { project: 'kestrel', grd: 'GRD-1' }, { project: 'other', path: 'b/c.mjs' }, { project: 'all', path: 'x.md' }], seen);
  assert.deepEqual(first, { kestrel: { paths: ['a.md'], grd: ['GRD-1'] }, other: { paths: ['b/c.mjs'], grd: [] } });
  seen.get('kestrel').paths.set('a.md', null);   // the answer: nothing
  assert.deepEqual(proseAsk([{ project: 'kestrel', path: 'a.md' }, { project: 'kestrel', grd: 'GRD-1' }, { project: 'other', path: 'b/c.mjs' }], seen), {}, 'asked (answered or on its way): not asked again');
  assert.deepEqual(proseAsk([{ project: 'kestrel', path: 'd.md' }], seen), { kestrel: { paths: ['d.md'], grd: [] } });
});

test('a chip with a project under All projects opens the record in that project (ridGo reads the chip\'s project)', () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const go = html.slice(html.indexOf('function ridGo('), html.indexOf('function placeSet('));
  assert.match(go, /if \(project && S\.project === 'all'\) \{ S\.project = project; openStream\(\); \}/, go);
});

// controller-window X2d (X2-PLAN 3, RM-a-104): a Q chip (prose.mjs idChip, a Docs or Records chip) and a typed Q-n open the controller
// window's inbox panel on that question (cwindow.mjs question: Needs you, the question marked; Resolved if answered since) - the page stays;
// a typed MAIL opens Records with Mail on (pages/ledger-acts.mjs mailGo). No jump goes to a page of questions (X2e: there is none).
test('X2d a Q chip opens the panel on that question; the go-to box sends a Q there and a MAIL to Records', () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const go = html.slice(html.indexOf('function ridGo('), html.indexOf('function placeSet('));
  assert.match(go, /if \(k === 'Q'\) \{ cwin\.question\(id\); return; \}/, 'a Q chip: the panel, on that question');
  assert.doesNotMatch(go, /'inbox'/, 'no Q goes to a page');
  const open = html.slice(html.indexOf('function gotoOpen('), html.indexOf("document.addEventListener('submit'"));
  assert.match(open, /if \(g\.panel\) \{ cwin\.question\(g\.panel\); return; \}/, 'a typed Q-n');
  assert.match(open, /if \(g\.mail\) \{ mailGo\(C, g\.mail, null\); return; \}/); assert.match(html, /import \{[^}]*\bmailGo\b[^}]*\} from '\/pages\/ledger-acts\.mjs'/, 'mailGo is Records\'');
});
