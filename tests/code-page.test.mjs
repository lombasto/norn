// SPEC dash-owner-1123 s.7 (K3, K4, page side; RM-a-60: the fix-first sort and columns, the drawer's partners and fixes): pages/code.mjs rendered in node from synthetic parts - the summary (<= 4 numbers), Files
// (fileTable, sorts, the folder filter, show more), the file drawer (growth chart, last commits, the viewer), Growth (timeChart + the
// fastest), Heat (the oversized file past the fence), Map (the drawn map in a sandboxed iframe on /code-map/; none drawn: the
// not-built text, no iframe) - and its loader's requests. RM-a-92 S6: mapMessage (the map frame's request for the viewer, checked) and,
// with a browser, the map's three buttons opening the viewer through it while a message from another window opens nothing. The 390 px
// check is CI's page test once the SHELL lane wires the page.
// code-heat S3: Heat opens on "Where the time goes" (no store: not measured yet, never a number), the drawer's Time block, codeAt's time.
// code-heat S9: the drawer opens on "What it is for" (the header, its source line, Owns, Called by; none and no graph said as words).
// code-heat S11: Map lists a card per area under the map's frame (fresh with its source links, stale with its mark and the old text,
// missing with the command, pinned), codeAt's part=map carries them and the switch, and at 390 px the cards do not scroll sideways.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { code, codeLoad, CODE_SUBS, mapMessage } from '../engine/dash/pages/code.mjs';
import { setPauses } from '../engine/dash/cells.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { mapData } from '../engine/lib/codemapdata.mjs';
import { drawGraphMap, graphMapPage } from '../engine/lib/codemapgraph.mjs';
import { foldedUse } from './helpers/usestore-fixture.mjs';
import crypto from 'node:crypto';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { codeAt, codeCmd } from '../engine/lib/codecli.mjs';
import { handOverTime } from '../engine/lib/codetime.mjs';
import { foldTime } from '../engine/lib/codetimestore.mjs';

test.after(cleanTmp);
process.env.TZ = 'UTC';   // the dash prints local time (cells.mjs fmtTime): pin the zone these expectations are written in

const WEEKS = Array.from({ length: 26 }, (_, i) => new Date(Date.parse('2026-05-29T12:00:00Z') + i * 7 * 86400e3).toISOString().slice(0, 10));
const ramp = (a, b) => WEEKS.map((_, i) => Math.round(a + (b - a) * i / 25));
const row = (file, o) => ({ file, lines: 100, tokens: 1240, test_tokens: 0, per_line: 12.4, lang: 'javascript', growth: ramp(80, 100), delta: 20, pct: 25, churn_90d: 300, rel_churn: 3, commits_90d: 4, fan_in: 2, importance: 50, fix_first: 60, fixes_365d: 3, ...o });
const base = o => ({ project: 'kestrel', index: { at: '2026-11-20T12:00:00Z', sha: 'abc123def456' }, total: { files: 783, lines: 98400, tokens: 5383003, test_tokens: 1906356, w1m: 5.383003, w200k: 26.915015, net_30d: -1200, hotspot: 'engine/dash/server.mjs' }, ...o });
const LIST = { sort: 'importance', folder: '', folders: [['engine', 300], ['engine/dash', 40], ['tests', 252]], limit: 2, matched: 783, shown: 2, size: { files: 783, lines: 98400, tokens: 5383003, test_tokens: 1906356, tests_pct: 35, per_line: 54.7, w1m: 5.383003, w200k: 26.915015 },
  rows: [row('engine/dash/server.mjs', { lines: 2180, delta: 640, pct: 41, churn_90d: 3900, importance: 98 }), row('docs/notes.md', { lang: 'markdown', fan_in: null, fan_in_why: 'not a graph language', importance: 97 })] };

test('K3 the summary and Files: at most 4 numbers; the table with growth sparkline + delta, churn, fan-in, importance; sorts, folder filter, show more', () => {
  const h = code(base({ sub: 'files', list: LIST }));
  assert.deepEqual(CODE_SUBS.map(([k]) => k), ['files', 'growth', 'heat', 'map']);
  assert.equal((h.match(/class="subnum/g) || []).length, 4);
  assert.match(h, /id="code-sum"[^]*98,400[^]*lines[^]*~5\.4M[^]*tokens · 5\.4 x a 1M window · 27 x 200k[^]*<b class="mono">-1,200<\/b><span class="small mute">lines in 30 days, net<\/span>[^]*server\.mjs[^]*top hotspot/);
  assert.match(h, /<tr data-act="code-file" data-id="engine\/dash\/server\.mjs" tabindex="0"><td data-label="file"><span class="mono small">engine\/dash\/server\.mjs<\/span><\/td><td data-label="lines" class="num">2,180<\/td><td data-label="tokens" class="num">~1\.2k<\/td><td data-label="26 w" class="num"><span class="mono cspark" aria-hidden="true">[▁-█]{26}<\/span> \+41 %<\/td><td data-label="churn 90 d" class="num">3,900<\/td><td data-label="fan-in" class="num">2<\/td><td data-label="importance" class="num">98<\/td><td data-label="fixes 365 d" class="num">3<\/td><td data-label="fix first" class="num">60<\/td><\/tr>/);
  assert.match(h, /data-id="docs\/notes\.md"[^]*?<td data-label="fan-in" class="num"><span class="mute" title="not a graph language">n\/a<\/span><\/td>/, 'no graph language: n/a, the reason as its title');
  assert.match(h, /data-act="code-sort" data-sort="importance" aria-pressed="true"[^]*data-sort="fix_first" aria-pressed="false">fix first<[^]*data-sort="lines" aria-pressed="false"/);
  assert.match(code(base({ sub: 'files', list: { ...LIST, sort: 'fix_first' } })), /data-sort="fix_first" aria-pressed="true"/);
  assert.match(h, /fix first = of churn, fan-in and fixes \(not built yet/, 'no signals stored: says so');
  const na = code(base({ sub: 'files', list: { ...LIST, fixes: { status: 'n/a', reason: '0 of 9 commits carry a type' }, rows: [row('a.mjs', { fix_first: null, fixes_365d: null })] } }));
  assert.match(na, /\(n\/a: 0 of 9 commits carry a type\)[^]*<td data-label="fixes 365 d" class="num"><span class="mute">n\/a<\/span><\/td><td data-label="fix first" class="num"><span class="mute">n\/a<\/span><\/td>/);
  assert.match(h, /<select id="code-folder" data-act="code-folder" aria-label="folder"><option value="" selected>all<\/option><option value="engine">engine \(300\)<\/option><option value="engine\/dash">engine\/dash \(40\)<\/option>/);
  assert.match(code(base({ sub: 'files', list: { ...LIST, folder: 'tests' } })), /<option value="tests" selected>/);
  assert.doesNotMatch(h.match(/id="code-sum"[^]*?<\/div><\/div>/)[0], /783/, 'the file count left the summary for the total line');
  assert.match(h, /data-sort="lines" aria-pressed="false">lines<\/button><button class="hf" data-act="code-sort" data-sort="tokens" aria-pressed="false">tokens</);
  assert.match(h, /<p class="small" id="code-size">783 files · 98,400 lines · ~5\.4M tokens · 55 tokens a line · tests 35 % · 5\.4 x a 1M window, 27 x 200k<\/p>[^]*id="code-rows"/, 'the folder filter\'s total line above the table');
  const old = code(base({ sub: 'files', total: { ...base().total, tokens: null, test_tokens: null, w1m: null, w200k: null }, list: { ...LIST, size: { ...LIST.size, tokens: null, test_tokens: null, tests_pct: null, per_line: null, w1m: null, w200k: null }, rows: [row('a.mjs', { tokens: null, per_line: null })] } }));
  assert.match(old, /id="code-sum"[^]*not built yet[^]*id="code-size">783 files · 98,400 lines · tokens not built yet<[^]*<td data-label="tokens" class="num"><span class="mute">n\/a<\/span>/, 'an index without tokens: not built yet, no number');
  assert.match(h, /showing 2 of 783 · <button class="lnk" data-act="code-more" data-limit="42">show more<\/button>/);
  assert.match(code(base({ sub: 'files', list: null, index: null, total: null })), /id="code-files"[^]*not built yet[^]*norn code history/);
  assert.equal((code(base({ sub: 'files', list: null, index: null, total: null })).match(/class="subnum/g) || []).length, 0, 'no index: no number');
});

test('the file drawer: its growth chart, its last commits, the code viewer over /api/source; an unreadable file says why', () => {
  const file = { ...row('engine/a.mjs', { lines: 3 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [{ sha: 'abc123def456', day: '2026-11-10', subject: 'feat: grow a', added: 2, deleted: 0 }] };
  const h = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, source: { file: 'engine/a.mjs', text: 'const a = 1;\nexport { a };\n', lines: 3 } }));
  assert.match(h, /<aside id="code-file" class="drawer cfile" aria-label="File detail">[^]*engine\/a\.mjs[^]*data-act="code-file-close"/);
  assert.match(h, /id="code-file"[^]*class="tchart" data-chart="code-file-growth"/);
  const tf = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file: { ...file, tokens: 12400, per_line: 38.2, read_tokens: 13100, handoff: 300000, read_pct: 4 } }));
  assert.match(tf, /id="code-file"[^]*fix first 60 · ~12\.4k tokens · 38 a line · ~13\.1k to read whole \(4 % of a worker&#39;s hand-off line, 300k\)<\/div>/);
  assert.match(code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file: { ...file, tokens: null, per_line: null, read_tokens: null } })), /fix first 60 · tokens not built yet<\/div>/);
  assert.match(h, /id="code-file-commits"[^]*abc123de[^]*2026-11-10[^]*feat: grow a[^]*\+2 -0/);
  assert.match(h, /id="code-file"[^]*class="codeview" id="srcview-code"[^]*<tr id="srcl-1">/);
  assert.match(code(base({ sub: 'files', list: LIST, file_id: 'x.bin', file: { ...file, file: 'x.bin' }, source: { error: 'Not a text file' } })), /id="code-file"[^]*Not a text file/);
  assert.match(code(base({ sub: 'files', list: LIST, file_id: 'gone.mjs', file: null })), /id="code-file"[^]*not in the index/);
  assert.match(h, /id="code-file-partners"[^]*not built yet/, 'no signals stored');
});

test('the file drawer: the files that change together with it and its last fixes; an untyped history reads n/a with the reason', () => {
  const file = { ...row('engine/a.mjs', { lines: 3, fix_first: 71 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [], signals: 'abc123def456',
    partners: [{ file: 'engine/b.mjs', shared: 4, share: 0.67, landings: 5 }], fixes: { n_90d: 1, n_365d: 2, last: [{ sha: 'fed321cba654', day: '2026-10-20', subject: 'fix(a): off by one', type: 'fix' }] }, fixes_na: null };
  const h = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, source: { file: 'engine/a.mjs', text: 'x\n' } }));
  assert.match(h, /fix first 71/);
  assert.match(h, /Changes together with[^]*id="code-file-partners"[^]*engine\/b\.mjs[^]*4 shared landings · 67 % of this file's · it has 5/);
  assert.match(h, /Last fixes[^]*1 in 90 days, 2 in 365 days[^]*id="code-file-fixes"[^]*fed321cb[^]*2026-10-20[^]*fix\(a\): off by one/);
  assert.match(code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file: { ...file, partners: [] } })), /id="code-file-partners">no file over the thresholds/);
  const na = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file: { ...file, fix_first: null, fixes: null, fixes_na: '0 of 9 commits carry a type' } }));
  assert.match(na, /fix first n\/a[^]*id="code-file-fixes">n\/a: 0 of 9 commits carry a type/);
});

test('K3 Growth: lines per top-level area over 26 weeks and the 10 fastest-growing files', () => {
  const areas = [{ key: 'engine', label: 'engine', points: WEEKS.map((x, i) => ({ x, y: 1000 + i })) }, { key: 'tests', label: 'tests', points: WEEKS.map((x, i) => ({ x, y: 500 + i })) }];
  const fastest = Array.from({ length: 10 }, (_, i) => row(`engine/f${i}.mjs`, { delta: 100 - i }));
  const sizes = [{ area: 'engine', files: 300, lines: 60000, tokens: 2400000, test_tokens: 0, tests_pct: 0, per_line: 40, w1m: 2.4, w200k: 12 }, { area: 'tests', files: 252, lines: 30000, tokens: 1900000, test_tokens: 1900000, tests_pct: 100, per_line: 63.3, w1m: 1.9, w200k: 9.5 }];
  const h = code(base({ sub: 'growth', days: WEEKS, areas, sizes, fastest }));
  assert.match(h, /id="code-areas"[^]*<td data-label="area"><span class="mono small">engine<\/span><\/td><td data-label="files" class="num">300<\/td><td data-label="lines" class="num">60,000<\/td><td data-label="tokens" class="num">~2\.4M<\/td><td data-label="tokens a line" class="num">40<\/td><td data-label="tests" class="num">0 %<\/td><td data-label="x a 1M window" class="num">2\.4<\/td>[^]*tests[^]*100 %/);
  assert.match(h, /id="code-growth"[^]*id="code-areas"[^]*id="code-fastest"/, 'under the chart, above the fastest');
  assert.match(h, /class="tchart" data-chart="code-growth"[^]*data-series="engine"[^]*data-series="tests"/);
  assert.equal((h.match(/data-act="code-file" data-id="engine\/f\d\.mjs"/g) || []).length, 10);
  assert.match(h, /id="code-fastest"[^]*engine\/f0\.mjs[^]*\+100/);
  // +1,064 of a file with 2,927 lines added and 1,863 deleted stood under "the most lines added"
  assert.match(h, /id="code-fastest"><h3>Fastest growing <span class="mute small">lines grown over 26 weeks, net<\/span>/);
  assert.match(code(base({ sub: 'growth', days: null })), /id="code-growth"[^]*not built yet<\/span> the growth over time [^]*the next tick<\/span> starts it\)/, 'an index with no such part: said, no empty chart, and it comes though main stands still');
});

test('K4 Heat: the three outlier lists, size, growth and churn charts; the oversized fixture file is past the fence', () => {
  const pts = v => Array.from({ length: 9 }, (_, i) => ({ id: `engine/m${i}.mjs`, label: `engine/m${i}.mjs`, value: v + i }));
  const size = [...pts(100), { id: 'engine/huge.mjs', label: 'engine/huge.mjs', value: 5000 }];
  const h = code(base({ sub: 'heat', size, growth: pts(10), churn: pts(40) }));
  for (const k of ['size', 'growth', 'churn']) assert.match(h, new RegExp(`id="code-heat-${k}"`));
  assert.match(h, /id="code-heat-size"[^]*class="wobar out" data-act="code-file" data-id="engine\/huge\.mjs"/);
  assert.doesNotMatch(h, /class="wobar out" data-act="code-file" data-id="engine\/m\d\.mjs"/);
  assert.match(h, /id="code-heat-growth"><h3>Fastest growing <span class="mute small">lines grown over 26 weeks, net · past the fence/);
});

// code-heat S3: where the time goes (codetimestore.mjs), as /api/code?part=heat returns it
const HEAT_NOW = Date.parse('2026-12-02T12:00:00Z'), TIME = { window: { days: 7, from: '2026-11-26', to: '2026-12-02' }, as_of: '2026-12-02T11:30:00.000Z',
  kinds: { dash: { profiles: 12, wall_us: 34200000, idle_us: 30000000, busy_us: 4200000, counted: true, interval_us: 10000 } },
  fns: [{ kind: 'dash', file: 'engine/dash/server.mjs', name: 'route', line: 2280, self_us: 900000, total_us: 2100000, share: 900000 / 4200000 },
    { kind: 'dash', file: 'engine/lib/records.mjs', name: 'loadState', line: 40, self_us: 300000, total_us: 1500000, share: 300000 / 4200000 }] };
test('code-heat S3 Heat: "Where the time goes" heads the view, the top functions in the given order; no store: not measured yet, no number', () => {
  const none = code(base({ sub: 'heat', size: [], growth: [], churn: [], time: null }));
  const card = none.match(/<div class="card" id="code-heat-time">[^]*?<\/div>/)?.[0];
  assert.ok(card, 'the card is there with no store'); assert.ok(none.indexOf('id="code-heat-time"') < none.indexOf('id="code-heat-size"'), 'it heads the view');
  assert.match(card, /not measured yet \(`norn code time`\)/); assert.doesNotMatch(card.replace(/<[^>]*>/g, ''), /\d/, 'never a zero');
  const h = code(base({ sub: 'heat', size: [], growth: [], churn: [], time: TIME }), { now: HEAT_NOW });
  assert.ok(h.indexOf('id="code-heat-time"') < h.indexOf('id="code-heat-size"'));
  assert.match(h, /<div class="tablecard" id="code-heat-time"><h3>Where the time goes <span class="mute small">dash: 12 profiles, busy 4\.2 s against idle 30\.0 s, measured while the call counters are on · the last 7 days, as of 11:30 · share = self time over that process&#39;s busy time<\/span><\/h3>/);
  assert.match(h, /<tr data-act="code-file" data-id="engine\/dash\/server\.mjs" tabindex="0"><td data-label="function"><span class="mono small">route<\/span><\/td><td data-label="file"><span class="mono small">engine\/dash\/server\.mjs:2280<\/span><\/td><td data-label="process">dash<\/td><td data-label="self" class="num">900\.0 ms<\/td><td data-label="total" class="num">2,100 ms<\/td><td data-label="share of busy" class="num">21\.4 %<\/td><\/tr><tr data-act="code-file" data-id="engine\/lib\/records\.mjs"/);
  assert.match(code(base({ sub: 'heat', time: { ...TIME, kinds: { dash: { ...TIME.kinds.dash, counted: false } } } })), /measured with the call counters off/);
  assert.match(code(base({ sub: 'heat', index: null, total: null, time: TIME })), /id="code-heat-time"[^]*route[^]*id="code-heat-index"[^]*not built yet/, 'no index: the time still shows');
  assert.deepEqual(CODE_SUBS.map(([k]) => k), ['files', 'growth', 'heat', 'map'], 'still four views');
});

test('code-heat S13: the time table prints N samples for a samples kind\'s rows and its kind words, never ms / s; the drawer names its count apart', () => {
  const SK = 'file:py-spy:samples', t = { ...TIME, kinds: { ...TIME.kinds, [SK]: { profiles: 1, wall_us: 36, idle_us: 0, busy_us: 36, counted: false, interval_us: null, unit: 'samples' } },
    fns: [...TIME.fns, { kind: SK, file: 'game/main.py', name: 'inner', line: 2, self_us: 10, total_us: 20, share: 10 / 36 }] };
  const h = code(base({ sub: 'heat', size: [], growth: [], churn: [], time: t }));
  assert.match(h, /data-id="game\/main\.py" tabindex="0"><td data-label="function"><span class="mono small">inner<\/span><\/td><td data-label="file"><span class="mono small">game\/main\.py:2<\/span><\/td><td data-label="process">file:py-spy:samples<\/td><td data-label="self" class="num">10 samples<\/td><td data-label="total" class="num">20 samples<\/td><td data-label="share of busy" class="num">27\.8 %<\/td>/);
  assert.match(h, /900\.0 ms<\/td>/, 'the us kind\'s rows stay in ms');
  const words = h.match(/file:py-spy:samples: [^;·]*/)[0];
  assert.equal(words, 'file:py-spy:samples: 1 profile, busy 36 samples (no sampling rate given: shares only) ');
  const file = { ...row('engine/a.mjs', { lines: 12 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [], signals: 'abc123def456', partners: [], fixes: { n_90d: 0, n_365d: 0, last: [] }, fixes_na: null };
  const ft = { measured: true, kinds: ['dash'], self_us: 250000, total_us: 400000, samples: { [SK]: 10 }, stale: false, fns: [['a', 2, null, 200000, 250000]], lines: [] };
  assert.match(code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: ft })), /id="code-file-time">self 250\.0 ms · total 400\.0 ms in the last 7 days \(dash\) · file:py-spy:samples: 10 samples self \(no sampling rate given: counts, not time\)<\/p>/);
  const only = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: { ...ft, kinds: [], self_us: 0, total_us: 0, fns: [] } }));
  assert.match(only, /id="code-file-time">file:py-spy:samples: 10 samples self \(no sampling rate given: counts, not time\)<\/p>/, 'no us kind: no 0 ms');
});

test('Heat and the drawer: the seconds of a kind of which one run in N is timed are an estimate of all runs; the line says from what, and each number carries ~', () => {
  const tick = { profiles: 138, wall_us: 142333300000, idle_us: 1200000, busy_us: 142332100000, counted: false, interval_us: 1000, unit: 'us', every: 4 };
  const t = { ...TIME, kinds: { ...TIME.kinds, tick }, fns: [{ kind: 'tick', file: 'engine/lib/standing.mjs', name: 'read', line: 485, self_us: 6585031000, total_us: 6585040000, share: 0.0463 }, ...TIME.fns] };
  const h = code(base({ sub: 'heat', size: [], growth: [], churn: [], time: t }), { now: HEAT_NOW });
  assert.match(h, /dash: 12 profiles, busy 4\.2 s against idle 30\.0 s, measured while the call counters are on; tick: busy about 142332\.1 s against idle 1\.2 s in all runs, estimated from 138 profiles \(one run in 4\) taken with the call counters off · the last 7 days, as of 11:30 · ~ = estimated for all runs · share = /);
  assert.match(h, /standing\.mjs:485<\/span><\/td><td data-label="process">tick<\/td><td data-label="self" class="num">~6,585,031 ms<\/td><td data-label="total" class="num">~6,585,040 ms<\/td>/);
  assert.match(h, /server\.mjs:2280<\/span><\/td><td data-label="process">dash<\/td><td data-label="self" class="num">900\.0 ms<\/td><td data-label="total" class="num">2,100 ms<\/td>/, 'every run of the dashboard is timed: measured');
  // records.mjs:358 stood there three times, with 4.1 %, 1.6 % and 13.7 % of busy, and nothing said that each was another process (2026-12-24)
  const twice = code(base({ sub: 'heat', time: { ...t, fns: [{ kind: 'tick', file: 'engine/lib/records.mjs', name: 'loadState', line: 40, self_us: 5787097000, total_us: 5787097000, share: 0.041 }, ...TIME.fns] } }));
  assert.match(twice, /records\.mjs:40<\/span><\/td><td data-label="process">tick<\/td>[^]*?>4\.1 %<[^]*records\.mjs:40<\/span><\/td><td data-label="process">dash<\/td>[^]*?>7\.1 %</, 'one function in two processes: each row names its own');
  const file = { ...row('engine/a.mjs', { lines: 12 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [], signals: 'abc123def456', partners: [], fixes: { n_90d: 0, n_365d: 0, last: [] }, fixes_na: null };
  const ft = { measured: true, kinds: ['dash', 'tick'], self_us: 250000, total_us: 400000, estimated: true, samples: {}, stale: false, fns: [['a', 2, null, 200000, 250000]], lines: [[3, 200000]] };
  const dr = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: ft }));
  assert.match(dr, /id="code-file-time">self ~250\.0 ms · total ~400\.0 ms in the last 7 days \(dash, tick\), estimated: not every run is timed<\/p>/);
  assert.match(dr, /line 2 · ~200\.0 ms self · ~250\.0 ms total<[^]*<span class="mono small">3<\/span> <span class="small mute">~200\.0 ms<\/span>/);
});

// code-heat S7: the ranked list (coderank.mjs, rank.json's rows with a reading) and the sessions (codetimestore.mjs sessionsAt), as part=heat returns them
const use = o => ({ listed: true, source: 'node', runs: 2140, called_in: 3, loaded_in: 3, calls: 9, step: 1, last: '2026-11-30', fns_total: 12, fns_never: 9, data_only: false, browser: false, ...o });
const RANKED = { v: 1, commit: 'abc123def456', as_of: '2026-12-02T10:00:00.000Z',
  measured: { files: 235, not_measured: 809, why: { 'a test': 380, 'no counted process imports it': 74 }, use: { since: '2026-11-01', as_of: '2026-12-02', days: 31, runs: { node: 2140 } }, time: null, signals: 'abc123def456', graph: 'abc123def456', why_none: [] },
  rows: [{ file: 'engine/lib/policy.mjs', lines: 900, tokens: 9000, readings: ['split'], use: use(), time: null, change: { landings: 9, fixes: { n_90d: 2, n_365d: 5 }, partners: 1 },
    hot_fns: [['loadPolicy', 40, 7, null], ['specPolicy', 210, 2, null]], unexplained: [], why: null },
  { file: 'engine/lib/old.mjs', lines: 300, tokens: 3000, readings: ['delete'], use: use({ called_in: 0, loaded_in: 0, calls: 0, step: 0, last: null }), time: null, change: { landings: 1, fixes: { n_90d: 0, n_365d: 0 }, partners: 0 }, hot_fns: [], unexplained: [], why: null },
  { file: 'engine/lib/knot.mjs', lines: 200, tokens: 2000, readings: ['tangled'], use: null, time: null, change: { landings: 6, fixes: null, partners: 3 }, hot_fns: [],
    unexplained: ['docs/knot.md', 'engine/dash/x.css', 'tests/y.test.mjs'], why: 'no counted process imports it' }] };
const SESS = [{ file: 'C:/s/state/code/time/sessions/2026-12-02T09-00-00-dash.cpuprofile', at: '2026-12-02T09:00:00.000Z', cmd: 'dash', seconds: 30, busy_us: 4000000, top: ['engine/dash/server.mjs', 'route', 2280, 900000, 2100000] }];
test('code-heat S7 Heat: the time, the ranked readings (chips, use in words, proof), the sessions, then the outlier lists; no rank: not built yet', () => {
  const pts = v => Array.from({ length: 9 }, (_, i) => ({ id: `engine/m${i}.mjs`, label: `engine/m${i}.mjs`, value: v + i }));
  const h = code(base({ sub: 'heat', size: pts(100), growth: pts(10), churn: pts(40), time: TIME, rank: RANKED, sessions: SESS }), { now: HEAT_NOW });
  const at = id => h.indexOf(`id="${id}"`);
  assert.ok(at('code-heat-time') >= 0 && at('code-heat-time') < at('code-heat-rank') && at('code-heat-rank') < at('code-heat-sessions') && at('code-heat-sessions') < at('code-heat-size'), 'time, ranked, sessions, then the outlier lists');
  assert.match(h, /id="code-heat-rank"><h3>Ranked <span class="mute small">235 files measured at abc123def456, as of 10:00 · use of the last 7 days \(2,140 runs; counted since 2026-11-01 UTC\) · time: not measured · 809 files not measured \(380 a test, 74 no counted process imports it\)/);
  const timed = { ...RANKED, measured: { ...RANKED.measured, time: { since: '2026-11-03', as_of: '2026-12-02T09:00:00.000Z' } } };
  assert.match(code(base({ sub: 'heat', size: [], growth: [], churn: [], rank: timed })), / · time of the last 7 days \(counted since 2026-11-03 UTC\) · 809 files/, 'the runs and the times are of the last 7 days, the dates of the stores');
  const tr = f => h.match(new RegExp(`<tr data-act="code-file" data-id="${f.replace(/[./]/g, '\\$&')}"[^]*?</tr>`))?.[0] ?? '';
  assert.match(tr('engine/lib/policy.mjs'), /chip[^"]*">split<[^]*900[^]*called in 3 of 2,140 runs[^]*loadPolicy[^]*specPolicy/, 'split: its hot functions');
  assert.match(tr('engine/lib/old.mjs'), /chip[^"]*">delete<[^]*300[^]*called in 0 of 2,140 runs/);
  assert.match(tr('engine/lib/knot.mjs'), /tangled[^]*<span class="chip idle"[^>]*>not measured: no counted process imports it<\/span>[^]*docs\/knot\.md[^]*tests\/y\.test\.mjs/, 'not measured is words in a mute chip, never 0');
  assert.match(tr('engine/lib/knot.mjs'), /data-label="fixes 90 d" class="num"><span class="chip idle"[^>]*>not measured<\/span>/);
  assert.match(h, /data-act="code-reading" data-reading="" aria-pressed="true">all <b>3<\/b>[^]*data-reading="split" aria-pressed="false">split <b>1<\/b>[^]*data-reading="delete"[^]*data-reading="tangled"/, 'a filter chip per reading');
  const only = code(base({ sub: 'heat', size: [], growth: [], churn: [], rank: RANKED, reading: 'delete' }));
  assert.match(only, /data-id="engine\/lib\/old\.mjs"/); assert.doesNotMatch(only, /data-id="engine\/lib\/policy\.mjs"/);
  assert.match(h, /id="code-heat-sessions"[^]*dash[^]*30 s[^]*route[^]*engine\/dash\/server\.mjs:2280[^]*2026-12-02T09-00-00-dash\.cpuprofile/);
  assert.doesNotMatch(code(base({ sub: 'heat', size: [], growth: [], churn: [], rank: RANKED })), /id="code-heat-sessions"/, 'no sessions part (S5 absent): not drawn');
  const none = code(base({ sub: 'heat', size: pts(100), growth: [], churn: [], rank: null }));
  assert.match(none, /id="code-heat-rank"[^]*not built yet[^]*norn code rank --write/);
  assert.match(none, /id="code-heat-size"[^]*Biggest/, 'the outlier lists still render under it');
});

test('code-heat S3 the drawer\'s Time block: totals, functions (8 at most) and hottest lines with their text, and how much of the total they hold; stale: totals only; not measured: the reason', () => {
  const file = { ...row('engine/a.mjs', { lines: 12 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [], signals: 'abc123def456', partners: [], fixes: { n_90d: 0, n_365d: 0, last: [] }, fixes_na: null };
  const text = ['// a', 'export function a() {', '  return 1;', '}', 'export function b() {', `  return '${'x'.repeat(100)}';`, '}'].join('\n') + '\n';
  const fns = [['a', 2, null, 200000, 250000], ['b', 5, null, 50000, 50000], ...Array.from({ length: 7 }, (_, i) => [`f${i}`, 8 + i, null, 1000 - i, 1000])];
  const ft = { measured: true, kinds: ['dash'], self_us: 250000, total_us: 400000, samples: {}, stale: false, fns, lines: [[3, 200000], [6, 50000]] };
  const h = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: ft, source: { file: 'engine/a.mjs', text } }));
  assert.match(h, /<h4>Changes together with<\/h4>[^]*<h4>Time<\/h4>[^]*<h4>Last fixes<\/h4>/);
  assert.match(h, /<p class="small" id="code-file-time">self 250\.0 ms · total 400\.0 ms in the last 7 days \(dash\)<\/p>/);
  assert.match(h, /id="code-file-time-fns"><li><span class="mono small">a<\/span> <span class="small mute">line 2 · 200\.0 ms self · 250\.0 ms total<\/span><\/li><li><span class="mono small">b<\/span>/);
  assert.equal((h.match(/id="code-file-time-fns">[^]*?<\/ul>/)[0].match(/<li>/g) || []).length, 8, 'at most 8 functions');
  assert.match(h, /id="code-file-time-lines"><li><span class="mono small">3<\/span> <span class="small mute">200\.0 ms<\/span> <code>return 1;<\/code><\/li><li><span class="mono small">6<\/span> <span class="small mute">50\.0 ms<\/span> <code>return &#39;x{72}…<\/code><\/li>/, 'the line\'s text, cut at 80 characters');
  assert.doesNotMatch(h, /code-file-time-now/, 'the list holds the whole time: nothing to add');
  const part = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: { ...ft, estimated: true, self_us: 55757000, fns: fns.slice(0, 2) }, source: { file: 'engine/a.mjs', text } }));
  assert.match(part, /id="code-file-time">self ~55,757 ms[^<]*<\/p><p class="small mute" id="code-file-time-now">functions and lines below: the file as it is now, ~250\.0 ms of the self time; other versions of it ran the rest<\/p><ul class="tlist" id="code-file-time-fns">/);
  const st = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: { ...ft, stale: true, fns: [], lines: [] }, source: { file: 'engine/a.mjs', text } }));
  assert.match(st, /id="code-file-time">self 250\.0 ms · total 400\.0 ms in the last 7 days \(dash\) · the file changed since it was measured: totals only<\/p>/);
  assert.doesNotMatch(st, /code-file-time-fns|code-file-time-lines/);
  const no = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_time: { measured: false, why: 'no profile of the last 7 days holds engine/a.mjs' } }));
  assert.match(no, /<h4>Time<\/h4><p class="small mute" id="code-file-time">not measured: no profile of the last 7 days holds engine\/a\.mjs<\/p>/);
});

test('code-heat S9 the drawer starts with "What it is for": the header (12 lines, then show all), its source line, Owns, Called by; no header says so; no graph says so', () => {
  const file = { ...row('engine/a.mjs', { lines: 40 }), born: '2026-07-01', bytes: 80, days: WEEKS, last: [], signals: null };
  const text = Array.from({ length: 14 }, (_, i) => `line ${i + 1} <of> the header`).join('\n');
  const m = { file: 'engine/a.mjs', header: { from: 1, to: 14, text }, source: 'engine/a.mjs:1-14', owns: ['a', 'b', '+3 more'], called_by: [{ area: 'engine/dash', files: 3 }, { area: 'tests', files: 1 }], owns_why: null, called_why: null };
  const h = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_meaning: m }));
  assert.match(h, /<div class="cfhead">[^]*?<\/div><span class="spacer"><\/span><button[^]*?<\/button><\/div><h4>What it is for<\/h4><p class="small" id="code-file-meaning"[^>]*>line 1 &lt;of&gt; the header<br>[^]*line 12 &lt;of&gt; the header<\/p><details><summary class="small">show all \(14 lines\)<\/summary><p class="small"[^>]*>line 13 &lt;of&gt; the header<br>line 14 &lt;of&gt; the header<\/p><\/details>/, 'first in the drawer, the text escaped, 12 lines then show all');
  assert.doesNotMatch(h.match(/id="code-file-meaning"[^>]*>[^]*?<\/p>/)[0], /line 13/);
  assert.match(h, /<p class="small mute mono" id="code-file-meaning-src"[^>]*>engine\/a\.mjs:1-14<\/p><p class="small" id="code-file-owns"[^>]*>Owns: <span class="mono">a<\/span>, <span class="mono">b<\/span>, <span class="mono">\+3 more<\/span><\/p><p class="small" id="code-file-called"[^>]*>Called by: <span class="mono">engine\/dash<\/span> \(3 files\), <span class="mono">tests<\/span> \(1 file\)<\/p>/);
  assert.match(h, /id="code-file-called"[^]*<h4>Time<\/h4>/, 'before the rest of the drawer');
  const short = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_meaning: { ...m, header: { from: 2, to: 3, text: 'one\ntwo' }, source: 'engine/a.mjs:2-3' } }));
  assert.doesNotMatch(short, /show all/); assert.match(short, /id="code-file-meaning"[^>]*>one<br>two<\/p><p class="small mute mono" id="code-file-meaning-src"[^>]*>engine\/a\.mjs:2-3<\/p>/);
  const none = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_meaning: { ...m, header: null, source: null, owns: null, called_by: null, owns_why: 'no code graph (norn-code is not built)', called_why: 'no code graph (norn-code is not built)' } }));
  assert.match(none, /<h4>What it is for<\/h4><p class="small mute" id="code-file-meaning">this file has no header comment<\/p><p class="small" id="code-file-owns"[^>]*>Owns: no code graph \(norn-code is not built\)<\/p><p class="small" id="code-file-called"[^>]*>Called by: no code graph \(norn-code is not built\)<\/p>/);
  assert.doesNotMatch(none, /code-file-meaning-src/);
  const table = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_meaning: { ...m, called_by: null, called_why: 'not grouped (the area table: no code-areas.json at c0ffee)' } }));
  assert.match(table, /Owns: <span class="mono">a<\/span>[^]*id="code-file-called"[^>]*>Called by: not grouped \(the area table: no code-areas\.json at c0ffee\)<\/p>/, 'a graph without an area table: each line says its own reason');
  const empty = code(base({ sub: 'files', list: LIST, file_id: 'engine/a.mjs', file, file_meaning: { ...m, owns: [], called_by: [] } }));
  assert.match(empty, /Owns: no exported name<\/p>[^]*Called by: no file imports it<\/p>/);
});

test('code-heat S3 codeAt: part=heat carries the top functions (null with no store), part=file the file\'s time', async () => {
  const d = mkTmp('meta-code-time-'), repo = path.join(d, 'repo'), state = path.join(d, 'state'), X = '// x\nexport function a() {\n  return 1;\n}\n';
  fs.mkdirSync(path.join(repo, 'lib'), { recursive: true }); fs.writeFileSync(path.join(repo, 'lib/x.mjs'), X);
  const p = { name: 'kestrel', state, root: repo }, at = q => codeAt(p, new URL(`http://x/api/code?project=kestrel${q}`));
  const h0 = await at('&part=heat');
  assert.deepEqual([h0.time, h0.rank, h0.sessions], [null, null, []], 'no store, no rank.json, no session: null and none, never a zero');
  fs.mkdirSync(path.join(state, 'code'), { recursive: true }); fs.writeFileSync(path.join(state, 'code', 'rank.json'), JSON.stringify(RANKED));
  assert.deepEqual((await at('&part=heat')).rank.rows.map(r => r.file), ['engine/lib/policy.mjs', 'engine/lib/old.mjs', 'engine/lib/knot.mjs'], 'the stored rank, its rows with a reading');
  assert.equal((await at('&part=file&file=lib%2Fx.mjs')).time.measured, false);
  const now = Date.now(), sha = crypto.createHash('sha1').update(X, 'utf8').digest('hex');
  handOverTime(state, { v: 1, src: 'node', kind: 'dash', cmd: 'dash', at: now - 60 * 60000, w: 1, interval_us: 10000, counted: true, wall_us: 1000000, idle_us: 600000, gc_us: 0, program_us: 0, other_us: 0, own_us: 300000, rest_us: 0,
    files: { 'lib/x.mjs': { len: X.length, sha, f: [['a', 2, 200000, 250000]], l: [[3, 200000]] } } });
  foldTime({ state, repo, now });
  const o = (await at('&part=heat')).time;
  assert.deepEqual(Object.keys(o).sort(), ['as_of', 'fns', 'kinds', 'window']);
  assert.deepEqual([o.fns.length, o.fns[0].file, o.fns[0].name, o.fns[0].line, o.fns[0].self_us, o.fns[0].share, o.kinds.dash.busy_us], [1, 'lib/x.mjs', 'a', 2, 200000, 0.5, 400000]);
  const ft = (await at('&part=file&file=lib%2Fx.mjs')).time;
  assert.deepEqual([ft.measured, ft.stale, ft.self_us, ft.fns[0][0], ft.lines[0]], [true, false, 200000, 'a', [3, 200000]]);
  assert.equal((await at('&part=file')).time, null, 'no file named: no time');
});

// the tick starts what was never built though main stands still (codeindex.test.mjs tickCode): the banner said "when the sha moves" above a
// body that said "the next tick starts it"
const UNBUILT = sub => code(base({ sub, index: null, total: null, list: null, days: null, rank: null, map: null, areas: null, summary_switch: 'on' })).replace(/<[^>]+>/g, '');
const signalsSay = state => { const err = []; assert.equal(codeCmd(['signals', 'a.mjs', '--state', state], { out: () => {}, err: s => err.push(s), where: f => ({ project: null, state: f.state }) }), 2); return err; };
test('nothing built yet: every view, the map\'s frame and `norn code signals` say the next tick starts it, and none that main has to move first', () => {
  for (const sub of ['files', 'growth', 'heat', 'map']) {
    assert.match(UNBUILT(sub), /No code index yet\. norn code history builds it from git; the next tick starts it\./, sub);
    assert.doesNotMatch(UNBUILT(sub), /moves|is newer/, sub);
  }
  assert.match(UNBUILT('heat'), /the ranked readings \(`norn code rank --write`; once the index is there, the next tick starts it\)/, 'it ranks the index: one tick later');
  assert.match(UNBUILT('map'), /the import-graph map \(`norn code history` or `norn code map` draws it from the code graph; the next tick starts it\)[^]*the areas' inputs \(`norn code summary` reads them; the next tick starts it\)/);
  const state = path.join(mkTmp('meta-code-none-'), 'state');
  assert.equal(graphMapPage(state).body, 'No graph map yet: `norn code history` draws it (the next tick starts it).');
  assert.deepEqual(signalsSay(state), ['error: code signals: none stored yet (`norn code history` writes them; the next tick starts it)']);
});

// a tick ends before every step under Pause everything, the code index included: the page promised the next one all the same
test('nothing built yet under Pause everything: the first tick after the pause starts it, on every view and in `norn code signals`', t => {
  setPauses([{ project: 'kestrel', pause: 'all' }]); t.after(() => setPauses([]));
  for (const sub of ['files', 'growth', 'heat', 'map']) {
    assert.match(UNBUILT(sub), /No code index yet\. norn code history builds it from git; the first tick after the pause starts it\./, sub);
    assert.doesNotMatch(UNBUILT(sub), /next tick/, sub);
  }
  assert.match(UNBUILT('files'), /the file index \(`norn code history` writes it; the first tick after the pause starts it\)/);
  assert.match(UNBUILT('heat'), /the ranked readings \(`norn code rank --write`; once the index is there, the first tick after the pause starts it\)/);
  assert.match(UNBUILT('map'), /draws it from the code graph; the first tick after the pause starts it\)[^]*reads them; the first tick after the pause starts it\)/);
  const state = path.join(mkTmp('meta-code-paused-'), 'state'); fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode: 'all', by: 'owner', why: 'a long build', at: '2026-12-23T10:00:00Z' }));
  assert.deepEqual(signalsSay(state), ['error: code signals: none stored yet (`norn code history` writes them; the first tick after the pause starts it)']);
});

test('K3 Map: the import-graph map in an iframe sandboxed to scripts only on /code-map/; none drawn: the not-built text and no iframe; n/a: the reason', () => {
  const h = code(base({ sub: 'map', map: null }));
  assert.match(h, /id="code-map"[^]*not built yet[^]*norn code history[^]*norn code map/);
  assert.doesNotMatch(h, /<iframe/);
  const map = { at: '2026-11-24T10:00:00Z', sha: 'abc123def456', commit: 'abc123def456'.padEnd(40, '0'), files: 783, areas: 21, bands: 60, edges: 2400, na: null };
  const m = code(base({ sub: 'map', map }));
  assert.match(m, /<iframe id="code-map-frame" class="cmap" sandbox="allow-scripts" src="\/code-map\/\?project=kestrel&amp;theme=system" title="Code map \(import graph\)" loading="lazy" referrerpolicy="no-referrer"><\/iframe>/);
  assert.match(m, /id="code-map"[^]*abc123def456[^]*783 files[^]*21 areas[^]*no model/);
  assert.doesNotMatch(m, /allow-same-origin|&amp;map=/);
  for (const t of ['light', 'dark']) {   // the frame follows the dashboard's theme: index.html sets the class light / dark on <html> (none: the system's)
    globalThis.document = { documentElement: { classList: { contains: c => c === t } } };
    try { assert.match(code(base({ sub: 'map', map })), new RegExp(`src="/code-map/\\?project=kestrel&amp;theme=${t}"`)); } finally { delete globalThis.document; }
  }
  assert.equal(m.match(/<iframe/g).length, 1, 'one map');
  const n = code(base({ sub: 'map', map: { ...map, sha: null, na: 'norn-code not built' } }));
  assert.match(n, /id="code-map"[^]*n\/a: norn-code not built/); assert.doesNotMatch(n, /<iframe/);
});

// code-heat S11: the cards of the area summaries (codesummary.mjs readAreas' rows)
const SA = 'abc123def456'.padEnd(40, '0'), SUMS = [
  { id: 'engine/bin', files: 5, lines: 800, state: 'missing', at: null, commit: null, model: null, text: null, sentences: [], pinned: null, changed: null },
  { id: 'engine/lib', files: 120, lines: 40000, state: 'fresh', at: '2026-12-01T10:00:00.000Z', commit: SA, model: 'claude-sonnet-5-5', text: 'What it is for: ...', changed: 0, pinned: null,
    sentences: [{ part: 'for', text: 'The area runs the queue.', sources: [['engine/lib/q.mjs', 1, 2]] }, { part: 'owns', text: 'It owns the ledger.', sources: [['engine/lib/r.mjs', 1, 2], ['engine/lib/q.mjs', 1, 1]] }] },
  { id: 'engine/dash', files: 40, lines: 9000, state: 'stale', at: '2026-11-20T10:00:00.000Z', commit: SA, model: 'claude-sonnet-5-5', text: '...', changed: 3, pinned: null,
    sentences: [{ part: 'for', text: 'The old page text.', sources: [['engine/dash/p.mjs', 1, 1]] }] },
  { id: 'app', files: 3, lines: 300, state: 'pinned', at: null, commit: null, model: null, text: null, sentences: [], changed: null, pinned: { text: 'Mine, as I see it.', by: 'owner', at: '2026-11-30T09:00:00.000Z', hash: 'h' } },
  { id: 'bin', files: 2, lines: 200, state: 'pinned-stale', at: null, commit: null, model: null, text: null, sentences: [], changed: null, pinned: { text: 'Old words.', by: 'owner', at: '2026-11-29T09:00:00.000Z', hash: 'h' } }];
test('code-heat S11 Map: a card per area under the frame, largest first: fresh with its source links, stale marked with the old text, missing with the command, pinned', () => {
  const map = { at: '2026-11-24T10:00:00Z', sha: 'abc123def456', commit: SA, files: 783, areas: 21, bands: 60, edges: 2400, na: null };
  const h = code(base({ sub: 'map', map, areas: SUMS, summary_switch: 'on' }));
  assert.equal(CODE_SUBS.length, 4, 'still four views');
  assert.ok(h.indexOf('code-map-frame') < h.indexOf('id="code-summaries"'), 'under the map\'s frame');
  const cards = Object.fromEntries(h.split('data-area="').slice(1).map(c => [c.slice(0, c.indexOf('"')), c]));
  assert.deepEqual(Object.keys(cards), ['engine/lib', 'engine/dash', 'engine/bin', 'app', 'bin'], 'largest first');
  const lib = cards['engine/lib'];
  assert.match(lib, /engine\/lib[^]*120 files[^]*40,000 lines/);
  assert.match(lib, /The area runs the queue\.[^]*<button[^>]*data-act="code-file" data-id="engine\/lib\/q\.mjs"[^>]*>engine\/lib\/q\.mjs:1-2<\/button>/);
  assert.match(lib, /data-id="engine\/lib\/r\.mjs"[^>]*>engine\/lib\/r\.mjs:1-2</);
  assert.match(lib, /written 2026-12-01 at <span class="mono">abc123def456<\/span> by claude-sonnet-5-5/);
  assert.match(lib, /wrong\? fix the header it cites, or <span class="mono">norn code summary pin engine\/lib --file &lt;f&gt;<\/span>/);
  assert.match(cards['engine/dash'], /The old page text\./, 'the old text stays readable');
  assert.match(cards['engine/dash'], /written before the last changes: 3 files' headers or exports changed since 2026-11-20/);
  assert.match(cards['engine/bin'], /not written yet[^]*norn code summary write engine\/bin/); assert.doesNotMatch(cards['engine/bin'], /summaries are off/);
  assert.match(cards.app, /Mine, as I see it\.[^]*written by a person on 2026-11-30/); assert.doesNotMatch(cards.app, /check it/);
  assert.match(cards.bin, /Old words\.[^]*written by a person on 2026-11-29[^]*the area changed since: check it/);
  const off = code(base({ sub: 'map', map, areas: SUMS, summary_switch: 'off' }));
  assert.match(off, /data-area="engine\/bin"[^]*not written yet[^]*summaries are off \(policy\.code\.summary\)/);
  assert.match(code(base({ sub: 'map', map, areas: null, summary_switch: 'off' })), /id="code-summaries"[^]*not read yet[^]*norn code summary/, 'no inputs read: says what reads them');
});

// RM-a-93 S3: the map counts both computers' use once a copy is joined (map.json use.where, codemapdata.mjs drawMap); a card whose text
// another home wrote (readAreas' home) says so
test('RM-a-93 S3 Map: the Map card\'s line says both computers when a copy was joined, this computer when none; a copied summary says written at home <h>', () => {
  const map = { at: '2026-11-24T10:00:00Z', sha: 'abc123def456', commit: SA, files: 783, areas: 21, bands: 60, edges: 2400, na: null, use: { as_of: '2026-11-24T09:50:00.000Z', runs: 10, since: '2026-11-20', where: '2 computers (here and home b to 2026-11-23)' } };
  assert.match(code(base({ sub: 'map', map })), /id="code-map"[^]*coloured by its real use on 2 computers \(here and home b to 2026-11-23\)/);
  assert.match(code(base({ sub: 'map', map: { ...map, use: { ...map.use, where: 'this computer' } } })), /id="code-map"[^]*coloured by its real use on this computer/);
  const rows = [{ ...SUMS[1], home: 'b' }, { ...SUMS[3], id: 'app', home: 'b' }, { ...SUMS[2], home: null }];
  const h = code(base({ sub: 'map', map, areas: rows, summary_switch: 'off' })), cards = Object.fromEntries(h.split('data-area="').slice(1).map(c => [c.slice(0, c.indexOf('"')), c]));
  assert.match(cards['engine/lib'], /written 2026-12-01 at <span class="mono">abc123def456<\/span> by claude-sonnet-5-5 at home b/);
  assert.match(cards.app, /written by a person on 2026-11-30 at home b/);
  assert.doesNotMatch(cards['engine/dash'], /at home/, 'this home\'s own text names no home');
});

test('every time on the page is the reader\'s: at 20:00 in UTC-6 an index of 01:01Z is from 19:01 today, never from tomorrow', () => {
  const at = '2026-12-24T01:01:13Z', page = o => code(base({ index: { at, sha: 'abc123def456' }, ...o }), { now: Date.parse('2026-12-24T02:00:00Z') });
  process.env.TZ = 'America/Chicago';
  try {
    assert.match(page({ sub: 'files', list: LIST }), /index at abc123def456, 19:01 · importance/);
    const heat = page({ sub: 'heat', size: [], growth: [], churn: [], time: { ...TIME, window: { days: 7, from: '2026-12-18', to: '2026-12-24' }, as_of: at }, rank: { ...RANKED, as_of: '2026-12-23T05:46:00Z' }, sessions: [{ ...SESS[0], at: '2026-12-23T05:30:00Z' }] });
    assert.match(heat, /the last 7 days, as of 19:01 · share/);
    assert.match(heat, /files measured at abc123def456, as of 12-22 23:46 · use/);
    assert.match(heat, /<td data-label="date">12-22 23:30<\/td>/);
    const map = page({ sub: 'map', map: { at, sha: 'abc123def456', commit: SA, files: 783, areas: 21, bands: 60, edges: 2400, na: null }, areas: [{ ...SUMS[1], at }], summary_switch: 'on' });
    assert.match(map, /import-graph map at <span class="mono">abc123def456<\/span>, 19:01 · 783 files/);
    assert.match(map, /written 2026-12-23 at <span class="mono">/);
    assert.doesNotMatch(heat + map, /2026-12-24/);
  } finally { process.env.TZ = 'UTC'; }
});

test('code-heat S11 codeAt: part=map carries the areas of the stored inputs (readAreas) and the switch', async () => {
  const d = mkTmp('meta-code-sum-'), state = path.join(d, 'state'), dir = path.join(state, 'code'); fs.mkdirSync(dir, { recursive: true });
  const at = pol => codeAt({ name: 'kestrel', state, root: d, policy: pol }, new URL('http://x/api/code?project=kestrel&part=map'));
  assert.deepEqual(await at(undefined), { map: null, areas: null, summary_switch: 'off' });
  fs.writeFileSync(path.join(dir, 'summary-inputs.json'), JSON.stringify({ v: 1, commit: SA, at: '2026-12-01T10:00:00.000Z', areas: { 'engine/lib': { hash: 'h1', files: 2, lines: 50, heads: { 'engine/lib/q.mjs': 'a' } }, 'engine/bin': { hash: 'h2', files: 1, lines: 900, heads: {} } } }));
  fs.writeFileSync(path.join(dir, 'summaries.json'), JSON.stringify({ v: 1, areas: { 'engine/lib': { hash: 'h1', at: '2026-12-01T10:00:00.000Z', commit: SA, model: 'm', effort: 'medium', cut: 600, text: 't', sentences: [{ part: 'for', text: 'x.', sources: [['engine/lib/q.mjs', 1, 1]] }], dropped: 0, tokens: { in: 1, out: 1 }, pinned: null, heads: { 'engine/lib/q.mjs': 'a' } } } }));
  const r = await at({ code: { summary: 'on' } });
  assert.equal(r.summary_switch, 'on');
  assert.deepEqual(r.areas.map(a => [a.id, a.files, a.lines, a.state]), [['engine/bin', 1, 900, 'missing'], ['engine/lib', 2, 50, 'fresh']]);
  assert.deepEqual(r.areas[1].sentences[0].sources, [['engine/lib/q.mjs', 1, 1]]);
});

test('codeLoad: the summary, the open view\'s part (Files: cap, sort, folder) and, with a file open, its part and its source', async () => {
  const asked = [], get = async u => { asked.push(u); return u.includes('part=file&') ? { file: { file: 'engine/a.mjs' }, time: { measured: false, why: 'none' }, meaning: { header: null } } : u.startsWith('/api/source') ? { text: 'x' } : {}; };
  const d = await codeLoad('kestrel', get, { sub: 'files', sort: 'lines', folder: 'engine/dash', file: 'engine/a.mjs' });
  assert.deepEqual(asked, ['/api/code?project=kestrel', '/api/code?project=kestrel&part=files&limit=40&sort=lines&folder=engine%2Fdash',
    '/api/code?project=kestrel&part=file&file=engine%2Fa.mjs', '/api/source?project=kestrel&file=engine%2Fa.mjs']);
  assert.deepEqual([d.sub, d.file_id, d.file.file, d.source.text, d.file_time.why], ['files', 'engine/a.mjs', 'engine/a.mjs', 'x', 'none'], 'the file part\'s time as file_time');
  assert.deepEqual(d.file_meaning, { header: null }, 'what it is for as file_meaning');
  asked.length = 0; const e = await codeLoad('kestrel', async u => { asked.push(u); if (u.startsWith('/api/source')) throw new Error('Not a text file'); return {}; }, { sub: 'bogus', file: 'x.bin' });
  assert.equal(e.sub, 'files'); assert.equal(e.source.error, 'Not a text file');
  asked.length = 0; await codeLoad('kestrel', async u => { asked.push(u); return {}; }, { sub: 'map' });
  assert.deepEqual(asked, ['/api/code?project=kestrel', '/api/code?project=kestrel&part=map'], 'Map: the map line, its own part');
});

test('RM-a-70 Files: the rank check line above the table (fix first and importance, as the signals word it); none stored says not built', () => {
  const checks = [{ rank: 'fix_first', status: 'measured', line: '12 of the top 20 fix-first files got a fix in the last 90 days; baseline 9 % of files' },
    { rank: 'importance', status: 'measured', line: '2 of the top 20 importance files got a fix in the last 90 days; baseline 9 % of files: at or under the baseline, the ranking predicted nothing' }];
  const h = code(base({ sub: 'files', list: { ...LIST, checks } }));
  assert.match(h, /<p class="small" id="code-check">rank check: 12 of the top 20 fix-first files got a fix in the last 90 days; baseline 9 % of files · 2 of the top 20 importance files[^<]*at or under the baseline, the ranking predicted nothing<\/p>[^]*id="code-rows"/);
  const na = code(base({ sub: 'files', list: { ...LIST, checks: [{ rank: 'fix_first', status: 'n/a', line: 'fix-first check: n/a (the history starts 2026-06-01: under 180 days)' }] } }));
  assert.match(na, /id="code-check">rank check: fix-first check: n\/a \(the history starts 2026-06-01: under 180 days\)</);
});

// ---- RM-a-92 S6 (PLAN-code-use 5.4): the map's frame asks for the viewer; the page acts only on its own frame's message of exactly this shape ----
const MSG = (o = {}) => ({ norn: 'code-map', act: 'open', view: 'code', file: 'app/lib/core.mjs', ...o });

test('mapMessage: the map frame\'s own message passes; another window, a wrong shape, an unknown view, a bad file: null', () => {
  const frame = { name: 'map frame' }, other = { name: 'another' };
  for (const view of ['code', 'history', 'blame']) assert.deepEqual(mapMessage({ source: frame, data: MSG({ view }) }, frame), { file: 'app/lib/core.mjs', view });
  assert.equal(mapMessage({ source: other, data: MSG() }, frame), null, 'another window');
  assert.equal(mapMessage({ source: frame, data: MSG() }, null), null, 'no map frame on the page');
  assert.equal(mapMessage({ source: frame, data: MSG({ norn: 'tests' }) }, frame), null, 'a wrong norn');
  assert.equal(mapMessage({ source: frame, data: MSG({ act: 'close' }) }, frame), null, 'a wrong act');
  assert.equal(mapMessage({ source: frame, data: MSG({ view: 'diff' }) }, frame), null, 'an unknown view');
  assert.equal(mapMessage({ source: frame, data: MSG({ extra: 1 }) }, frame), null, 'a key more');
  const { file, ...noFile } = MSG(); assert.equal(mapMessage({ source: frame, data: noFile }, frame), null, 'a key less');
  for (const bad of [42, null, ['a'], { p: 'a' }, '', 'x'.repeat(1025), 'a\0b']) assert.equal(mapMessage({ source: frame, data: MSG({ file: bad }) }, frame), null, `file ${JSON.stringify(bad)?.slice(0, 20)}`);
  assert.deepEqual(mapMessage({ source: frame, data: MSG({ file: 'x'.repeat(1024) }) }, frame), { file: 'x'.repeat(1024), view: 'code' }, '1,024 characters pass');
  for (const data of [null, 'open', ['code-map']]) assert.equal(mapMessage({ source: frame, data }, frame), null);
});

// with a browser: the dashboard's Code > Map with a drawn map; the frame (sandboxed, opaque origin: maybe another process) is driven by
// the DevTools protocol in its own context
const C6 = 'c0ffee'.padEnd(40, '0'), F6 = ['app/cli/main.mjs', 'app/lib/core.mjs'];
const g6 = () => ({ ok: true, stamp: { commit: C6, tree: 'f'.repeat(40), indexed_at: '2026-12-01T10:00:00Z', age_s: 5, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
  files: new Map(F6.map(f => [f, { lang: 'javascript', excluded: null }])), edges: [{ from: F6[0], to: F6[1], line: 1, col: 1, kind: 'import', how: 'exact', spec: F6[1], trust: 'unmeasured' }], unresolved: [], indexed: null });
async function inFrame(pg, expr) {
  const { frameTree } = await pg.send('Page.getFrameTree'), fr = (frameTree?.childFrames || []).map(c => c.frame).find(x => x.url.includes('/code-map/'));
  if (fr) { const w = await pg.send('Page.createIsolatedWorld', { frameId: fr.id, worldName: 'test' }); if (w.executionContextId) return (await pg.send('Runtime.evaluate', { expression: expr, contextId: w.executionContextId, returnByValue: true, awaitPromise: true }))?.result?.value; }
  const t = (await pg.send('Target.getTargets')).targetInfos.find(x => x.type === 'iframe' && x.url.includes('/code-map/'));
  if (!t) return undefined;
  const { sessionId } = await pg.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  return (await pg.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId))?.result?.value;
}
const frameUntil = async (pg, expr, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = await inFrame(pg, expr).catch(() => undefined); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`the frame: ${expr} still falsy`); await new Promise(r => setTimeout(r, 150)); } };

test('the browser: Open code, History and Blame in the map\'s panel each open the viewer on the file; a message from another window opens nothing', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    const d = mapData({ graph: g6(), index: { files: F6.map(file => ({ file, lines: 40, tokens: 300, test_tokens: 0, lang: 'javascript' })) }, use: null, tests: new Set(), browser: new Set(), now: Date.now(), table: [] });
    drawGraphMap({ state: f.pa.state, graph: g6(), table: [], data: d });
    const repo = path.join(f.root, 'repo-kestrel'); fs.mkdirSync(path.join(repo, 'app/lib'), { recursive: true }); fs.writeFileSync(path.join(repo, 'app/lib/core.mjs'), 'export const x = 1;\n');
    for (const a of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'core']]) execFileSync('git', ['-C', repo, '-c', 'user.email=a@b.c', '-c', 'user.name=Ann', ...a], { windowsHide: true });   // S8: History and Blame have a commit
    await pg.go(`${f.url}/?project=kestrel&tab=code&sub=map`);
    await pg.until(`document.body.dataset.ready === 'code' && !!document.getElementById('code-map-frame')`, 60000);
    await pg.ev(`document.getElementById('code-map-frame').scrollIntoView()`);
    await frameUntil(pg, `document.body.dataset.ready === '1'`);
    // a message from the page's own window (not the map's frame) opens nothing
    await pg.ev(`(postMessage({ norn: 'code-map', act: 'open', view: 'code', file: 'app/lib/core.mjs' }, '*'), new Promise(r => setTimeout(r, 600)))`);
    assert.equal(await pg.ev(`document.getElementById('srcview').hidden`), true, 'a foreign message opens nothing');
    await inFrame(pg, `location.hash = 'area=app%2Flib&file=app%2Flib%2Fcore.mjs'`);
    await frameUntil(pg, `!document.getElementById('panel').hidden`);
    for (const view of ['code', 'history', 'blame']) {
      await pg.ev(`document.getElementById('srcview').hidden = true`);
      await inFrame(pg, `document.querySelector('#panel button[data-view="${view}"]').click()`);
      await pg.until(`!document.getElementById('srcview').hidden && document.getElementById('srcview-head').textContent.includes('app/lib/core.mjs')`, 20000);
      assert.equal(await pg.ev(`document.querySelector('#srcview-head [data-act=src-view][aria-pressed=true]')?.dataset.view`), view, `${view}: the viewer opens in its view`);
      await pg.until(`!!document.querySelector('#srcview-body #srcview-${view}')`, 20000);
    }
  } finally { await pg.close(); await f.done(); }
});

test('the browser (S7): the Code view shows a bar per counted line, a tap on a bar shows its number; nothing scrolls sideways at 390 px', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    const B = 'export function hot(x) {\n  return x + 1;\n}\nexport function cold() {\n  return 3;\n}\n';
    foldedUse({ state: f.pa.state, repo: f.pa.root, files: { 'lib/b.mjs': B }, hits: { 'lib/b.mjs': { f: [['hot', B.indexOf('function hot'), 40]], b: [[B.indexOf('{\n  return x'), B.indexOf('}\nexport function cold') + 1, 40], [B.indexOf('{\n  return 3'), B.length - 1, 0]] } } });
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    // CI388: a headless page never has the window's focus (document.hasFocus() false), so :focus matches nothing after a focus() call;
    // a tap gives the page the focus - emulated here, else the tap's number cannot show
    await pg.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await pg.go(`${f.url}/?project=kestrel&tab=code`);
    await pg.until(`document.body.dataset.ready === 'code'`, 60000);
    await pg.ev(`(() => { const b = document.createElement('button'); b.dataset.act = 'test-src'; b.dataset.file = 'lib/b.mjs'; document.body.append(b); b.click(); b.remove(); })()`);
    await pg.until(`!!document.querySelector('#srcview-body .cub')`, 20000);
    assert.match(await pg.ev(`document.getElementById('srcview-head').textContent`), /use in the last 7 days · 1 run ·/);
    assert.ok(await pg.ev(`document.querySelectorAll('#srcview-body .cu0').length`) > 0, 'the never-ran mark');
    const tip = `getComputedStyle(document.querySelector('#srcview-body .cub').parentElement.querySelector('.cun')).display`;
    assert.equal(await pg.ev(tip), 'none', 'the number is hidden until a tap');
    await pg.ev(`document.querySelector('#srcview-body .cub').parentElement.focus()`);
    assert.notEqual(await pg.ev(tip), 'none', 'a tap (the focus) shows the number');
    assert.equal(await pg.ev(`document.querySelector('#srcview-body .cub').parentElement.querySelector('.cun').textContent`), '40');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll at 390 px');
    assert.ok(await pg.ev(`(e => e.scrollWidth <= e.clientWidth)(document.getElementById('srcview-body'))`), 'the viewer does not scroll sideways');
    // code-heat S3: Heat's "Where the time goes" at 390 px - a long name and file:line wrap, nothing scrolls sideways
    const now = Date.now(), sha = crypto.createHash('sha1').update(B, 'utf8').digest('hex'), long = `hot${'Long'.repeat(20)}`;
    handOverTime(f.pa.state, { v: 1, src: 'node', kind: 'dash', cmd: 'dash', at: now - 60 * 60000, w: 1, interval_us: 10000, counted: true, wall_us: 1000000, idle_us: 600000, gc_us: 0, program_us: 0, other_us: 0, own_us: 300000, rest_us: 0,
      files: { 'lib/b.mjs': { len: B.length, sha, f: [[long, 1, 200000, 250000]], l: [[2, 200000]] } } });
    foldTime({ state: f.pa.state, repo: f.pa.root, now });
    fs.mkdirSync(path.join(f.pa.state, 'code'), { recursive: true });   // S7: the ranked list at 390 px too
    fs.writeFileSync(path.join(f.pa.state, 'code', 'rank.json'), JSON.stringify(RANKED));
    await pg.go(`${f.url}/?project=kestrel&tab=code&sub=heat`);
    await pg.until(`!!document.getElementById('code-heat-time-rows') && !!document.getElementById('code-heat-rank-rows')`, 60000);
    assert.match(await pg.ev(`document.getElementById('code-heat-time-rows').textContent`), new RegExp(`${long}lib/b\\.mjs:1`));
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the time table does not scroll sideways at 390 px');
    // code-heat S11: the Map's area cards at 390 px - a long area name and long source paths wrap
    const deep = `lib/${'deep'.repeat(12)}`, src = `${deep}/${'module'.repeat(10)}.mjs`, SA11 = 'abc123def456'.padEnd(40, '0');
    fs.writeFileSync(path.join(f.pa.state, 'code', 'summary-inputs.json'), JSON.stringify({ v: 1, commit: SA11, at: new Date(now).toISOString(), areas: { [deep]: { hash: 'h', files: 1, lines: 10, heads: {} }, app: { hash: 'h2', files: 1, lines: 5, heads: {} } } }));
    fs.writeFileSync(path.join(f.pa.state, 'code', 'summaries.json'), JSON.stringify({ v: 1, areas: { [deep]: { hash: 'old', at: new Date(now).toISOString(), commit: SA11, model: 'claude-sonnet-5-5', effort: 'medium', cut: 600, text: 't', dropped: 0, tokens: { in: 1, out: 1 }, pinned: null, heads: {},
      sentences: [{ part: 'for', text: `The area ${'holds a great many things '.repeat(6)}.`, sources: [[src, 1, 12], [src, 14, 20]] }] } } }));
    await pg.go(`${f.url}/?project=kestrel&tab=code&sub=map`);
    await pg.until(`!!document.getElementById('code-summaries')`, 60000);
    assert.equal(await pg.ev(`document.querySelectorAll('#code-summaries [data-area]').length`), 2, 'a card per area');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the area cards do not scroll sideways at 390 px');
  } finally { await pg.close(); await f.done(); }
});
