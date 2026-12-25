// META-UX-BUILD S4: Context = Instructions without the reader and the checks (REPORT s.2, owner DIR-65 "3) A": label + URL renamed,
// the URL says tab=context). Summary of at most 4 numbers + Per role / Per file / Growth / Check-ins per day,
// each its own part, state in the URL; the two standing-context tables are ONE table in Per role; the checks stay reachable from
// one link (not in the default view) until the Slop slice moves them.
// Sandbox only: pure renders, the shared dash fixture (temp dirs, no real ~/.claude) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONTEXT_SUBS, INS_CAPS, contextNumbers, standingRows, INS_PARTS, measuredRows, fileAdvice, insSummary, insPart, pctOf, switchDrops } from '../engine/dash/insparts.mjs';
import { ctxView, filesOf, tk, setupDialog } from '../engine/dash/pages/context.mjs';
import { main } from '../engine/bin/norn.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { TABS, ONE_PROJECT, renderTab, loadTab, loadParts, partsKey } from '../engine/dash/ui.mjs';
import { MORE } from '../engine/dash/shell.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import fs from 'node:fs';
import { insViewFile } from '../engine/lib/ctxitems.mjs';
import { acts } from '../engine/dash/pages/context-acts.mjs';
import { keepUsed, setupOf } from '../engine/lib/ctxsetup.mjs';

const role = (key, runs, t1, extra = {}) => ({ key, role: key.split(' ')[0], family: key.includes('(') ? 'codex' : 'claude', runs, measured: runs, median_turn1: t1, median_create1: 900, median_turns: 30, cache_read: 2.5e6, ...extra });
const split = (total, run) => ({ run, total, parts: [{ key: 'base', label: 'harness base', tokens: total - 1000 }, { key: 'prompt', label: 'the brief', tokens: 1000 }] });
/** an Instructions summary as /api/instructions answers it (no lists) */
function summary() {
  return { project: 'kestrel', at: '2026-11-14T10:00:00Z', method: 'est', sessions: 148, total: 386500, counts: { files: 3, hints: 2, suggest: 1, findings: 4, rules: 5, advisories: 1 },
    standing: [{ key: 'checkin:major', label: 'check-in (major)', sessions: 12, tokens: 30000 }, { key: 'worker:claude:implementer', label: 'worker implementer (claude)', sessions: 7, tokens: 20000 },
      { key: 'worker:codex:implementer', label: 'worker implementer (codex)', sessions: 2, tokens: 22000 }, { key: 'chat', label: 'chat', sessions: 1, tokens: 15000 }],
    measured: { method: 'median of the first request', window_days: 7, roles: [role('worker', 319, 21100), role('merge', 6, 21600), role('checkin', 347, 32800), role('worker (codex)', 10, 25600)],
      parts: { checkin: split(32800, 'r-1'), worker: split(21100, 'r-2'), merge: split(21600, 'r-3') },
      trend: { days: 30, rows: [{ day: '2026-11-09', key: 'checkin', median_turn1: 50000 }, { day: '2026-11-12', key: 'checkin', median_turn1: 40000 }, { day: '2026-11-14', key: 'checkin', median_turn1: 30000 },
        { day: '2026-11-14', key: 'worker', median_turn1: 21100 }] } },
    checkins: [{ day: '2026-11-14', n: 9, mechanical: 5, minor: 3, full: 1 }],
    managed: { files: 3, open: 4, fixed: 0, by_severity: { medium: 4 }, memory: { checkin: 'off', worker: 'off' } },
    memory_map: null, audits: { runs: [], triggers: [], cards: [], rule: { why: 'w', mode: 'manual' }, command: 'norn audit' } };
}
/** a file row as the scan answers it: tokens_day = size x loads where the runs' requests give no figure of their own, null where nothing counts its loads */
const row = (id, name, load, tokens, extra = {}) => { const r = { id, name, load, path: `C:/r/${name}`, exists: true, tokens, standing_tokens: tokens, loads_day: 3, loads_today: 2, cost_today: tokens * 2, harness: ['claude'], findings: 0, hints: 0, ...extra };
  return { tokens_day: r.loads_day === null ? null : Math.round(r.standing_tokens * r.loads_day), ...r }; };
const ROWS = Array.from({ length: 45 }, (_, i) => row(`f${i}`, `file-${i}.md`, i ? 'on-demand' : 'session', 100 + i));

test('the tab is Context (label + URL id); the API route stays /api/instructions', () => {
  assert.ok(TABS.some(t => t[0] === 'context' && t[1] === 'Context')); assert.ok(!TABS.some(t => t[0] === 'instructions'));
  assert.ok(MORE.find(g => g[0] === 'Health')[1].includes('context')); assert.ok(ONE_PROJECT.includes('context'));
  assert.deepEqual(CONTEXT_SUBS.map(x => x[0]), ['role', 'file', 'growth', 'checkins']);
  assert.deepEqual(CONTEXT_SUBS.map(x => x[1]), ['Per role', 'Per file', 'Growth', 'Check-ins per day']);
});

// no-shim S3c (RM-38): the checks page's part of repeated corrections is `repeats` in its id, its answer key and its title; `rules` is no part
test('INS_PARTS holds repeats, not rules, and the title of each part names its id', () => {
  assert.ok(INS_PARTS.includes('repeats')); assert.ok(!INS_PARTS.includes('rules'));
  const cards = [{ id: 'c1' }], v = { rules: { rules: [], advisories: [], cards } };
  assert.deepEqual(insPart(v, 'repeats'), { repeats: { cards } });
  assert.throws(() => insPart(v, 'rules'), e => e.status === 400 && e.message.includes(INS_PARTS.join(', ')));
  const s = { ...summary(), sub: 'checks', parts_loading: true, rows: ROWS };
  const wait = renderTab('context', s);
  for (const k of ['findings', 'repeats']) assert.match(wait, new RegExp(`id="ins-wait-${k}"><h3>${k[0].toUpperCase()}${k.slice(1)}</h3>`), `${k}: its loading card is titled by its id`);
  assert.match(renderTab('context', { ...s, parts_loading: false, findings: [], repeats: { cards: [] } }), /id="ins-repeats"><h3>Repeats </, 'the card is titled by its id');
});

test('/api/instructions?part=rules is a 400 naming the parts; ?part=repeats answers the cards', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: 1e9 } });
  try {
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ at: new Date().toISOString(), hash: 'h1', paras: [], ages: [], v: { project: 'kestrel', rows: [], hints: [], suggest: [], findings: [], rules: { rules: [], advisories: [], cards: [] } } }));
    const old = await f.get('/api/instructions?project=kestrel&part=rules');
    assert.equal(old.status, 400, JSON.stringify(old.data)); assert.match(old.data.error, new RegExp(`one of ${INS_PARTS.join(', ')}`));
    const r = await f.get('/api/instructions?project=kestrel&part=repeats');
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.deepEqual(r.data, { repeats: { cards: [] } });
  } finally { await f.done(); }
});

test('4 numbers at most:one check-in, one worker, today by N sessions, the check-in load since the first day of the trend', () => {
  const ns = contextNumbers(summary());
  assert.equal(ns.length, 4);
  assert.deepEqual(ns.map(x => x.n), ['~32.8k', '~21.1k', '~386.5k', '-40 %']);
  assert.equal(ns[2].label, 'tokens: instruction files loaded today by 148 sessions (~2.6k each)'); assert.match(ns[3].label, /since 2026-11-09/);
  assert.match(contextNumbers({ ...summary(), sessions: 1 })[2].label, /by 1 session \(/);
  assert.equal(ns[3].cls, 'ok', 'shrinking = ok'); assert.equal(ns[3].mark, 'shrinking');
  assert.deepEqual(ns.slice(0, 3).map(x => x.mark), ['medium', 'medium', 'low'], 'a load bubble is marked low / medium / high (today: its mean per session)');
  const bare = contextNumbers({ total: 0, sessions: 0, measured: null });
  assert.equal(bare.length, 4); assert.equal(bare[0].n, '-');
});

test('ONE standing table: each measured role with the per-profile estimates of the same role beneath it', () => {
  const rs = standingRows(summary().measured, summary().standing);
  assert.deepEqual(rs.map(r => r.key), ['worker', 'merge', 'checkin', 'worker (codex)', 'chat']);
  const w = rs.find(r => r.key === 'worker');
  assert.equal(w.measured.median_turn1, 21100); assert.deepEqual(w.profiles.map(p => p.key), ['worker:claude:implementer']);
  assert.deepEqual(rs.find(r => r.key === 'worker (codex)').profiles.map(p => p.key), ['worker:codex:implementer']);
  assert.deepEqual(rs.find(r => r.key === 'checkin').profiles.map(p => p.label), ['check-in (major)']);
  const chat = rs.find(r => r.key === 'chat');
  assert.equal(chat.measured, null, 'an estimate with no measured run keeps its own row'); assert.equal(chat.profiles[0].sessions, 1);
  assert.equal(rs.find(r => r.key === 'merge').profiles.length, 0);
});

test('the default view: 4 numbers, 4 sub-views, Per role = what one session loads + the ONE standing table; no reader, no checks; one link to them', () => {
  const html = renderTab('context', { ...summary(), sub: 'role', parts_loading: false });
  assert.match(html, /id="context-sum"/); assert.equal((html.match(/class="subnum/g) || []).length, 4);
  assert.equal((html.match(/data-act="sub" data-sub="/g) || []).length, 4, 'the 4 sub-view buttons; no footer link (the checks page is reached from Slop)');
  assert.match(html, /class="chip warn submark">medium</, 'each load bubble carries its mark');
  for (const gone of ['context-links', 'context-what', 'ins-count']) assert.doesNotMatch(html, new RegExp(`id="${gone}"`), `${gone} is gone`);
  assert.match(html, /id="context-sub-role"[^>]*aria-pressed="true"/);
  assert.match(html, /id="ins-loads"/); assert.match(html, /id="ctx-roles"/);
  assert.equal((html.match(/<table/g) || []).length, 1, 'the two standing tables are one');
  assert.doesNotMatch(html, /id="ins-standing"/); assert.equal((html.match(/<h3>Standing context/g) || []).length, 1);
  for (const gone of ['ins-table', 'ins-findings', 'ins-hints', 'ins-suggest', 'ins-repeats', 'ins-audits', 'ins-memory', 'ins-managed', 'ins-filemap', 'ins-trend', 'ins-checkins'])
    assert.doesNotMatch(html, new RegExp(`id="${gone}"`), `${gone} is not in the default view`);
  assert.equal((html.match(/<tr class="ctxrole"/g) || []).length, 5, 'one row per role; its launch-profile estimates inside it');
  // "check-ins, check-in (major), 66 runs" named 23 full and 43 minor ones: the one profile's name belongs to its estimate, not to the runs
  const ci = html.match(/<tr class="ctxrole"><td><b>check-ins<\/b>[\s\S]*?<\/tr>/)[0];
  assert.match(ci, /<b>check-ins<\/b><\/td><td class="num">347<\/td>/); assert.match(ci, /<td class="num">12<\/td><td class="num">~30\.0k<div class="small mute">check-in \(major\)<\/div><\/td><\/tr>$/);
  const many = renderTab('context', { ...summary(), standing: [...summary().standing, { key: 'worker:claude:runner', label: 'worker runner (claude)', sessions: 3, tokens: 5000 }], sub: 'role' });
  assert.match(many, /<td class="num">10<\/td><td class="num"><details class="ctxprofs"><summary>~5\.0k-20\.0k <span class="small mute">2 profiles<\/span><\/summary>[\s\S]*worker runner \(claude\) · 3 today · ~5\.0k/);
});

test('each sub-view is its own part: Per file (count card, file map, most tokens, the files capped), growth, check-ins; the checks page keeps every check', () => {
  const s = summary();
  assert.match(renderTab('context', { ...s, sub: 'file', parts_loading: true }), /id="context-sub-loading"/);
  const file = renderTab('context', { ...s, sub: 'file', limit: 40, rows: ROWS, parts_loading: false });
  assert.doesNotMatch(file, /id="ins-count"/, 'the numbers show once, at the top'); assert.match(file, /id="ins-filemap"/);
  assert.equal((file.match(/<table/g) || []).length, 1, 'Files and the file map are one view: one table under the map');
  assert.equal((file.match(/<tr id="ins-row-/g) || []).length, 40); assert.match(file, /showing 40 of 45/);
  assert.match(file, /data-ins="f0"/, 'a file name opens the Docs reader');
  const growth = renderTab('context', { ...s, sub: 'growth', parts_loading: false });
  assert.match(growth, /id="ins-trend"><h3>Context growth /, 'the title is Context growth');
  assert.match(growth, /<norn-chart id="ctx-growth"><script type="application\/json">[^]*<svg [^>]*preserveAspectRatio="xMidYMid meet"/, 'the zoomable chart');
  assert.doesNotMatch(renderTab('context', { ...s, sub: 'growing', parts_loading: false }), /id="ins-trend"/, 'no alias: sub=growing opens the first view');
  assert.match(renderTab('context', { ...s, sub: 'checkins', parts_loading: false }), /id="ins-checkins"[\s\S]*9<\/b> \(5 mechanical/);
  const checks = renderTab('context', { ...s, sub: 'checks', parts_loading: false, rows: ROWS, findings: [], hints: [], suggest: [], repeats: { cards: [] } });
  for (const id of ['ins-managed', 'ins-findings-card', 'ins-repeats', 'ins-audits', 'ins-memory']) assert.match(checks, new RegExp(`id="${id}"`), id);
  // doc-findings-view H3: the ladder left the checks page for Docs > Rules (every rule once); no alias, no board of rules here
  for (const gone of ['ins-ladder', 'ins-board', 'ins-rule-findings']) assert.doesNotMatch(checks, new RegExp(`id="${gone}"`), `${gone} is gone`);
  for (const id of ['ins-hints-card', 'ins-suggest-card']) assert.doesNotMatch(checks, new RegExp(`id="${id}"`), `${id} moved to Slop (S5)`);
  assert.match(checks, /data-go="slop" data-gosub="fix"/, 'the hints and tightening candidates: one link to Slop › To fix');
  assert.match(checks, /data-sub="role"/, 'back to Context');
  assert.doesNotMatch(checks, /id="context-subs"/, 'the checks page is no fifth sub-view');
  assert.ok(!CONTEXT_SUBS.some(([k]) => k === 'checks'), 'no checks sub-view');
  assert.deepEqual(INS_CAPS, { suggest: 30, hints: 60, findings: 120, items: 300, unused: 20 }, 'no ladder caps left');
});

test('the audits table says when each audit started, in this PC\'s time', () => {
  const tz = process.env.TZ; process.env.TZ = 'America/Chicago';
  try {
    const audits = { ...summary().audits, runs: [{ id: 'RUN-850', created: '2025-12-24T02:26:00.000Z', state: 'done', outcome: 'done', accepted: 0, declined: 0, open: 0, watch: [] }] };
    assert.match(renderTab('context', { ...summary(), audits, sub: 'checks', parts_loading: false, rows: [], findings: [], repeats: { cards: [] } }), /<td class="id">RUN-850<\/td><td class="small">2025-12-23 20:26<\/td>/);
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('Per file: the map groups are its filter chips; every block and every name opens Docs; skills + MCP servers are measured rows; "in Slop" opens the finding', () => {
  const s = summary(), mcp = { run: 'chat', total: 3000, parts: [{ key: 'mcp', tokens: 900, servers: { norn: 600, gh: 200, '': 100 } }, { key: 'skills', label: 'skills list', tokens: 1200 }] };
  const measured = { ...s.measured, parts: { ...s.measured.parts, chat: mcp, worker: { ...s.measured.parts.worker, parts: [...s.measured.parts.worker.parts, { key: 'skills', tokens: 1500, items: [] }] } } };
  assert.deepEqual(measuredRows(measured).map(m => [m.name, m.tokens, m.roles.join(',')]), [['skills list (descriptions)', 1500, 'worker,chat'], ['MCP server norn', 600, 'chat'], ['MCP server gh', 200, 'chat'], ['MCP server instructions', 100, 'chat']]);
  const rows = [row('cm', 'CLAUDE.md', 'session', 3000, { findings: 2, hints: 1, slop: { finding: 'A-1f', hint: 'H-2h' } }), row('od', 'notes.md', 'on-demand', 400, { loads_day: null, reads: 3 }), row('wk', 'impl.md', 'role', 800, { role: 'worker' }), row('src', 'gen.md', 'source', 50)];
  assert.deepEqual(fileAdvice(rows[0]).filter(a => a.go).map(a => a.finding), ['A-1f', 'H-2h'], 'each advice names the Slop row it opens');
  // CHECKIN.md, read whole by every check-in, said "5 paragraphs no run has read lately: delete or confirm them": the count is of old paragraphs
  assert.deepEqual([5, 1].map(stale => fileAdvice({ ...rows[0], findings: 0, hints: 0, stale }, 30).map(a => a.text)), [['5 paragraphs older than 30 days and not confirmed, or citing a replaced record: confirm or delete them'],
    ['1 paragraph older than 30 days and not confirmed, or citing a replaced record: confirm or delete it']]);
  assert.deepEqual(filesOf(rows, 'top').map(r => r.id), ['cm', 'wk'], 'most tokens per day: the files that cost anything, the most first');
  assert.deepEqual(filesOf(rows, 'on-demand').map(r => r.id), ['od']); assert.deepEqual(filesOf(rows, 'all').map(r => r.id), ['cm', 'wk', 'od'], 'a generator source is not loaded');
  const page = () => renderTab('context', { ...s, measured, sub: 'file', rows, parts_loading: false });
  try {
    ctxView.show = 'all';
    let html = page(); const above = [{ path: 'C:/host/CLAUDE.md', tokens: 1400, got: ['2 of 2 workers'] }];
    assert.deepEqual([html, renderTab('context', { ...s, measured, sub: 'file', rows, parts_loading: false, above })].map(h => h.match(/<b>measured<\/b> <span class="mute">([^<]*)</)[1]), ['skills and MCP servers, per session', 'skills, MCP servers and the files of folders above, per session']);
    assert.match(html, /class="fchips ctxshow" role="group" aria-label="Files"/);
    for (const [k, n] of [['session', 5], ['role', 1], ['on-demand', 1], ['top', 2], ['all', 7]]) assert.match(html, new RegExp(`data-act="ctx-show" data-show="${k}" aria-pressed="${k === 'all'}">[^<]+<b>${n}</b>`), k);
    assert.match(renderTab('context', { ...s, measured, sub: 'file', rows: [row('one', 'a.md', 'session', 100, { findings: 1 })], parts_loading: false }), / · 1 finding">a\.md</);
    for (const id of ['cm', 'od', 'wk']) { assert.match(html, new RegExp(`class="fmblk[^"]*" data-ins="${id}"[^>]*>[^<]+</button>`), `the ${id} block carries its name`); assert.match(html, new RegExp(`<td><button class="lnk" data-ins="${id}"`)); }
    assert.match(html, /on demand<\/b> <span class="mute">1 file · opened 3x in 30 d/, 'on demand says how often a run opened one, never "0 tokens / day"');
    assert.doesNotMatch(html, /0 tokens \/ day/);
    assert.match(html, /class="fmblk st-measured"[^>]*>MCP server norn</); assert.equal((html.match(/<tr class="ctxmeas"/g) || []).length, 4);
    assert.match(html, /data-go="slop" data-gosub="fix" data-gofinding="A-1f">in Slop/, 'bug 5: the link names its finding');
    ctxView.show = 'top'; html = page();
    assert.equal((html.match(/<tr id="ins-row-/g) || []).length, 2); assert.doesNotMatch(html, /ctxmeas/);
    assert.match(html, /<button class="fmblk st-fresh" data-ins="cm"[^>]*>CLAUDE\.md<\/button>/, 'bug 6: a most-tokens-per-day name opens the file');
    ctxView.show = 'on-demand'; html = page();
    assert.deepEqual([...html.matchAll(/<tr id="ins-row-(\w+)"/g)].map(m => m[1]), ['od']);
  } finally { ctxView.show = 'all'; }
});

test('Per file: who loads a file - its chip, its line under "Look at these first" and its advice name the CLI, the full or the minor check-ins', () => {
  const rows = [row('cx', 'AGENTS.md', 'session', 4000, { loads: [{ class: 'session', families: ['codex'] }, { class: 'session', families: ['agy'] }] }), row('full', 'CHECKIN.md', 'checkin', 12000, { stale: 5, loads: [{ class: 'checkin', tick: 'major' }] }),
    row('minor', 'CHECKIN-MINOR.md', 'checkin', 1100, { loads: [{ class: 'checkin', tick: 'minor' }] }), row('both', 'RULES.md', 'checkin', 500, { loads: [{ class: 'checkin' }] }), row('chat', 'CHAT.md', 'chat', 3400, { loads: [{ class: 'chat' }] }),
    row('whole', 'READ-WHOLE.md', 'checkin', 900, { stale: 1, worker_opens: { n: 366, days: 30 }, loads: [{ class: 'checkin', tick: 'major' }] })];
  const html = renderTab('context', { ...summary(), sub: 'file', rows, parts_loading: false }), chip = id => html.match(new RegExp(`<tr id="ins-row-${id}"[^]*?</td>\\s*<td><span class="chip[^"]*">([^<]*)</span>`))?.[1];
  assert.deepEqual(['cx', 'full', 'minor', 'both', 'chat'].map(chip), ['every Codex or Antigravity session', 'every full check-in', 'every minor check-in', 'every check-in', 'chat']);
  const worst = html.match(/id="ins-worst"[^]*?<\/ol>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(html, /<tr id="ins-row-whole"[^]*?>every full check-in<\/span><div class="small mute">opened by 366 worker runs in 30 d<\/div><\/td>/, 'the workers that open it, under its chip');
  // "~99.7k tokens / day - every full check-in; opened by 362 worker runs in 30 d": the figure held the check-ins alone, and those runs load the file about 12 times a day more
  assert.match(worst, /READ-WHOLE\.md ~2\.7k tokens \/ day by check-ins · every full check-in; opened by 366 worker runs in 30 d /);
  assert.match(html, /<tr id="ins-row-whole"[^]*?<td class="num">~2\.7k<div class="small mute">by check-ins<\/div><\/td>/);
  assert.match(html, /title="READ-WHOLE\.md · ~900 tokens · 3 loads\/day by check-ins · ~2\.7k \/ day · /); assert.match(html, /What a run opens by itself is in no figure per day\./);
  assert.match(worst, /CHECKIN\.md ~[\d.]+k tokens \/ day · every full check-in /); assert.match(worst, /every Codex or Antigravity session loads it at ~4\.0k tokens \(budget 3\.0k\)/);
});
// "every run 1 file - ~4.9k tokens / day" named the memory index, which only the check-ins load: workers, merge runs and the chat started without it
test('Per file: the memory index stands under "per role" while a role starts without it, under "every run" when all have it', () => {
  const groups = some => { const rows = [row('cm', 'CLAUDE.md', 'session', 300), row('mem', 'MEMORY.md', 'session', 500, { kind: 'memory', ...(some ? { some_roles: true } : {}) })], html = renderTab('context', { ...summary(), sub: 'file', rows, parts_loading: false });
    return [...html.matchAll(/<div class="fmgroup"><div class="small"><b>([^<]*)<\/b>[^]*?<div class="fmblocks">([^]*?)<\/div>/g)].map(m => [m[1], [...m[2].matchAll(/>([^<]+)<\/button>/g)].map(x => x[1])]); };
  assert.deepEqual(groups(true), [['every run', ['CLAUDE.md']], ['per role', ['MEMORY.md']]]); assert.deepEqual(groups(false), [['every run', ['MEMORY.md', 'CLAUDE.md']]]);
});
// Context said ~1.9k tokens a day for a memory file and the Docs reader ~5.6k: one multiplied the size it has now, the other read what the runs loaded
test('Per file and the Docs reader give one figure of tokens a day for a file, the scan\'s', () => {
  const mem = row('mem', 'MEMORY.md', 'session', 50, { loads_day: 38.14, tokens_day: 5643, record: { loaded: 267, runs: 300, days: 7 } });
  const context = renderTab('context', { ...summary(), sub: 'file', rows: [mem], parts_loading: false }), docs = renderTab('docs', { groups: [], files: 1, file: 'mem', doc: { ...mem, lines: 1, text: 'a' } }, {});
  assert.match(docs, />38\.14 loads a day · ~5\.6k tokens a day<\/span>/);
  assert.match(context, /title="MEMORY\.md · ~50 tokens · 38\.14 loads\/day · ~5\.6k \/ day · fresh"/); assert.match(context, /<td class="num">~50<\/td><td class="num">~5\.6k<\/td>/);
});
test('Per file: a file a run gets in its folder has its measured loads and tokens; a file nothing counts says "not measured", one a run opens how often', () => {
  const rows = [row('nest', 'web.md', 'on-read', 1000, { loads_day: 18.29 }), row('cx', 'AGENTS.md', 'on-read', 700, { loads_day: null, harness: ['codex'] }), row('od', 'notes.md', 'on-demand', 400, { loads_day: null, reads: 3 }),
    row('sk', 'SKILL.md', 'session', 5000, { standing_tokens: 100, loads_day: 2 })];
  const html = renderTab('context', { ...summary(), stale_days: 45, sub: 'file', rows: rows.map(r => (r.id === 'nest' ? { ...r, stale: 2 } : r)), parts_loading: false }), title = id => html.match(new RegExp(`data-ins="${id}" style="[^"]*" title="([^"]*)"`))?.[1];
  assert.equal(title('nest'), 'web.md · ~1.0k tokens · 18.29 loads/day · ~18.3k / day · fresh');
  assert.equal(title('cx'), 'AGENTS.md · ~700 tokens · loads not measured · fresh'); assert.equal(title('od'), 'notes.md · ~400 tokens · opened 3x in 30 d · fresh');
  assert.equal(title('sk'), 'SKILL.md · ~100 tokens · 2 loads/day · ~200 / day · fresh', 'the size a session loads: a skill lists its description');
  assert.match(html, /2 paragraphs older than 45 days and not confirmed/, 'the project\'s own limit');
  assert.doesNotMatch(html, /[^.\d]0 loads|~0 \/ day/); assert.match(html, /in a folder<\/b> <span class="mute">2 files · ~18\.3k tokens \/ day/);
  assert.match(html.match(/<tr id="ins-row-cx"[^]*?<\/tr>/)[0], /<span class="small mute">not measured<\/span>/); assert.doesNotMatch(html, /x 0 loads|= ~0 \/ day/);
  // the group's own line said "opened 0x in 30 d" of a file every run in its folder gets, above the row that says "not measured"
  const group = r => renderTab('context', { ...summary(), sub: 'file', rows: [r], parts_loading: false }).match(/<span class="mute">(1 file · [^<]*)<\/span>/)?.[1];
  assert.deepEqual([group(rows[1]), group(rows[2]), group(row('ro', 'impl.md', 'role', 800, { role: 'worker', loads_day: 0 }))],
    ['1 file · loads not measured', '1 file · opened 3x in 30 d', '1 file · 0 tokens / day'], 'only an on-demand file is opened; loads that were counted and were none are a true 0');
});

test('the loader: the summary alone for growth / check-ins; each role\'s items part for Per role; the files part for Per file; every list for the checks; keyed by sub', async () => {
  const s = summary(), got = [];
  const get = async u => { got.push(u); return u.includes('part=') ? { rows: ROWS } : s; };
  const d = await loadTab('context', 'kestrel', get, {});
  assert.deepEqual(got, ['/api/instructions?project=kestrel']); assert.equal(d.sub, 'role'); assert.equal(d.parts_loading, true, 'S2: Per role waits for its items (and paints meanwhile)');
  got.length = 0; await loadParts('context', 'kestrel', d, get);
  assert.deepEqual(got, ['chat', 'checkin', 'worker', 'merge'].map(r => `/api/instructions?project=kestrel&part=items&role=${r}`), 'one items part per role');
  assert.match(renderTab('context', d), /id="ins-loads"[\s\S]*items loading/, 'Per role paints at once; only the items wait');
  for (const sub of ['growth', 'checkins']) { got.length = 0; assert.equal((await loadTab('context', 'kestrel', get, { sub })).parts_loading, false); assert.equal(got.length, 1); }
  got.length = 0;
  const f = await loadTab('context', 'kestrel', get, { sub: 'file' });
  assert.equal(f.parts_loading, true); assert.equal(f.sub, 'file');
  got.length = 0; await loadParts('context', 'kestrel', f, get);
  assert.deepEqual(got, ['/api/instructions?project=kestrel&part=files']);
  const k = await loadTab('context', 'kestrel', get, { sub: 'checks' });
  got.length = 0; await loadParts('context', 'kestrel', k, get);
  assert.deepEqual(got, INS_PARTS.filter(p => !['hints', 'suggest', 'items'].includes(p)).map(p => `/api/instructions?project=kestrel&part=${p}`), 'hints + suggest are Slop rows now (S5)');
  assert.notEqual(partsKey('context', 'kestrel', f), partsKey('context', 'kestrel', k));
  const f2 = await loadTab('context', 'kestrel', get, { sub: 'file', parts: { context: { key: partsKey('context', 'kestrel', f), data: { rows: ROWS } } } });
  assert.equal(f2.parts_loading, false); assert.equal(f2.rows.length, 45);
  assert.equal((await loadTab('context', 'kestrel', get, { sub: 'nope' })).sub, 'role');
});

test('the browser: tab=context opens Context; a sub-view tap is in the URL (Back returns); the phone has no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  // the kept view (served at once, no rescan for 60 s): the hand-built summary with the S1 items split as the worker's
  const s = summary();
  fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ at: new Date().toISOString(), hash: 'h1', paras: [], v: { ...s, rows: ROWS, hints: [], suggest: [], findings: [], rules: { rules: [], counts: { prose: 0, repeated: 0, enforced: 0, retired: 0 }, cards: [], advisories: [] }, measured: { ...s.measured, parts: { ...s.measured.parts, worker: { ...itemsSplit(), dwarf_memory: { on: false } } }, items: { worker: itemsPart() } } } }));
  try {
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=context`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'context' && !!document.querySelector('#context-subs')`, 90000), 'tab=context opens Context');
    assert.match(await pg.ev('location.search'), /tab=context/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (Per role)');
    // S1: a role opened down to its items (the kept view: a measured worker with a long MCP tool name) still fits the phone
    // wait for an item, not the row: #ctx-items-worker is first drawn as its "items loading ..." placeholder, the items come with the parts
    assert.ok(await pg.until(`!!document.querySelector('#ctx-items-worker [data-item^="mcp__madeup"]')`, 30000), 'the measured worker row opens to its items');
    await pg.ev(`document.querySelectorAll('#ctx-items-worker, #ctx-items-worker details').forEach(d => { d.open = true; })`);
    assert.ok(await pg.ev(`!!document.querySelector('#ctx-items-worker [data-item^="mcp__madeup"]').offsetWidth`), 'the items are drawn');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (Per role, a role opened to its items)');
    // dwarves S5b: the worker's dwarf memory part (empty: the switch is off, and it says so) fits the phone too
    assert.ok(await pg.ev(`!!document.querySelector('#ctx-items-worker [data-part-empty="dwarf_memory"]').offsetWidth`), 'the dwarf memory part is drawn');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (Per role, the dwarf memory part)');
    await pg.ev(`document.querySelector('#context-sub-file').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#ins-table [data-ins]')`, 60000), 'Per file loads its part');
    assert.match(await pg.ev('location.search'), /sub=file/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (Per file)');
    for (const sub of ['growth', 'checkins']) {
      await pg.ev(`document.querySelector('#context-sub-${sub}').click()`);
      assert.ok(await pg.until(`document.querySelector('#context-sub')?.dataset.sub === '${sub}'`, 30000), sub);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `no sideways scroll (${sub})`);
    }
    await pg.ev('history.back()');
    assert.ok(await pg.until(`document.querySelector('#context-sub')?.dataset.sub === 'growth'`, 30000), 'Back returns to the sub-view before');
    // the checks page has no link on Context (cac85cda: no footer); Slop › Rules reaches it (and Docs › Rules, H3)
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=rules`);
    assert.ok(await pg.until(`!!document.querySelector('[data-go=context][data-gosub=checks]')`, 60000), 'Slop › Rules links the checks');
    await pg.ev(`document.querySelector('[data-go=context][data-gosub=checks]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#ins-findings-card') && !document.querySelector('#ins-ladder')`, 60000), 'the checks stay reachable, the ladder is gone');
    assert.match(await pg.ev('location.search'), /tab=context&sub=checks/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll (checks)');
  } finally { await pg?.close(); await f.done(); }
});

// context-breakdown S1 + S2: Per role opens into its categories (in the summary, with their item count), each into its items - the role's
// own part (?part=items&role=<role>): name, source, tokens, share of turn 1, "loaded in N of M"; a fixed category says which of its items
// a switch can still drop. S2: one chip per launch profile (N, median); a Codex role shows turn 1 and "no split".
const it = (part, kind, name, tokens, source = 'built-in', loaded_in = 3) => ({ kind, name, source, part, chars: tokens * 4, tokens, loaded_in });
const ITEMS = [it('base', 'prompt part', 'system prompt', 2500, 'harness'), it('base', 'tool', 'Gizmo', 2000), it('base', 'tool', 'Wobble', 1000, 'built-in', 1), it('base', 'prompt part', 'system: identity', 500, 'harness'),
  it('skills', 'tool', 'Skill', 900), it('skills', 'skill', 'fake-skill-one', 400, 'user'), it('skills', 'skill', 'fake-skill-two', 200, 'bundled', 2),
  it('mcp', 'MCP tool', 'mcp__madeup_server_with_a_very_long_name__fetchSomethingQuiteLong', 2400, 'user'),
  it('prompt', 'prompt part', 'the launch prompt', 60, 'norn'), it('prompt', 'prompt part', 'tiny', 40, 'norn')];
const cat = (key, label, ours, tokens) => ({ key, label, ours, tokens, n: ITEMS.filter(x => x.part === key).length });
function itemsSplit() {
  return { run: 'RUN-x-7', total: 10000, items_n: ITEMS.length, parts: [cat('base', 'harness base prompt + tool schemas', false, 6000), cat('skills', 'skills list', true, 1500),
    cat('mcp', 'MCP servers: instructions + tools', true, 2400), cat('prompt', 'the prompt (brief path / tick)', true, 100), cat('memory', 'memory index', true, 0)] };
}
const itemsPart = () => ({ role: 'worker', runs: 3, n: ITEMS.length, items: ITEMS });
// dwarves S5b (DWARVES 1.4): the dwarf memory is its own part beside Norn's appended prompt - the block the role's newest measured run loaded,
// with its tokens; empty, it says why from the run's start record (dwarf_memory: the switch off, or no accepted lesson matched)
test('dwarves S5b: the worker\'s "dwarf memory" part - its block as an item with its size beside Norn\'s prompt; empty, it says why', () => {
  const s = summary(), mem = it('dwarf_memory', 'prompt part', 'dwarf memory', 150, 'norn');
  const render = (sp, items = ITEMS) => renderTab('context', { ...s, measured: { ...s.measured, parts: { ...s.measured.parts, worker: sp } }, items_worker: { ...itemsPart(), items }, sub: 'role', parts_loading: false });
  const on = render({ ...itemsSplit(), parts: [...itemsSplit().parts, { key: 'dwarf_memory', label: 'dwarf memory', ours: true, tokens: 150, n: 1 }, { key: 'norn', label: "Norn's appended prompt", ours: true, tokens: 300, n: 0 }], dwarf_memory: { on: true, lessons: 2, chars: 610 } }, [...ITEMS, mem]);
  assert.match(on, /<details data-part="dwarf_memory"><summary>dwarf memory <span class="small mute">~150 · 2 % · 1 item · 2 lessons, 610 characters<\/span>/);
  assert.ok(on.indexOf('data-part="norn"') < on.indexOf('data-part="dwarf_memory"') && on.indexOf('data-part="dwarf_memory"') < on.indexOf('data-part="prompt"'), 'next to Norn\'s appended prompt');
  assert.match(on, /data-item="dwarf memory"><span class="ctxname">dwarf memory<\/span> <span class="mute">norn · ~150/);
  const off = render({ ...itemsSplit(), dwarf_memory: { on: false } });
  assert.match(off, /<li data-part-empty="dwarf_memory">dwarf memory <span class="small mute">empty: policy\.crew\.memory is off \(Settings\), so no run loads a lesson; proposing and reviewing go on<\/span><\/li>/);
  assert.match(render({ ...itemsSplit(), dwarf_memory: { on: true, lessons: 0, chars: 0 } }), /data-part-empty="dwarf_memory">dwarf memory <span class="small mute">empty: its dwarf had no accepted lesson for this lane/);
  assert.doesNotMatch(render(itemsSplit()), /dwarf_memory/, 'a run with no dwarf (or before S5b) has no dwarf memory part');
});
test('S1 + S2: each role opens into its categories, each into its items (name, source, tokens, share, loaded in N of M); a fixed category names what a switch can drop', () => {
  const s = summary(), sp = itemsSplit(), measured = { ...s.measured, parts: { ...s.measured.parts, worker: sp } };
  const html = renderTab('context', { ...s, measured, items_worker: itemsPart(), sub: 'role', parts_loading: false });
  const role = html.match(/<details class="ctxitems" id="ctx-items-worker">[\s\S]*?<\/ul><\/details><\/li><\/ul><\/details>/)?.[0];
  assert.ok(role, 'the worker row opens into its items');
  assert.match(role, /<summary[^>]*>10 items in 4 categories <span class="mute">\(name, source, tokens, share of turn 1, loaded in N of 3 runs\)/);
  for (const x of ITEMS) {
    const at = role.indexOf(`<details data-part="${x.part}">`), c = at < 0 ? '' : role.slice(at, role.indexOf('</details>', at));
    assert.ok(c, `category ${x.part}`);
    assert.ok(c.includes(`<li data-item="${x.name}"><span class="ctxname">${x.name}</span> <span class="mute">${x.source} · ${tk(x.tokens)} · ${pctOf(x.tokens, sp.total).replace('<', '&lt;')} · loaded in ${x.loaded_in} of 3</span>`), `${x.name} under ${x.part}`);
  }
  assert.doesNotMatch(role, /data-part="memory"/, 'a category with no tokens and no item is not drawn');
  assert.match(role, /data-part="base"><summary>harness base prompt \+ tool schemas \(fixed\)/);
  assert.match(role, /fixed: a switch can still drop 2 of its 4 items: Gizmo, Wobble/);
  assert.match(role, /data-item="Gizmo">[\s\S]*?class="chip ok">switch can drop</);
  assert.match(role, /data-item="system prompt">[\s\S]*?class="chip idle">no switch</);
  assert.doesNotMatch(role.match(/data-part="skills">[\s\S]*?<\/details>/)[0], /switch can drop|no switch/, 'only a fixed category carries the switch marks');
  assert.match(role, /overflow-wrap:anywhere/, 'a long item name wraps at 390 px');
  assert.equal(pctOf(2400, 10000), '24 %'); assert.equal(pctOf(40, 10000), '<1 %'); assert.equal(pctOf(5, 0), '');
  assert.deepEqual(['tool', 'deferred tool', 'prompt part', 'skill'].map(kind => switchDrops({ kind })), [true, true, false, false]);
  const capped = renderTab('context', { ...s, measured, items_worker: { ...itemsPart(), n: 412 }, sub: 'role', parts_loading: false });
  assert.match(capped, /showing 10 of 412/, 'a capped part says so');
  const plain = renderTab('context', { ...s, sub: 'role', parts_loading: false });
  assert.equal((plain.match(/class="ctxitems"/g) || []).length, 3, 'one per measured role; a role with no session measured has none');
  assert.equal((renderTab('context', { ...s, measured, sub: 'role', parts_loading: false }).match(/data-act="sub" data-sub="/g) || []).length, 4, 'still four views');
});

test('S2: a chip per launch profile (N fresh, resumed apart, median; the current one marked); a Codex role shows its turn 1 and "no split"', () => {
  const s = summary(), cells = [{ profile: 'lean', runs: 12, fresh: 11, resumed: 1, measured: 11, median_turn1: 21400, newest: true }, { profile: 'none', runs: 4, fresh: 4, resumed: 0, measured: 4, median_turn1: 38500, newest: false }];
  const roles = s.measured.roles.map(r => (r.key === 'worker' ? { ...r, cells, split: 'request' } : r.key === 'worker (codex)' ? { ...r, split: 'none' } : r));
  const html = renderTab('context', { ...s, measured: { ...s.measured, roles }, sub: 'role', parts_loading: false });
  const w = html.match(/<li class="insload"><div><b>workers<\/b>[\s\S]*?<\/li>/)[0];
  assert.match(w, /data-profile="lean"><span class="chip run">lean \(current\)<\/span> <span class="small mute">N 11 \+ 1 resumed · median ~21\.4k/);
  assert.match(w, /data-profile="none"><span class="chip idle">no profile recorded<\/span> <span class="small mute">N 4 · median ~38\.5k/);
  const cx = [...html.matchAll(/<tr class="ctxrole">[\s\S]*?<\/tr>/g)].map(m => m[0]).find(r => /codex/.test(r));
  assert.match(cx, /no split/); assert.match(cx, /~25\.6k/, 'its turn 1 is shown');
});

test('S2: the first answer carries no item (categories + counts) and stays under 100 KB; the items part of one role is capped at 300 and under 100 KB', () => {
  const many = (part, kind, pre, n, t) => Array.from({ length: n }, (_, i) => it(part, kind, `${pre}-${String(i).padStart(3, '0')}-made-up-name-that-is-rather-long`, t, 'plugin made-up-plugin@made-up-market', 117))
    .map(x => ({ ...x, called_in: 3, calls: 12, cells: { lean: [90, 2, 9], full: [20, 1, 3], none: [7, 0, 0] } }));   // S3: the use columns per cell
  const items = [...many('base', 'tool', 'Fake', 40, 600), ...many('skills', 'skill', 'fake-skill', 160, 130), ...many('mcp', 'deferred tool', 'mcp__madeup__tool', 180, 250), ...many('agents', 'agent type', 'fake-agent', 20, 130)];
  const split = { run: 'RUN-x-9', total: 60000, parts: ['base', 'skills', 'mcp', 'agents'].map(k => ({ key: k, label: k, ours: k !== 'base', tokens: 15000, items: items.filter(x => x.part === k) })) };
  // S3: every cell lists 150 never-called items (the part keeps the first INS_CAPS.unused of each list, biggest first)
  const never = items.slice(0, 150).map(({ kind, name, source, tokens }) => ({ kind, name, source, tokens, loaded_in: 90 })), rarely = never.map(x => ({ ...x, called_in: 1, calls: 2 }));
  const cell = profile => ({ profile, runs: 90, never_tokens: 12000, share: 0.2, usd_week: 12.34, rate_1k_week: 1.234, standing_usd_week: 99.5, never, rarely });
  const roleItems = { runs: 400, n: items.length, items, use: { runs: 117, never_tokens: 12000, share: 0.2, usd_week: 30.1, cells: [cell('lean'), cell('full'), cell('none')] } };
  const s = summary(), v = { ...s, rows: ROWS, hints: [], suggest: [], findings: [], rules: { rules: [] },
    measured: { ...s.measured, parts: { chat: split, checkin: split, worker: split, merge: split }, items: { chat: roleItems, checkin: roleItems, worker: roleItems, merge: roleItems } } };
  const sum = insSummary(v);
  assert.equal(sum.measured.items, undefined, 'no item list in the first answer');
  assert.deepEqual(sum.measured.parts.worker.parts.map(p => [p.key, p.n, p.items]), [['base', 40, undefined], ['skills', 160, undefined], ['mcp', 180, undefined], ['agents', 20, undefined]]);
  const kb = Buffer.byteLength(JSON.stringify(sum)) / 1024;
  assert.ok(kb < 100, `the summary answer is ${kb.toFixed(1)} KB (budget 100 KB)`);
  const part = insPart(v, 'items', { role: 'worker' });
  assert.equal(part.items_worker.items.length, 300); assert.equal(part.items_worker.n, 400); assert.equal(part.items_worker.runs, 400);
  assert.deepEqual(part.items_worker.use.cells.map(c => [c.never.length, c.never_n, c.rarely.length, c.rarely_n]), Array(3).fill([INS_CAPS.unused, 150, INS_CAPS.unused, 150]));
  const pk = Buffer.byteLength(JSON.stringify(part)) / 1024;
  assert.ok(pk < 100, `the items part is ${pk.toFixed(1)} KB at 300 items (budget 100 KB)`);
  assert.deepEqual(insPart(v, 'items', { role: 'nobody' }), { items_nobody: { role: 'nobody', runs: 0, n: 0, items: [], use: null } });
  assert.ok(INS_PARTS.includes('items'));
});

// context-breakdown S3: the use columns (called in K · C calls) on each item; the standing table's never-called columns (per run, share of
// turn 1, $ per week) from the first answer; the card "Loaded, never called" per role and launch profile from the role's items part, the
// rarely called items listed apart and not counted; S6: one "Review the setup" button per role
test('S3: items show called in K and their calls; the standing table carries never-called per run and $ per week; the card "Loaded, never called" lists never and rarely apart, no button', () => {
  const s = summary(), sp = itemsSplit();
  const roles = s.measured.roles.map(r => (r.key === 'worker' ? { ...r, never: { runs: 6, never_tokens: 6500, share: 0.2438, usd_week: 25.5 } } : r));
  const measured = { ...s.measured, roles, parts: { ...s.measured.parts, worker: sp } };
  const use = { runs: 6, never_tokens: 6500, share: 0.2438, usd_week: 25.5, cells: [
    { profile: 'lean', runs: 4, never_tokens: 2000, share: 0.1, usd_week: 10, rate_1k_week: 5, standing_usd_week: 100,
      never: [{ kind: 'tool', name: 'Skill', source: 'built-in', tokens: 1000, loaded_in: 4 }, { kind: 'skill', name: 'fake-skill-one', source: 'user', tokens: 500, loaded_in: 3 }],
      rarely: [{ kind: 'tool', name: 'Wobble', source: 'built-in', tokens: 3000, loaded_in: 4, called_in: 1, calls: 2 }] },
    { profile: 'full', runs: 2, never_tokens: 15500, share: 0.3875, usd_week: 15.5, rate_1k_week: 1, standing_usd_week: 40, never: [], rarely: [] }] };
  const items = ITEMS.map(x => (x.kind === 'prompt part' ? { ...x, called_in: null, calls: null } : { ...x, called_in: x.name === 'Gizmo' ? 2 : 0, calls: x.name === 'Gizmo' ? 7 : 0 }));
  const html = renderTab('context', { ...s, measured, items_worker: { role: 'worker', runs: 3, n: items.length, items, use }, sub: 'role', parts_loading: false });
  assert.match(html, /data-item="Gizmo"><span class="ctxname">Gizmo<\/span> <span class="mute">built-in · ~2\.0k · 20 % · loaded in 3 of 3 · called in 2 · 7 calls<\/span>/);
  assert.match(html, /data-item="Skill"><span class="ctxname">Skill<\/span> <span class="mute">built-in · ~900 · 9 % · loaded in 3 of 3 · called in 0<\/span>/);
  assert.match(html, /data-item="system prompt"><span class="ctxname">system prompt<\/span> <span class="mute">harness · ~2\.5k · 25 % · loaded in 3 of 3<\/span>/, 'no call kind: no calls');
  // the standing table: two columns, from the summary
  assert.match(html, /<th>never called \/ run<\/th><th>\$ \/ week<\/th>/);
  const wrow = [...html.matchAll(/<tr class="ctxrole">[\s\S]*?<\/tr>/g)].map(m => m[0]).find(r => /<b>workers<\/b>/.test(r));
  assert.match(wrow, /<td class="num">~6\.5k <span class="small mute">24 %<\/span><\/td><td class="num">\$25\.50<\/td>/);
  // the card
  const card = html.match(/<div class="tablecard" id="ctx-unused">[\s\S]*?<\/div><!--ctx-unused-->/)?.[0];
  assert.ok(card, 'the card is drawn'); assert.match(card, /<h3>Loaded, never called/);
  assert.equal((card.match(/data-act="ctx-setup"/g) || []).length, 1, 'one Review the setup per role'); assert.match(card, /<li data-setup="worker"><button class="btn ghost" data-act="ctx-setup" data-role="worker">Review the setup<\/button><\/li>/);
  const lean = card.match(/<li data-cell="worker:lean">[\s\S]*?<\/ul><\/li>/)?.[0] ?? '';
  assert.match(lean, /workers · lean<\/b> <span class="small mute">4 runs · never called ~2\.0k per run · 10 % of turn 1 · \$10\.00 \/ week · \$5\.000 per 1k standing tokens \/ week/);
  assert.match(lean, /data-never="Skill">Skill <span class="mute">built-in · ~1\.0k · loaded in 4 of 4<\/span>/);
  assert.match(lean, /data-rare="Wobble">Wobble <span class="mute">built-in · ~3\.0k · called in 1 of 4 · 2 calls<\/span>/);
  assert.ok(lean.indexOf('Rarely called') > lean.indexOf('data-never="fake-skill-one"'), 'rarely called listed apart, after the never-called');
  assert.match(card, /data-cell="worker:full">[\s\S]*?nothing loaded and never called/);
  // before the part: the card waits; a role with no ended run says so
  const wait = renderTab('context', { ...s, measured, sub: 'role', parts_loading: false });
  assert.match(wait.match(/<div class="tablecard" id="ctx-unused">[\s\S]*?<\/div><!--ctx-unused-->/)[0], /loading \.\.\./);
  assert.equal((html.match(/<table/g) || []).length, 1, 'the card is a list, not a second table');
});

// context-breakdown S6 (PLAN 4.3): the two routes on the Settings save path and the command, over the kept Context view of a worker with
// 400 ended runs (PowerShell called in 1 of them): the review and "Keep what the runs used" write nothing; a stale version answers 409 and
// writes nothing; a save writes policy.launch and records before / after with their launch_sig; Undo gives project.json back byte for byte;
// `norn context setup` prints the numbers the page's preview shows
test('Review the setup: review, Keep what the runs used, 409 on a stale version, the decision before and after, Undo byte for byte, the command prints the page\'s numbers', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: { insTtlMs: 1e9 } });
  try {
    const x = (kind, name, source, tokens, called_in = 0) => ({ kind, name, source, part: 'base', chars: tokens * 4, tokens, loaded_in: 400, called_in, calls: called_in ?? null });
    const items = [x('prompt part', 'system prompt', 'harness', 5000, null), x('tool', 'tool Bash', 'built-in', 1200, 400), x('tool', 'tool PowerShell', 'built-in', 3880, 1),
      x('skill', 'deep-research', 'bundled', 300), x('agent type', 'web-fetch', 'built-in', 900), x('MCP server', 'claude.ai Gmail', 'connector (claude.ai)', 800), x('MCP server', 'norn', 'norn', 500, 300)];
    const measured = { method: 'm', window_days: 7, parts: {}, roles: [{ key: 'worker', role: 'worker', runs: 400, cells: [{ profile: 'full', runs: 400, fresh: 400, median_turn1: 40000, newest: true }] }],
      items: { worker: { runs: 400, n: items.length, items, use: { runs: 400, cells: [{ profile: 'full', runs: 400, rate_1k_week: 0.5, never: [], rarely: [] }] } } } };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ at: new Date().toISOString(), hash: 'h1', paras: [], ages: [], v: { project: 'kestrel', rows: [], hints: [], suggest: [], findings: [], rules: null, measured } }));
    const before = fs.readFileSync(f.pa.file, 'utf8'), decs = () => Object.values(loadState(f.pa.state).items).filter(i => i.kind === 'decision' && i.data?.question === 'context setup');
    const r0 = await f.post('/api/context/setup/review', { project: 'kestrel', role: 'worker' });
    assert.equal(r0.status, 200, JSON.stringify(r0.data)); assert.equal(r0.data.changed, false); assert.equal(r0.data.profile.now, 'full'); assert.equal(r0.data.next, undefined, 'the policy to write stays on the server');
    assert.ok(r0.data.no_switch.some(n => n.name === 'claude.ai Gmail'), 'what has no switch, before anything is written');
    const k = await f.post('/api/context/setup/review', { project: 'kestrel', role: 'worker', keep_used: true, version: r0.data.version });
    assert.equal(k.status, 200); assert.equal(k.data.profile.next, 'lean', 'every called item survives lean'); assert.equal(k.data.why, null);
    assert.equal(k.data.rows.find(r => r.name === 'tool PowerShell').tick, 'kept', '1 call in 400 runs: kept');
    assert.equal(k.data.rows.find(r => r.name === 'claude.ai Gmail').by, 'lean (the user setup)', 'the uncalled connector goes with the profile');
    assert.deepEqual(k.data.lines.map(l => l.key), ['policy.launch.roles.worker', 'policy.launch.items.worker.agent_types_off', 'policy.launch.items.worker.skills_off']);
    assert.ok(k.data.predict && k.data.predict.lo < k.data.predict.hi, 'the predicted range'); assert.match(JSON.stringify(k.data.diff.after), /web-fetch/);
    assert.equal(fs.readFileSync(f.pa.file, 'utf8'), before, 'a review writes nothing');
    // the page's preview and the command's lines: the same numbers
    const html = setupDialog({ role: 'worker', r: k.data });
    assert.match(html, /id="ctx-setup-preview"/); assert.ok(html.includes(`<div data-predict>${k.data.say[1].replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`));
    assert.match(html, /data-setup-item="tool:tool PowerShell"[^>]*><label><input type="checkbox" data-act="ctx-setup-tick" data-id="tool:tool PowerShell" checked>/);
    assert.match(html, /data-setup-item="MCP server:claude\.ai Gmail" class="mute"><label><input [^>]*disabled>/, 'no switch: greyed, its tick disabled');
    const lines = [], errs = []; assert.equal(main(['context', 'setup', '--role', 'worker', '--keep-used', '--dry', '--project', f.pa.file, '--state', f.pa.state], process.env, l => lines.push(l), l => errs.push(l)), 0, JSON.stringify({ lines, errs }));
    assert.equal(lines[0], `from the Context view of ${JSON.parse(fs.readFileSync(insViewFile(f.pa.state), 'utf8')).at}`);
    assert.deepEqual(lines.slice(1, 1 + k.data.say.length), k.data.say, 'the command prints the review the page shows'); assert.equal(lines.at(-1), 'dry: nothing written');
    assert.equal(fs.readFileSync(f.pa.file, 'utf8'), before, '--dry writes nothing');
    const ticks = { profile: 'full', drop: ['skill:deep-research', 'agent type:web-fetch'] };
    // a stale version: 409, nothing written, no decision
    const stale = await f.post('/api/context/setup', { project: 'kestrel', role: 'worker', version: 'stale', ticks });
    assert.equal(stale.status, 409); assert.equal(fs.readFileSync(f.pa.file, 'utf8'), before); assert.equal(decs().length, 0);
    // the save: only policy.launch changes; the decision holds before and after
    const s1 = await f.post('/api/context/setup', { project: 'kestrel', role: 'worker', version: k.data.version, ticks });
    assert.equal(s1.status, 200, JSON.stringify(s1.data)); assert.match(s1.data.decision, /^DEC-/);
    const proj = JSON.parse(fs.readFileSync(f.pa.file, 'utf8')), was = JSON.parse(before);
    assert.deepEqual(proj.policy.launch, { items: { worker: { agent_types_off: ['web-fetch'], skills_off: ['deep-research'] } } }); assert.deepEqual({ ...proj, policy: was.policy }, was, 'nothing else changed');
    const d = loadState(f.pa.state).items[s1.data.decision];
    assert.equal(d.data.from, null); assert.deepEqual(d.data.to, proj.policy.launch); assert.equal(d.data.role, 'worker');
    assert.match(d.data.launch_sig.before, /^[0-9a-f]+$/); assert.notEqual(d.data.launch_sig.before, d.data.launch_sig.after);
    assert.equal(d.data.median_before, 40000); assert.deepEqual(Object.keys(d.data.predicted), ['lo', 'hi', 'mid']);
    // S7 (PLAN 4.5): the first answer carries the change in force; the role shows the runs since it against the before and the prediction,
    // and a call for a dropped item in red with Undo
    const ia = await f.get('/api/instructions?project=kestrel');
    assert.deepEqual(ia.data.setup, { id: s1.data.decision, role: 'worker', choice: d.data.choice, at: d.created, after: d.data.launch_sig.after, median_before: 40000, predicted: d.data.predicted });
    const m7 = { ...measured, parts: { worker: { parts: [] } }, sigs: { worker: [{ sig: d.data.launch_sig.before, fresh: 400, resumed: 0, median_turn1: 40000, now: false }, { sig: d.data.launch_sig.after, fresh: 3, resumed: 1, median_turn1: 38000, now: true }] },
      flags: { worker: [{ kind: 'dropped', key: 'worker', what: 'agent type', name: 'web-fetch', runs: 1, calls: 2, words: 'worker runs called agent type web-fetch that was not loaded (1 run, 2 calls)' }] } };
    const page = renderTab('context', { ...ia.data, measured: m7, items_worker: measured.items.worker, sub: 'role', parts_loading: false });
    const since = page.match(/<li data-since="worker">[\s\S]*?<\/li>/)?.[0], P = d.data.predicted;
    assert.ok(since, 'Since the change is drawn'); assert.ok(since.includes(`3 fresh runs on the new launch, median turn 1 ~38.0k · before ~40.0k · predicted ${tk(P.mid)} (${tk(P.lo)} - ${tk(P.hi)}) · 1 resumed run beside`), since);
    assert.ok(since.includes(`data-act="ctx-since-undo" data-role="worker" data-id="${s1.data.decision}"`));
    assert.ok(page.includes(`<li data-flag="dropped" style="color:var(--bad)"><b>asked for, not there:</b> worker runs called agent type web-fetch that was not loaded (1 run, 2 calls) <button class="btn ghost" data-act="ctx-since-undo" data-role="worker" data-id="${s1.data.decision}"`), 'a call for a dropped item: red, with Undo');
    assert.ok(page.indexOf('data-flag="dropped"') < page.indexOf('data-since="worker"'), 'the drop a run needed first');
    assert.doesNotMatch(renderTab('context', { ...ia.data, setup: null, measured: m7, items_worker: measured.items.worker, sub: 'role', parts_loading: false }), /data-since=|ctx-since-undo/, 'no change in force: no Since the change, no Undo');
    // Undo: the before, byte for byte; recorded with undoes, and not offered again
    const r2 = await f.post('/api/context/setup/review', { project: 'kestrel', role: 'worker' });
    assert.equal(r2.data.undo.id, s1.data.decision);
    assert.equal((await f.post('/api/context/setup', { project: 'kestrel', undo: s1.data.decision, version: 'stale' })).status, 409);
    const u = await f.post('/api/context/setup', { project: 'kestrel', undo: s1.data.decision, version: r2.data.version });
    assert.equal(u.status, 200, JSON.stringify(u.data)); assert.equal(fs.readFileSync(f.pa.file, 'utf8'), before, 'Undo gives the before byte for byte');
    assert.equal(loadState(f.pa.state).items[u.data.decision].data.undoes, s1.data.decision);
    assert.equal((await f.post('/api/context/setup/review', { project: 'kestrel', role: 'worker' })).data.undo, null);
    assert.equal((await f.post('/api/context/setup/review', { project: 'kestrel', role: 'nope' })).status, 400);
  } finally { await f.done(); }
});

test('Review the setup: Save posts the ticks of the review on display - what "Keep what the runs used" previewed is what is written', async () => {
  // lean, 30 runs: the Skill and Agent tools never called, so keepUsed ticks the bundled skill, the built-in and the user agent type beside
  // them (rows that go "with the Skill / Agent tool"); a page that rebuilt its ticks from the rows would leave those out (the user agent: kept by name)
  const x = (kind, name, source, tokens, called_in = 0) => ({ kind, name, source, part: 'base', chars: tokens * 4, tokens, loaded_in: 30, called_in, calls: called_in });
  const items = [x('tool', 'Bash', 'built-in', 1200, 30), x('tool', 'Skill', 'built-in', 400), x('skill', 'tidy-notes', 'bundled', 300), x('tool', 'Agent', 'built-in', 1500),
    x('agent type', 'scout', 'built-in', 600), x('agent type', 'drafter', 'user', 250)];
  const part = { runs: 30, n: items.length, items, use: { runs: 30, cells: [{ profile: 'lean', runs: 30, rate_1k_week: 0.5 }] } };
  const policy = { launch: { roles: { checkin: 'lean' } } }, cells = [{ profile: 'lean', runs: 30, fresh: 30, median_turn1: 30000, newest: true }];
  const of = ticks => setupOf({ part, cells, policy, role: 'checkin', ticks });
  let saved = null, pending = null;
  // the server's setupReview + setupAnswer, in memory: keep_used asks keepUsed, else the ticks posted; the answer spreads the review
  const post = (route, body) => (pending = Promise.resolve(route === '/api/context/setup' ? ((saved = body), { decision: 'D-1' })
    : (k => ({ ok: true, version: 'v1', ...of(k ?? body.ticks ?? null), next: undefined, why: k?.why ?? null }))(body.keep_used === true ? keepUsed({ part, policy, role: 'checkin' }) : null)));
  const c = { S: { project: 'kestrel' }, post, render() {}, err(m) { throw new Error(m); } };
  ctxView.setup = { role: 'checkin', r: null, busy: false };
  try {
    await acts['ctx-setup-keep'](null, c);
    const shown = ctxView.setup.r, preview = shown.diff.after;
    assert.ok(shown.rows.some(r => r.by === 'the Agent tool' && r.tick === 'dropped'), 'the fixture has a row that goes with the Agent tool');
    acts['ctx-setup-save'](null, c); await pending; await new Promise(r => setImmediate(r));
    assert.ok(saved, 'Save posted');
    assert.deepEqual(saved.ticks, { profile: shown.ticks.profile, drop: shown.ticks.drop }, 'Save posts the ticks of the review on display');
    assert.deepEqual(of(saved.ticks).diff.after, preview, 'what Save writes is what the preview showed');
    assert.equal(preview.items.checkin.agents, undefined, 'no user agent is kept by name');
  } finally { ctxView.setup = null; }
});
