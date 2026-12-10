// RM-30 S1: one renderer for Norn's prose (engine/dash/prose.mjs, on docs.mjs's vendored marked): a question body reads as structure -
// ids and lanes as chips, paths shortened with the full path a title + copy away, measurements as values, before -> after pairs, ranges,
// math symbols - and stays safe (raw HTML escaped, nothing inside code / paths touched, long tokens wrap at 390 px). The Inbox uses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderProse, pathsIn, shortPath, pathOpen, alarmOpen, idChip, pageProse, proseLine } from '../engine/dash/prose.mjs';
import { renderTab, renderDeliverable } from '../engine/dash/ui.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { renderRmEditor } from '../engine/dash/pages/roadmap.mjs';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// the real solve-shack Q-4 body (one paragraph, \r\n, four brief names, measurements, a run id, a lane, a long absolute path)
const Q4 = 'RUN-146 (perf-audit) is done and measured the slow paths. It queued nothing; four ranked briefs sit in D:/work/norn-public/state/solve-shack/notes/perf-audit/: brief-worker-gil.md (one-line GIL switch interval, UI stalls 2.4 s -> ~0.5 s for every worker), brief-inspect-fast.md (Inspect on New job 10.1 s -> ~5.5 s, instant on repeat), brief-long-run-ui.md (5 160-iteration runs stall 0.6-1.9 s per open; rests on synthetic sizes), brief-residual-rust.md (residual file parse 2.7-4.3 s; needs the mesh Rust lane on main; synthetic sizes). Which to queue, and in what order? Check-ins queue none of them without your pick.\r\n';
const CTX = { project: 'solve-shack', lanes: ['perf-audit', 'mesh', 'main'], repo: 'acme/solve' };
const text = h => h.replace(/<[^>]+>/g, '');

test('the Q-4 body: run + lane chips, the long path shortened (full path in the title and the copy button), pairs, ranges', () => {
  const h = renderProse(Q4, CTX);
  assert.match(h, /<a class="rid r-run" href="#" data-rid="RUN-146" data-project="solve-shack">RUN-146<\/a>/);
  assert.match(h, /data-rid="L:perf-audit"[^>]*>perf-audit<\/a>/, 'a known lane named bare is a lane chip');
  assert.match(h, /<code class="pp" title="D:\/work\/norn-public\/state\/solve-shack\/notes\/perf-audit\/"><span class="pw"><span class="ps">…\/notes\/<\/span><\/span><span class="ps">perf-audit<\/span><\/code>/);
  assert.match(h, /data-act="copy-path" data-copy="D:\/work\/[^"]*perf-audit\/"/);
  for (const f of ['brief-worker-gil.md', 'brief-inspect-fast.md', 'brief-long-run-ui.md', 'brief-residual-rust.md']) assert.match(h, new RegExp(`class="pp" title="${f}"><span class="ps">${f}</span></code>`), f);
  assert.match(h, /<span class="pba" title="before → after"><span class="pv">2.4\u00a0s<\/span><span class="parr">→<\/span><span class="pv">≈0.5\u00a0s<\/span><\/span>/);
  assert.match(h, /<span class="pv">10.1\u00a0s<\/span><span class="parr">→<\/span><span class="pv">≈5.5\u00a0s<\/span>/);
  assert.match(h, /<span class="pv prange">0.6–1.9\u00a0s<\/span>/);
  assert.match(h, /<span class="pv prange">2.7–4.3\u00a0s<\/span>/);
  assert.doesNotMatch(h, /data-rid="L:mesh"|data-rid="L:main"/, 'a plain-word lane (mesh, main) is a chip only right after "lane"');
  assert.match(text(h), /5 160-iteration runs/, 'a count beside a word is left alone');
  assert.doesNotMatch(h, /\r/);
  assert.deepEqual(pathsIn(Q4), ['D:/work/norn-public/state/solve-shack/notes/perf-audit/', 'brief-worker-gil.md', 'brief-inspect-fast.md', 'brief-long-run-ui.md', 'brief-residual-rust.md']);
});

test('markdown and line breaks: \\r\\n kept as a break, lists, emphasis, code, tables', () => {
  const h = renderProse('Lead line\r\nsecond line\r\n\r\n- one **bold**\r\n- two `x = 1`\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 s | 2 |\r\n', CTX);
  assert.match(h, /<p>Lead line<br>second line<\/p>/);
  assert.match(h, /<li>one <strong>bold<\/strong><\/li>/);
  assert.match(h, /<code>x = 1<\/code>/);
  assert.match(h, /<td><span class="pv">1\u00a0s<\/span><\/td>/);
  assert.equal(renderProse('', CTX), '');
  assert.equal(renderProse(null, CTX), '');
});

test('every reference kind goes where the dashboard shows it; PR and commit link to the repo', () => {
  const h = renderProse('Q-4 DEC-2 DIR-22 RM-30 RUN-9 DLV-3 WVR-1 MAIL-14 L:perf-audit, PR #17 and commit 1a2b3c4d5e; `c863183ab`', CTX);
  for (const [id, k] of [['Q-4', 'q'], ['DEC-2', 'dec'], ['DIR-22', 'dir'], ['RM-30', 'rm'], ['RUN-9', 'run'], ['L:perf-audit', 'l']]) assert.match(h, new RegExp(`<a class="rid r-${k}" href="#" data-rid="${id}"`), id);
  assert.match(h, /<a class="rid r-dlv" href="#" data-dlv="DLV-3" data-project="solve-shack">/, 'a deliverable opens its drawer');
  assert.match(h, /<span class="rid r-wvr" title="norn rec show WVR-1">WVR-1<\/span>/, 'no page lists waivers: a chip, not a link');
  assert.match(h, /<button type="button" class="rid r-mail" data-act="open-mail" data-mail="MAIL-14" data-project="solve-shack" title="MAIL-14: open it in Records">MAIL-14<\/button>/, 'a mail opens on Records (readable-text S8, X2d)');
  assert.match(h, /<a class="rid r-pr" href="https:\/\/github.com\/acme\/solve\/pull\/17" target="_blank" rel="noopener noreferrer">PR #17<\/a>/);
  assert.match(h, /commit <a class="rid r-sha" href="https:\/\/github.com\/acme\/solve\/commit\/1a2b3c4d5e"[^>]*>1a2b3c4<\/a>/);
  assert.match(h, /href="https:\/\/github.com\/acme\/solve\/commit\/c863183ab"/, 'a sha alone in backticks');
  const bare = renderProse('PR #17 and commit 1a2b3c4d5e', { ...CTX, repo: null });
  assert.match(bare, /<span class="rid r-pr">PR #17<\/span>/);
  assert.match(bare, /<span class="rid r-sha" title="1a2b3c4d5e">1a2b3c4<\/span>/);
  assert.doesNotMatch(renderProse('the total was 1234567 and deadbee is a word', CTX), /r-sha/, 'hex with no git word is not a sha');
});

test('math: >= <= != ~ x as symbols, values with units, $...$ monospace, money stays money', () => {
  const h = renderProse('rate >= 0.43 %/h, a <= b, x != y, ~4 s, 3x faster, 2 x 3; $a_1 + b^2$ costs $3 and 50% in 5-10 min', CTX);
  assert.match(h, /rate <span class="pv">≥ 0.43\u00a0%\/h<\/span>/, 'a bound on a value is part of the value');
  assert.match(h, /a <span class="pop">≤<\/span> b/);
  assert.match(h, /x <span class="pop">≠<\/span> y/);
  assert.match(h, /<span class="pv">≈4\u00a0s<\/span>/);
  assert.match(h, /<span class="pv">3×<\/span> faster/);
  assert.match(h, /2 <span class="pop">×<\/span> 3/);
  assert.match(h, /<code class="pmath">a_1 \+ b<sup>2<\/sup><\/code>/, 'a power is a superscript inside $...$ too (readable-text S1 G1)');
  assert.match(h, /costs <span class="pv">\$3<\/span>/);
  assert.match(h, /<span class="pv">50%<\/span>/);
  assert.match(h, /<span class="pv prange">5–10\u00a0min<\/span>/);
  assert.doesNotMatch(renderProse('on 2026-11-18 at 10:15', CTX), /pv|prange/, 'a date is not a range');
});

test('adversarial: HTML injection, a path containing ->, a lane that is an ordinary word, ids inside code, very long tokens', () => {
  const inj = renderProse('<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) "quoted" & <b>', CTX);
  assert.doesNotMatch(inj, /<script|<img|<b>|href="javascript/i);
  assert.match(inj, /&lt;script&gt;/);
  const arrow = renderProse('moved /tmp/a->b/c.txt then queued -> running', CTX);
  assert.match(arrow, /title="\/tmp\/a-&gt;b\/c.txt"><span class="pw"><span class="ps">…\/a-&gt;b\/<\/span><\/span><span class="ps">c.txt<\/span><\/code>/, 'the arrow inside a path stays the path');
  assert.match(arrow, /queued <span class="parr">→<\/span> running/, 'a word arrow outside it is drawn');
  const word = renderProse('the main thing is the main lane; then lane main', { ...CTX, lanes: ['main'] });
  assert.equal((word.match(/data-rid="L:main"/g) || []).length, 1, 'only "lane main" is a chip');
  const code = renderProse('run `norn rec show Q-4 --full` (Q-4) and\n```\nRUN-146 -> 2.4 s C:\\x\\y.md\n```', CTX);
  assert.match(code, /<code>norn rec show Q-4 --full<\/code>/, 'an id inside a code span is code');
  assert.match(code, /<pre class="code"><code class="hljs">RUN-146 -&gt; 2.4 s C:\\x\\y.md<\/code><\/pre>/, 'nothing inside a fenced block is touched');
  assert.equal((code.match(/data-rid="Q-4"/g) || []).length, 1);
  const win = renderProse('see D:\\cfg\\x\\.claude\\settings.json.', CTX);
  assert.match(win, /title="D:\\cfg\\x\\.claude\\settings.json"><span class="pw"><span class="ps">…\/.claude\/<\/span><\/span><span class="ps">settings.json<\/span><\/code>/, 'markdown never eats a backslash in a path; the full stop stays outside');
  assert.match(win, /<\/span>\.<\/p>/);
  const ph = renderProse('a \uE000\uE100\uE001 b', CTX);
  assert.doesNotMatch(ph, /[\uE000-\uF8FF]/, 'a placeholder smuggled into the text is dropped');
  const longTok = 'x'.repeat(300);
  assert.match(renderProse(longTok, CTX), new RegExp(`<p>${longTok}</p>`), 'a long token renders whole (CSS overflow-wrap:anywhere wraps it)');
});

test('long text clamps behind "more" only when asked; sanitize runs last; shortPath keeps the tail', () => {
  const long = renderProse(Q4, { ...CTX, clamp: true, key: 'solve-shack:Q-4' });
  assert.match(long, /^<div class="prose pclamp" data-key="solve-shack:Q-4">/);
  assert.match(long, /<button type="button" class="ghost pmore" data-act="prose-more" aria-expanded="false">more<\/button>$/);
  assert.doesNotMatch(renderProse('short', { ...CTX, clamp: true, key: 'k' }), /pclamp|pmore/);
  assert.equal(renderProse('x', { sanitize: () => 'CLEAN' }), 'CLEAN');
  // inline: text inside a line (a <p>, an <li>) is one <span> - no <div> or <p> a browser would hoist out of the line; never clamped
  const inl = renderProse(Q4, { ...CTX, inline: true, clamp: true, key: 'k' });
  assert.match(inl, /^<span class="prose pinline">[\s\S]*<\/span>$/); assert.doesNotMatch(inl, /<(div|p)\b|pmore/);
  assert.match(inl, /data-rid="RUN-146"/);
  assert.equal(renderProse('no **context** line', { inline: true }), '<span class="prose pinline">no <strong>context</strong> line</span>');
  assert.equal(shortPath('engine/dash/ui.mjs'), '…/dash/ui.mjs');
  assert.equal(shortPath('dash/ui.mjs'), 'dash/ui.mjs');
});

// readable-text S1 (RM-b-30): the renderer's three faults (F1-F3) and the marks the records need (G1, G2, G4-G8, G11); every probe is
// text from this home's records (state/norn/notes/readable-text/scripts/render.mjs part 1)
const B = { project: 'norn', lanes: ['ci-fix', 'cache-warm', 'dash-speed'], homes: ['a', 'b'], repo: 'acme/norn' };
test('S1 faults: a strict (in)equality stays as written, a pair leaves its comma outside, a rule id is no path', () => {
  const f1 = renderProse('one strip request per render 2 !== 1, and a === b', B);
  assert.doesNotMatch(f1, /≠=/);
  assert.match(f1, /<span class="pv pcmp"><span class="pv">2<\/span><span class="pop pmono">!==<\/span><span class="pv">1<\/span><\/span>/, 'a number pair is one comparison, the operator as written');
  assert.match(f1, /a <span class="pop pmono">===<\/span> b/);
  const f2 = renderProse('K16 31->0, next 1,234 -> 12,379, server.mjs 1778 -> 1589', B);
  assert.match(f2, /<span class="pv">31<\/span><span class="parr">→<\/span><span class="pv">0<\/span><\/span>, next/, 'the comma is outside the pair');
  assert.match(f2, /<span class="pv">1,234<\/span><span class="parr">→<\/span><span class="pv">12,379<\/span>/, 'a thousands comma stays in the number');
  const f3 = renderProse('1 BLOCK K10, rule K21.js.0 and K21.js', B);
  assert.doesNotMatch(f3, /title="K21.js"[^>]*>K21.js<\/code><[^>]*><svg[^]*?<\/button><\/span>\.0/, 'K21.js.0 is no path chip');
  assert.match(text(f3), /rule K21\.js\.0 and/);
  assert.deepEqual(pathsIn('rule K21.js.0'), []);
});

test('S1 G1: a comparison is one value mark, a power a superscript, x_i untouched, the same inside $...$', () => {
  const h = renderProse('loop_over 4 > 3 and loop_max 274>250; net >= 75; 719 s > 600 s; cost n^2 and 2^10 rows; x_i stays', B);
  assert.match(h, /<span class="pv pcmp"><span class="pv">4<\/span><span class="pop">&gt;<\/span><span class="pv">3<\/span><\/span>/);
  assert.match(h, /<span class="pv pcmp"><span class="pv">274<\/span><span class="pop">&gt;<\/span><span class="pv">250<\/span><\/span>/);
  assert.match(h, /net <span class="pv">≥ 75<\/span>/);
  assert.match(h, /<span class="pv pcmp"><span class="pv">719\u00a0s<\/span><span class="pop">&gt;<\/span><span class="pv">600\u00a0s<\/span><\/span>/);
  assert.match(h, /cost <span class="ppow">n<sup>2<\/sup><\/span> and <span class="ppow">2<sup>10<\/sup><\/span> rows/);
  assert.match(text(h), /x_i stays/);
  assert.match(renderProse('loop stalled 27x >=1 s', B), /<span class="pv">27×<\/span> <span class="pv">≥1\u00a0s<\/span>/, 'a count of times is no side of a comparison (hand check)');
  assert.match(renderProse('the bound is $t <= 2 n^2$ per pass', B), /<code class="pmath">t ≤ 2 n<sup>2<\/sup><\/code>/);
  assert.match(renderProse('ms <= stallSeen, a != b', B), /ms <span class="pop">≤<\/span> stallSeen, a <span class="pop">≠<\/span> b/, 'an operator between words is typeset as before');
});

test('S1 G2: a path keeps its line inside the chip as data-line; pathsIn gives the path alone', () => {
  const h = renderProse('windows shard 2/4: tests/dash-latency.test.mjs:82 failed; see ui.mjs:40-44 and `engine/dash/prose.mjs:12`.', B);
  assert.match(h, /<span class="ppath" data-path="tests\/dash-latency.test.mjs" data-project="norn" data-line="82"><code class="pp" title="tests\/dash-latency.test.mjs:82"><span class="pw"><span class="ps">tests\/<\/span><\/span><span class="ps">dash-latency.test.mjs:82<\/span><\/code><button[^>]*data-copy="tests\/dash-latency.test.mjs:82"/);
  assert.match(h, /<span class="ppath" data-path="ui.mjs" data-project="norn" data-line="40-44"><code class="pp" title="ui.mjs:40-44"><span class="ps">ui.mjs:40-44<\/span><\/code>/);
  assert.match(h, /<span class="ppath" data-path="engine\/dash\/prose.mjs" data-project="norn" data-line="12"><code class="pp" title="engine\/dash\/prose.mjs:12"><span class="pw"><span class="ps">…\/dash\/<\/span><\/span><span class="ps">prose.mjs:12<\/span><\/code>/);
  assert.deepEqual(pathsIn('tests/dash-latency.test.mjs:82 and ui.mjs:40-44 and `engine/dash/prose.mjs:12`'), ['tests/dash-latency.test.mjs', 'ui.mjs', 'engine/dash/prose.mjs']);
});

test('S1 G4-G7: guard and CI ids, lanes of a home, id ranges, a sha after main / head / tip / at / red', () => {
  const g4 = renderProse('GRD-b-239 raised; CI-47602361825 red', B);
  assert.match(g4, /<span class="rid r-grd" data-grd="GRD-b-239" data-project="norn" title="norn rec show GRD-b-239">GRD-b-239<\/span>/);
  assert.match(g4, /<a class="rid r-ci" href="https:\/\/github.com\/acme\/norn\/actions\/runs\/47602361825" target="_blank" rel="noopener noreferrer">CI-47602361825<\/a>/);
  assert.match(renderProse('CI-47602361825', { ...B, repo: null }), /<span class="rid r-ci">CI-47602361825<\/span>/);
  const g5 = renderProse('L:b/cache-warm parked; RUN-b-1976 on b/ci-fix; goes to a/outside-kills; c/ci-fix and src/ci-fix stay', B);
  assert.match(g5, /<a class="rid r-l" href="#" data-rid="L:b\/cache-warm" data-project="norn">L:b\/cache-warm<\/a>/);
  assert.match(g5, /<a class="rid r-l" href="#" data-rid="L:b\/ci-fix" data-project="norn" title="lane ci-fix of home b">b\/ci-fix<\/a>/);
  assert.equal((g5.match(/data-rid="L:/g) || []).length, 2, 'an unknown lane or home stays plain');
  const g6 = renderProse('applied Q-b-138..145 and GRD-b-237/238; RUN-b-12/3 is no range', B);
  assert.match(g6, /data-rid="Q-b-138"[^>]*>Q-b-138<\/a>\.\.<a class="rid r-q" href="#" data-rid="Q-b-145" data-project="norn">145<\/a>/);
  assert.match(g6, /title="norn rec show GRD-b-237">GRD-b-237<\/span>\/<span class="rid r-grd" data-grd="GRD-b-238" data-project="norn" title="norn rec show GRD-b-238">238<\/span>/);
  assert.match(g6, /data-rid="RUN-b-12"[^>]*>RUN-b-12<\/a>\/3 is/, 'a second number below the first is no range');
  const list = renderProse('idle RM-44/45/47/19 here', B);
  assert.deepEqual([...list.matchAll(/data-rid="([^"]+)"[^>]*>([^<]+)</g)].map(m => `${m[1]}=${m[2]}`), ['RM-44=RM-44', 'RM-45=45', 'RM-47=47', 'RM-19=19'], 'a list is a chip per number');
  const g7 = renderProse('landed on main 0f38d14 via PR #558; head 18e5bf7; tip 4127ac1; at b938a7b; main red 780bf19b; red team', B);
  for (const s of ['0f38d14', '18e5bf7', '4127ac1', 'b938a7b', '780bf19']) assert.match(g7, new RegExp(`class="rid r-sha"[^>]*>${s}<`), s);
});

test('S1 G8 and G11: an agent is a quiet mark that opens nothing; an outcome after a run chip is its chip', () => {
  const g8 = renderProse('role:checkin@b mailed role:controller@a; home b owns it; the home page and home c stay', B);
  assert.match(g8, /<span class="pwho" title="the checkin role of home b">role:checkin@b<\/span> mailed <span class="pwho" title="the controller role of home a">role:controller@a<\/span>/);
  assert.match(g8, /<span class="pwho" title="home b">home b<\/span> owns/);
  assert.equal((g8.match(/pwho/g) || []).length, 3, 'an unknown home and the word home stay plain');
  assert.doesNotMatch(g8, /<a [^>]*pwho/, 'opens nothing');
  const g11 = renderProse('RUN-b-705 DONE; RUN-b-1965 STOPPED 5/6; RUN-b-9 KILLED, RUN-b-8 LOST; RUN-b-7 HANDOFF; HANDOFF carried; DEC-b-1 DONE', B);
  for (const [r, o] of [['705', 'done'], ['1965', 'stopped'], ['9', 'killed'], ['8', 'lost'], ['7', 'handoff']]) assert.match(g11, new RegExp(`data-rid="RUN-b-${r}"[^>]*>RUN-b-${r}</a> <span class="chip ${o}">${o.toUpperCase()}</span>`), r);
  assert.equal((g11.match(/class="chip /g) || []).length, 5, 'an outcome word not after a run chip stays plain');
});

// readable-text S2: the page asks POST /api/prose/resolve about what a chip names (pages/inbox-acts.mjs proseLinks) and swaps in the opener
test('S2: an unresolved path or GRD chip names what the page asks about and its project; the openers open the file at its line, the doc, the run', () => {
  const h = renderProse('see tests/x.test.mjs:82, PLAN.md and GRD-b-239', B);
  assert.match(h, /<span class="ppath" data-path="tests\/x.test.mjs" data-project="norn" data-line="82"><code class="pp" title="tests\/x.test.mjs:82"><span class="pw"><span class="ps">tests\/<\/span><\/span><span class="ps">x.test.mjs:82<\/span><\/code><button type="button" class="pcopy" data-act="copy-path"/);
  assert.match(h, /<span class="ppath" data-path="PLAN.md" data-project="norn"><code class="pp"/);
  assert.match(h, /<span class="rid r-grd" data-grd="GRD-b-239" data-project="norn" title="norn rec show GRD-b-239">GRD-b-239<\/span>/);
  assert.equal(pathOpen('tests/x.test.mjs:82', { code: 'tests/x.test.mjs' }, 'norn'), '<button type="button" class="pp lnk" data-act="open-file" data-file="tests/x.test.mjs" data-line="82" data-project="norn" title="tests/x.test.mjs:82 - open in Code"><span class="pw"><span class="ps">tests/</span></span><span class="ps">x.test.mjs:82</span></button>');
  assert.equal(pathOpen('D:/w/repo/engine/dash/ui.mjs', { code: 'engine/dash/ui.mjs' }, 'norn'), '<button type="button" class="pp lnk" data-act="open-file" data-file="engine/dash/ui.mjs" data-project="norn" title="D:/w/repo/engine/dash/ui.mjs - open in Code"><span class="pw"><span class="ps">…/dash/</span></span><span class="ps">ui.mjs</span></button>');
  assert.equal(pathOpen('PLAN.md:3', { doc: 'doc-0' }, 'norn'), '<button type="button" class="pp lnk" data-act="open-doc" data-doc="doc-0" data-line="3" data-project="norn" title="PLAN.md:3 - open in Docs"><span class="ps">PLAN.md:3</span></button>');
  assert.equal(pathOpen('x.md', { doc: 'doc-1' }, null), '<button type="button" class="pp lnk" data-act="open-doc" data-doc="doc-1" title="x.md - open in Docs"><span class="ps">x.md</span></button>', 'no project: no data-project');
  // S7b: the resolve route is the one way a path opens - a docs field (no answer sends one since S7) draws no opener; the chip names
  // its path (data-path), which the page asks POST /api/prose/resolve about
  const d = renderProse('read ui.mjs:40', { ...B, docs: { 'ui.mjs': 'k-1' } });
  assert.match(d, /<span class="ppath" data-path="ui.mjs" data-project="norn" data-line="40"><code class="pp" title="ui.mjs:40">/); assert.doesNotMatch(d, /data-doc|open-doc/);
  assert.equal(alarmOpen('GRD-b-238', 'RUN-b-7', 'norn', '238'), '<button type="button" class="rid r-grd" data-act="open-alarm" data-run="RUN-b-7" data-project="norn" title="GRD-b-238: open RUN-b-7, where its alarm card is">238</button>');
  assert.match(alarmOpen('GRD-1', 'RUN-2', null, '<b>'), /^<button type="button" class="rid r-grd" data-act="open-alarm" data-run="RUN-2" title="GRD-1: open RUN-2, where its alarm card is">&lt;b&gt;<\/button>$/, 'the label escaped');
});

// readable-text R2: the copy icon was a box of its own after the path - it wrapped alone to the next line, and the path broke at its
// "-"; each "/" part is one box (.ps), the parts before the last wrap (.pw), the chip ends on its last part and does not wrap (.pp nowrap)
test('R2: a path chip draws each "/" part as one box; the copy icon stays on its last part\'s line; it shows on hover with a mouse, always on touch', () => {
  const h = renderProse('checks ids from tests/dash-pause.test.mjs and setup.mjs\'s doctor line', B), css = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'css', 'base.css'), 'utf8');
  assert.match(h, /<code class="pp" title="tests\/dash-pause.test.mjs"><span class="pw"><span class="ps">tests\/<\/span><\/span><span class="ps">dash-pause.test.mjs<\/span><\/code><button type="button" class="pcopy"/, 'the last part and the icon meet with nothing between');
  assert.match(h, /<code class="pp" title="setup.mjs"><span class="ps">setup.mjs<\/span><\/code><button type="button" class="pcopy"[^]*?<\/button><\/span>&#39;s doctor line/, 'one part: one box');
  assert.equal(text(h).trim(), 'checks ids from tests/dash-pause.test.mjs and setup.mjs&#39;s doctor line', 'the text reads as written');
  assert.equal(pathOpen('engine/lib/nid.mjs:14', { code: 'engine/lib/nid.mjs' }, null).replace(/^<button[^>]*>|<\/button>$/g, ''), '<span class="pw"><span class="ps">…/lib/</span></span><span class="ps">nid.mjs:14</span>', 'the opener draws the same parts');
  assert.match(css, /\.ppath\{[^}]*white-space:nowrap/, 'no break between the path and its icon'); assert.match(css, /\.ppath \.pp\{[^}]*white-space:nowrap/, 'the chip is nowrap itself (a thread\'s .ev code is pre-wrap)'); assert.match(css, /\.ppath \.pw,\.ppath \.ps\{white-space:normal\}/, 'the parts wrap');
  assert.match(css, /\.ppath \.ps\{[^}]*display:inline-block/, 'a part breaks inside only when it is wider than the line');
  assert.match(css, /@media \(hover:hover\) and \(pointer:fine\) and \(min-width:721px\)\{[^}]*\.pcopy\{clip-path:inset\(50%\);pointer-events:none/, 'with a mouse the icon waits for hover or focus');
  // R2c: hidden by clip-path (no pixel, still in the Tab order), not opacity - a hidden icon is no fade for the Norn look to redraw solid
  assert.match(css, /\.ppath:hover \.pcopy,\.ppath:focus-within \.pcopy\{clip-path:none;pointer-events:auto\}/, 'hover or focus shows it'); assert.doesNotMatch(css, /\.pcopy\{[^}]*(opacity|visibility|display:none)/, 'not a fade, not out of the Tab order');
  // R2b: the hidden icon kept its box, a hole before the comma; placed out of the line at its own spot, it takes no room and lies over the text
  assert.match(css, /\.ppath\{[^}]*position:relative/, 'the chip holds its icon (a scroller between them would leave it behind)');
  assert.match(css, /@media \(hover:hover\) and \(pointer:fine\) and \(min-width:721px\)\{[^}]*\.pcopy\{[^}]*position:absolute[^}]*background:var\(--soft\)/, 'with a mouse the icon takes no room, opaque over the text');
});

// readable-text R3b: a block of 90ch ends its lines in more places - a path that fits broke after its "…/", a "(" stood alone at a line's
// end before its chip. A part of 3 characters or fewer rides with its neighbour; an opening bracket and its chip are one (.pnb nowrap)
test('R3b: a path\'s stub part rides with the next; an opening bracket and the chip after it do not part; a path chip moves whole', () => {
  const h = renderProse('L:ci-fix waits on the same file (Q-b-45), and [RUN-b-7] read "L:ci-fix" and (state/norn/notes/x/OVERHEAD.md); f(Q-b-46)', B);
  assert.match(h, /file <span class="pnb">\(<a class="rid r-q"[^>]*data-rid="Q-b-45"[^>]*>Q-b-45<\/a><\/span>\), and/, 'the bracket and its id chip');
  assert.match(h, / <span class="pnb">\[<a class="rid r-run"[^>]*>RUN-b-7<\/a><\/span>\] read <span class="pnb">&quot;<a class="rid r-l"[^>]*>L:ci-fix<\/a><\/span>&quot;/, 'a [ and an opening quote');
  assert.match(h, /and <span class="pnb">\(<span class="ppath" data-path="state\/norn\/notes\/x\/OVERHEAD.md"[^]*?<\/button><\/span><\/span>\);/, 'a bracket and its path chip');
  assert.match(h, /f\(<a class="rid r-q"[^>]*>Q-b-46<\/a>\)/, 'a bracket inside a word is no opening one');
  assert.equal(text(h).replace(/\s+/g, ' ').trim(), 'L:ci-fix waits on the same file (Q-b-45), and [RUN-b-7] read &quot;L:ci-fix&quot; and (…/x/OVERHEAD.md); f(Q-b-46)', 'the text reads as written');
  assert.equal(pathOpen('a/b/x.c', { code: 'a/b/x.c' }, null).replace(/^<button[^>]*>|<\/button>$/g, ''), '<span class="ps">…/b/x.c</span>', 'every part a stub: one box');
  assert.equal(pathOpen('state/notes/overhead-audit/OVERHEAD.md', { doc: 'd' }, null).replace(/^<button[^>]*>|<\/button>$/g, ''), '<span class="pw"><span class="ps">…/overhead-audit/</span></span><span class="ps">OVERHEAD.md</span>', '"…/" rides with the next part');
  assert.equal(pathOpen('lib/abc/x.md', { doc: 'd' }, null).replace(/^<button[^>]*>|<\/button>$/g, ''), '<span class="pw"><span class="ps">…/abc/</span></span><span class="ps">x.md</span>');
  const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'css', 'base.css'), 'utf8');
  assert.match(css, /\.ppath \.pp\{[^}]*display:inline-block[^}]*max-width:calc\(100% - 3em\)/, 'a chip narrower than the line moves whole; a wider one breaks after a "/"');
  assert.match(css, /\.pnb\{white-space:nowrap\}/, 'no break between the bracket and its chip');
  assert.match(css, /\.qmsg\{[^}]*max-width:min\(100%,calc\(90ch \+ 23px\)\)/, 'a reply\'s box ends with its text\'s measure');
});

// readable-text S6: one idChip draws every id chip a page draws beside a text; pageProse / proseLine give a page's free texts the renderer
test('S6: idChip is the page\'s id chip - a jump, a DLV drawer, a titled WVR; its label, title and class; proseLine renders a line with a project\'s keys', () => {
  assert.equal(idChip('DIR-4', { project: 'p' }), '<a class="rid r-dir" href="#" data-rid="DIR-4" data-project="p">DIR-4</a>');
  assert.equal(idChip('L:gen', {}), '<a class="rid r-l" href="#" data-rid="L:gen">L:gen</a>', 'no project: no data-project');
  assert.equal(idChip('DLV-4', { project: 'p' }), '<a class="rid r-dlv" href="#" data-dlv="DLV-4" data-project="p">DLV-4</a>');
  assert.equal(idChip('DIR-43', { project: 'k' }, { label: '‹ previous', title: 'DIR-43', cls: 'dstep' }), '<a class="rid r-dir dstep" href="#" data-rid="DIR-43" data-project="k" title="DIR-43">‹ previous</a>');
  assert.equal(idChip('WVR-2', {}, { label: '<b>' }), '<span class="rid r-wvr" title="norn rec show WVR-2">&lt;b&gt;</span>', 'no page opens it: titled with its command, the label escaped');
  const san = h => h.replace('pinline', 'pinline san'), ctx = { project: 'norn', prose: { norn: { lanes: ['ci-fix'], homes: ['b'], repo: 'o/r' } }, sanitize: san };
  assert.deepEqual(pageProse(ctx), { lanes: ['ci-fix'], homes: ['b'], repo: 'o/r', project: 'norn', sanitize: san });
  assert.deepEqual(pageProse(ctx, 'other'), { project: 'other', sanitize: san }, 'another project: its own keys (none asked yet)');
  assert.equal(proseLine('lane ci-fix ran RUN-b-9: 31->0', pageProse(ctx)), renderProse('lane ci-fix ran RUN-b-9: 31->0', { ...pageProse(ctx), inline: true }));
  assert.match(proseLine('see DEC-2', pageProse(ctx)), /^<span class="prose pinline san">see <a class="rid r-dec" href="#" data-rid="DEC-2" data-project="norn">DEC-2<\/a><\/span>$/);
  assert.equal(proseLine('', pageProse(ctx)), '');
});

// readable-text S8 (DEC-b-391, Q-b-146 'inbox'): a mail has a page - X2d: the Records page's Mail kind. A MAIL chip is a button that opens it there
// (pages/ledger-acts.mjs open-mail); WVR keeps its command title, as no page lists waivers
test('S8: a MAIL chip opens the mail in the Inbox, in its project; a label is escaped; WVR still names its command', () => {
  assert.equal(idChip('MAIL-b-9', { project: 'p' }), '<button type="button" class="rid r-mail" data-act="open-mail" data-mail="MAIL-b-9" data-project="p" title="MAIL-b-9: open it in Records">MAIL-b-9</button>');
  assert.equal(idChip('MAIL-3', {}, { label: '<3>' }), '<button type="button" class="rid r-mail" data-act="open-mail" data-mail="MAIL-3" title="MAIL-3: open it in Records">&lt;3&gt;</button>', 'no project: no data-project');
  assert.match(renderProse('as MAIL-b-635 said', { project: 'p', inline: true }), /as <button type="button" class="rid r-mail" data-act="open-mail" data-mail="MAIL-b-635" data-project="p"/);
  assert.match(renderProse('MAIL-b-1..3', { project: 'p' }), /data-mail="MAIL-b-1"[^]*\.\.<button[^>]*data-mail="MAIL-b-3"[^>]*>3<\/button>/, 'a range: its two ends, each a chip that opens');
  assert.doesNotMatch(renderProse('MAIL-b-9', {}), /norn rec show MAIL/, 'the "no page shows it" title is gone for MAIL');
  assert.equal(idChip('WVR-2', {}), '<span class="rid r-wvr" title="norn rec show WVR-2">WVR-2</span>');
});

test('S6: no page file of this stage builds an id chip itself - each imports idChip from prose.mjs', () => {
  for (const f of ['pages/slop.mjs', 'pages/roadmap.mjs', 'pages/docs.mjs', 'pages/ledger.mjs', 'cards.mjs', 'ui.mjs']) {
    const src = fs.readFileSync(new URL(`../engine/dash/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /data-(rid|dlv)="\$\{/, `${f} draws no chip anchor by hand`);
    assert.match(src, /import \{[^}]*\bidChip\b[^}]*\} from '\.\.?\/prose\.mjs'/, `${f} imports idChip`);
  }
});

test('S6: the Roadmap - an item\'s why, a drift line, an unplaced row and the editor\'s why go through the inline renderer; a card\'s tooltip stays plain', () => {
  const item = { id: 'RM-3', kind: 'item', title: 'T', phase: 'present', status: 'building', why: 'RUN-b-9 cut K16 31->0 in engine/dash/ui.mjs', links: ['dlv:DLV-4', 'lane:gen'], horizon: null,
    live: [], queued: [], stages: [], branches: [], spans: [], first: null, progress: { done: 0, total: 0 }, last: null, last_evidence: null,
    flags: { claimed: null, drift: ['typed BUILT, DEC-7 says otherwise'], idle: null, gone: ['DIR-9'] }, children: [], state: 'open' };
  const tree = it => ({ project: 'p', title: 'P', generated: '2030-01-10T12:00:00Z', themes: [{ id: 'RM-1', kind: 'theme', title: 'Core', state: 'open', children: [it], counts: { past: 0, present: 1, future: 0 } }],
    unplaced: [{ id: 'L:stray', why: 'live lane, no item; asked Q-4' }, { id: 'feat/x', why: 'branch done 3 d ago' }], counts: { items: 1, present: 1, drift: 1, unplaced: 2 } });
  const ctx = { project: 'p', prose: { p: { lanes: ['gen'], homes: [], repo: null } }, now: Date.parse('2030-01-10T12:00:00Z') };
  const h = renderTab('roadmap', tree(item), ctx), row = h.slice(h.indexOf('id="rm-RM-3"'));
  assert.match(row, /<span class="mute"><span class="prose pinline"><a class="rid r-run" href="#" data-rid="RUN-b-9" data-project="p">RUN-b-9<\/a> cut K16 <span class="pba"[^]*?<span class="ppath" data-path="engine\/dash\/ui.mjs"/, 'the why: a run chip, a before → after pair, a path chip');
  assert.match(row, /<a class="rid r-dlv" href="#" data-dlv="DLV-4" data-project="p">DLV-4<\/a> <a class="rid r-l" href="#" data-rid="L:gen" data-project="p">L:gen<\/a>/, 'the links: idChip');
  assert.match(row, /<div>Drift: <span class="prose pinline">typed BUILT, <a class="rid r-dec" href="#" data-rid="DEC-7" data-project="p">DEC-7<\/a> says otherwise<\/span><\/div>/);
  assert.match(row, /<div>Link gone: <span class="prose pinline"><a class="rid r-dir" href="#" data-rid="DIR-9" data-project="p">DIR-9<\/a><\/span><\/div>/);
  assert.match(h, /id="rm-drift"[^]*?<div class="small"><span class="prose pinline">typed BUILT, <a class="rid r-dec"/, 'the drift audit');
  const un = h.slice(h.indexOf('id="rm-unplaced"'));
  assert.match(un, /<a class="rid r-l" href="#" data-rid="L:stray" data-project="p">L:stray<\/a> <span class="small"><span class="prose pinline">live lane, no item; asked <a class="rid r-q" href="#" data-rid="Q-4" data-project="p">Q-4<\/a><\/span><\/span>/);
  assert.match(un, /<span class="id">feat\/x<\/span> <span class="small"><span class="prose pinline">branch done <span class="pv">3/, 'not an id: its name as it was, its why marked');
  const board = renderTab('roadmap', tree(item), { ...ctx, rm: { view: 'board' } });
  assert.match(board, /data-rm-row title="RUN-b-9 cut K16 31-&gt;0 in engine\/dash\/ui.mjs">/, 'a card\'s tooltip: the why as plain text');
  const ed = renderRmEditor(tree({ ...item, state: 'dropped', dropped: { why: 'per DEC-8, see PLAN.md' } }), 'RM-3', {});
  assert.match(ed, /<p class="small mute"><span class="prose pinline"><a class="rid r-run" href="#" data-rid="RUN-b-9" data-project="p">/, 'the editor: the why');
  assert.match(ed, /<h4>Dropped<\/h4><p class="small"><span class="prose pinline">per <a class="rid r-dec" href="#" data-rid="DEC-8" data-project="p">DEC-8<\/a>, see <span class="ppath"/, 'the editor: why it was dropped');
  assert.match(ed, /<textarea data-rme="note" rows="3" maxlength="4000"><\/textarea>/, 'the note is an input: its text stays as typed');
});

test('S6: a deliverable\'s ruling and question are id chips (idChip), with the deliverable\'s project', () => {
  const h = renderDeliverable({ id: 'DLV-1', project: 'p', branch: 'b/x', state: 'unknown', unknown_why: 'no PR found', ruling: 'Q-3', asked: 'Q-4', native: false, target: 'merged' });
  assert.match(h, /no PR found · ruling <a class="rid r-q" href="#" data-rid="Q-3" data-project="p">Q-3<\/a> in the Inbox/);
  assert.match(h, /<a class="rid r-q" href="#" data-rid="Q-4" data-project="p">Q-4<\/a> \(one per deliverable\)/);
});

// readable-text S3: a one-paragraph wall is drawn broken where its writer broke it - numbered points, "; " clauses, a leading label - and
// only drawn so: the words and their order never change (the markers and the semicolons stay as written)
const WALL = 'reviewed RUN-b-1957 lanes-planned S2 (done, PR #555 open; DLV-b-198); applied owner answers Q-b-138 to Q-b-145 after the owner ruled on the batch in the morning; '
  + 'Scope: no controller mail this cycle because the inbox stayed empty for the whole of the window; no open question for the owner, nothing waits on a ruling of theirs; '
  + 'rate held steady across the day with no stall in the worker pool and no alarm raised by the guards at any point';
const lines = h => h.replace(/<br>|<\/(?:p|li)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const words = s => s.replace(/\s+/g, ' ').trim();
test('S3: numbered points at a paragraph\'s top level are its lead and a list that keeps the written markers; inside code or brackets, or alone, they split nothing', () => {
  const p = renderProse('Seen on solve-shack: (1) DLV-b-8 shows merged and asked together. (2) Q-b-6 stays open, see `x (3) y`. (3) the row repeats (once (4) here).', B);
  assert.match(p, /^<div class="prose"><p><b class="plab">Seen on solve-shack:<\/b><\/p>\n?<ol class="ppts"><li>\(1\) <a class="rid r-dlv"[^>]*>DLV-b-8<\/a> shows merged and asked together\.<\/li><li>\(2\) <a class="rid r-q"[^>]*>Q-b-6<\/a> stays open, see <code>x \(3\) y<\/code>\.<\/li><li>\(3\) the row repeats \(once \(4\) here\)\.<\/li><\/ol>/);
  const b = renderProse('Two fixes: 1) drop the alias 2) move the test to tests/x.test.mjs', B);
  assert.match(b, /<ol class="ppts"><li>1\) drop the alias<\/li><li>2\) move the test to <span class="ppath"/, '1) 2)');
  const a = renderProse('Which one? (a) keep the branch behaviour (b) keep main (c) both behind a flag', B);
  assert.match(a, /<p>Which one\?<\/p>\n?<ol class="ppts"><li>\(a\) keep the branch behaviour<\/li><li>\(b\) keep main<\/li><li>\(c\) both behind a flag<\/li><\/ol>/, '(a) (b)');
  for (const t of ['Q-b-6 answered (b) on Tuesday', 'then (b) and (c) follow', 'see `(1) a (2) b` here', 'it (says (1) one (2) two) twice', 'only (1) once', 'and 3) three 4) four'])
    assert.doesNotMatch(renderProse(t, B), /ppts|<ol/, t);
  assert.doesNotMatch(renderProse('Two fixes: (1) a (2) b', { ...B, inline: true }), /ppts|<ol|<li|plab/, 'ctx.inline gets none of it');
});

test('S3: a paragraph over 400 characters with three or more top-level "; " clauses is one clause to a line (ledger.mjs splitClauses), its semicolons kept; a shorter one is untouched', () => {
  const h = renderProse(WALL, B);
  assert.match(h, /^<div class="prose"><p class="plines">reviewed <a[^>]*>RUN-b-1957<\/a> lanes-planned S2 \(done, <a class="rid r-pr"[^>]*>PR #555<\/a> open; <a class="rid r-dlv"[^>]*>DLV-b-198<\/a>\);<br>applied owner answers /, 'a clause in brackets stays whole');
  assert.equal((h.match(/;<br>/g) || []).length, 4, 'five clauses, four line breaks, each semicolon kept');
  assert.match(h, /;<br><b class="plab">Scope:<\/b> no controller mail/, 'a clause that opens with a label: the label bold');
  assert.doesNotMatch(renderProse('a short one; with three clauses; all of them under the bar', B), /plines|<br>/, 'under 400 characters: untouched');
  assert.doesNotMatch(renderProse(WALL.split('; ').slice(0, 2).join('; ') + ' ' + 'and more words '.repeat(20), B), /plines/, 'two clauses: untouched');
  assert.doesNotMatch(renderProse(WALL, { ...B, inline: true }), /plines|<br>|plab/, 'ctx.inline gets none of it');
  // the hand check (MAIL-b-165, DIR-b-38): the writer's own lines stand - only a line over 400 is split; a split that cuts a quotation is none
  const own = renderProse(`Fold this into part-proof; it is the same function; say so.\n${WALL}`, B);
  assert.match(own, /^<div class="prose"><p class="plines">Fold this into part-proof; it is the same function; say so\.<br>reviewed /, 'a short line of a long paragraph stays whole');
  assert.equal((own.match(/;<br>/g) || []).length, 4);
  assert.doesNotMatch(renderProse(`${WALL}; inline as "(a) one; (b) two; (c) three" here`, B), /plines/, 'a "; " inside a quotation: the line stays whole');
  const src = fs.readFileSync(new URL('../engine/dash/prose.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{[^}]*\bsplitClauses\b[^}]*\bsplitPoints\b[^}]*\} from '\.\/ledger\.mjs'|import \{[^}]*\bsplitPoints\b[^}]*\bsplitClauses\b[^}]*\} from '\.\/ledger\.mjs'/, 'one splitter: ledger.mjs\'s');
});

test('S3: a sentence or clause that opens with a capitalised label of at most three words and a colon has the label bold; nothing else does', () => {
  const h = renderProse('Fix: read the checklist under the stage heading. Open: the second file is not known. Next: S6 round 1.\n\nSource: the audit notes', B);
  for (const l of ['Fix:', 'Open:', 'Next:', 'Source:']) assert.match(h, new RegExp(`<b class="plab">${l}</b> `), l);
  const no = renderProse('the rule: lower case. Home b owns it: four words. DEC-b-231: an id. Owner report 2026-11-19: a date. at C:\\x\\y.md', B);
  assert.doesNotMatch(no, /plab/);
  assert.doesNotMatch(renderProse('Fix: read the checklist', { ...B, inline: true }), /plab/, 'ctx.inline gets none of it');
  assert.match(renderProse('- Fix: one\n- (2) two', B), /<li><b class="plab">Fix:<\/b> one<\/li>/, 'a list item opens a line too');
});

test('S3: display only - the rendered text, read as a copy would, is the words as written, in order; a clamped text still clamps', () => {
  const t = 'Owner report: the list misreports. Seen on solve-shack: (1) DLV-b-8 shows merged and asked together. (2) Q-b-6 stays open. (3) the row repeats.';
  for (const s of [t, WALL, 'Fix: read the checklist under the stage heading. Open: the second file is not known.']) {   // a label adds no line
    const h = renderProse(s, { ...B, repo: null });
    assert.equal(words(lines(h)), words(s), s.slice(0, 30));
    if (s !== t && s !== WALL) continue;
    assert.ok(lines(h).split('\n').filter(Boolean).length > 1, 'and it is broken into lines');
  }
  const c = renderProse('Pick one: (1) keep (2) drop (3) park (4) ask', { ...B, clamp: true, key: 'k' });
  assert.match(c, /^<div class="prose pclamp" data-key="k">/, 'five lines drawn from one: clamped to 3 and "more" on the phone');
  assert.match(c, /data-act="prose-more"/);
  assert.doesNotMatch(renderProse('Pick one: keep', { ...B, clamp: true, key: 'k' }), /pclamp/);
});

test('S3: the Ledger page\'s rows are unchanged - it splits its lines before it renders, inline', () => {
  const now = Date.parse('2026-01-02T05:00Z'), d = { file: 'L.md', total: 3, count: 100, offset: 0, more: false,
    ledger: ['# Ledger', `- meta 2026-01-02T03:04Z: ${WALL}`, '- auto 2026-01-02T03:05Z: Fix: (1) one thing (2) another; next: Open: S6'] };
  const h = renderTab('ledger', d, { project: 'norn', now, prose: { norn: B } });
  assert.doesNotMatch(h, /ppts|plines|plab/);
  assert.ok(h.includes(`<div class="ledhead">${proseLine('reviewed RUN-b-1957 lanes-planned S2 (done, PR #555 open; DLV-b-198)', pageProse({ project: 'norn', prose: { norn: B } }))}</div>`));
  assert.match(h, /<div class="ledsub"><b>next<\/b> <span class="prose pinline">Open: S6<\/span><\/div>/);
});

test('the browser, S3: at 390 px a broken wall clamps to 3 lines with "more", opens to its points one to a line, and the page never scrolls sideways', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'phone-wall' } });
    const body = `Owner report: the Overview misreports. Seen on solve-shack: (1) DLV-b-8 shows merged and asked together. (2) Q-b-6 stays open. (3) the row repeats.\n\n${WALL}`;
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'A wall?', lane: 'phone-wall', body, options: [{ key: 'A', text: 'fine' }] } }).id, q = `#q-${id}`;
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=${id}`), 'lanes');   // X2e: a #q= link opens the controller window's panel on the question
      assert.ok(await pg.until(`!!document.querySelector('${q} .qbody .prose ol.ppts')`, 60000), 'the points are a list');
      assert.ok(await pg.ev(`document.querySelector('${q} .qbody .prose').getBoundingClientRect().height < 120`), 'clamped: a 3-line preview');
      await pg.ev(`document.querySelector('${q} .pmore').click(); true`);
      assert.ok(await pg.ev(`(() => { const li = [...document.querySelectorAll('${q} ol.ppts > li')].map(e => e.getBoundingClientRect().top); return li.length === 3 && li[0] < li[1] && li[1] < li[2]; })()`), 'one point to a line');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

test('the browser, S2: at 390 px a 200-character path that is a file of the project wraps as a button; a tap opens Code at its line as a new entry, Back returns', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    const rel = `notes/${'a-long-folder-name-for-the-phone-'.repeat(3)}x/${'and-a-long-file-name-'.repeat(3)}y.md`.slice(0, 200).replace(/-*$/, '') + '.md';
    fs.mkdirSync(path.dirname(path.join(f.pa.root, rel)), { recursive: true }); fs.writeFileSync(path.join(f.pa.root, rel), 'one\ntwo\nthree\n');
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'phone-path' } });   // a question names its lane (records.mjs validateData)
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'Where is it?', lane: 'phone-path', body: `It is in ${rel}:3 now.`, options: [{ key: 'A', text: 'fine' }] } }).id, q = `#q-${id}`;
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=${id}`), 'lanes');   // X2e: a #q= link opens the controller window's panel on the question
      const btn = `document.querySelector('${q} .qbody button.pp[data-act=open-file]')`;
      assert.ok(await pg.until(`!!${btn}`, 60000), 'the chip became a button once the page asked');
      assert.equal(await pg.ev(`${btn}.dataset.file + ':' + ${btn}.dataset.line`), `${rel}:3`);
      await pg.ev(`document.querySelector('${q} .pmore')?.click(); true`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the long path wraps: no sideways scroll');
      await pg.ev(`${btn}.click(); true`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'code' && new URLSearchParams(location.search).get('file') === ${JSON.stringify(rel)}`, 60000), 'Code at that file');
      assert.ok(await pg.until(`!document.querySelector('#srcview').hidden && !!document.querySelector('#srcview-body tr.focus#srcl-3')`, 30000), 'the viewer at its line');
      await pg.ev('history.back(); true');
      assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && /tab=lanes/.test(location.search)`, 60000), 'Back returns to the page the panel was opened on');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

test('the Inbox: a Q-4-like body shows chips, a shortened path, a before→after pair; options are cards; 390 px never scrolls sideways', async t => {
  const f = await fixture();
  try {
    const S = f.pa.state, deep = `${f.pa.root.replace(/\\/g, '/')}/notes/perf-audit/a-very-long-folder-name-that-would-push-a-phone-sideways-if-it-did-not-wrap/`;
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'perf-audit' } });
    record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'Which perf-audit briefs to queue?', lane: 'perf-audit',
      body: Q4.replace('D:/work/norn-public/state/solve-shack/notes/perf-audit/', deep),
      options: [{ key: 'A', text: 'Queue worker-gil and inspect-fast now; hold the other two', cost: 'two Claude runs' }, { key: 'B', text: 'Queue all four in listed order', cost: 'four runs, last two on synthetic evidence' }, { key: 'C', text: 'Queue none yet', cost: 'none' }],
      recommend: { key: 'A', why: 'the first two are measured on the real PF2 files (RUN-146); the last two rest on synthetic sizes' } } });
    const ib = (await f.get('/api/inbox?project=kestrel')).data, keys = (await f.get('/api/prose?project=kestrel')).data;
    assert.ok(keys.lanes.includes('perf-audit'), 'the page\'s keys (GET /api/prose, readable-text S7) carry the project lanes');
    const h = inboxPanel('needs', ib, { project: 'kestrel', now: Date.now(), prose: { kestrel: keys } });
    const q = h.slice(h.indexOf('<article class="q openq" id="q-Q-2"'), h.indexOf('</article>', h.indexOf('id="q-Q-2"')));
    assert.match(q, /<div class="qbody"><div class="prose pclamp" data-key="kestrel:Q-2">/);
    assert.match(q, /data-rid="RUN-146"/);
    assert.match(q, /data-rid="L:perf-audit"/);
    assert.match(q, /><span class="pw"><span class="ps">…\/perf-audit\/<\/span><\/span><span class="ps">a-very-long-folder-name-that-would-push-a-phone-sideways-if-it-did-not-wrap<\/span><\/code>/);
    assert.match(q, /<span class="pba" title="before → after">/);
    assert.match(q, /<div class="opt rec" data-key="A" role="radio" aria-checked="false"[^>]*><div class="ohead"><b class="okey">A<\/b><div class="obody"><div class="otitle"><div class="prose">[^]*?<span class="orec"><svg[^]*?<\/svg>recommended<\/span><\/div>/);
    assert.match(q, /<div class="ocost"><span class="olab">cost<\/span><div class="prose"><p>two Claude runs<\/p>/);
    assert.match(q, /<div class="owhy"><span class="olab">why<\/span><div class="prose"><p>the first two are measured on the real PF2 files <span class="pnb">\(<a class="rid r-run"/);
    assert.equal((q.match(/class="owhy"/g) || []).length, 1, 'only the recommended card carries the why');
    assert.match(q, /<div class="opt" data-key="B" role="radio" aria-checked="false"[^>]*>/);
    if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=Q-2`);
      assert.ok(await pg.until(`document.querySelector('#q-Q-2 .qbody .prose')`, 60000), 'the question shows');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
      assert.ok(await pg.ev(`(() => { const r = document.querySelector('#q-Q-2 .qbody .prose').getBoundingClientRect(); return r.height < 120 && r.right <= 390; })()`), 'a 3-line preview');
      assert.ok(await pg.ev(`getComputedStyle(document.querySelector('#q-Q-2 .pmore')).display !== 'none'`), '"more" on the phone');
      await pg.ev(`document.querySelector('#q-Q-2 .pmore').click()`);
      assert.ok(await pg.ev(`document.querySelector('#q-Q-2 .qbody .prose').classList.contains('open') && document.querySelector('#q-Q-2 .qbody .prose').getBoundingClientRect().height > 120`), 'more opens it');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the opened body wraps its long path');
      assert.ok(await pg.ev(`[...document.querySelectorAll('#q-Q-2 .opt')].every(o => { const r = o.getBoundingClientRect(); return r.left >= 0 && r.right <= 390; })`), 'the option cards fit');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});
