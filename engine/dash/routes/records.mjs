// The Records page's routes (PLAN-W9 3.4, stage D4): the directives and decisions as list rows with their weight's counts (GET /api/records:
// recordweight.mjs over the ledger, the runs' notes and the scope refusals; one page of the page's view and every count it shows, records-speed S1), one record whole when its drawer opens (GET /api/record: its
// data, history and weight in full; S10a), a directive's revoke and a decision's overrule (its rows' two buttons). The
// refusals are the core's (refusedOf: the Slop part and Docs read them too, kept per change of the file). server.mjs loads it with every
// module of the folder. It imports neither server.mjs nor another route module. The prose renderer's keys are no part of the answer: the page
// reads them as ctx.prose (GET /api/prose, readable-text S7).
import { NID } from '../../lib/nid.mjs';
import { statA } from '../../lib/fsnap.mjs';
import { recordWeights, ageOf } from '../../lib/recordweight.mjs';
import { ordersOver } from '../../lib/inforce.mjs';
import { homeOf as homeIdOf, laneHere, laneNameIn } from '../../lib/records.mjs';

/** the weighed rows' rebuilds and, for the last 20, which keys moved (records-speed.test: a warm GET rebuilds nothing; a red names the key) */
export const recordsBuilds = { n: 0, why: [] };

export default cx => {
  const { one, stAsync, runsOf, foreign, readA, tail, refusedOf, rec, str, fail } = cx;
  // the Records page: every directive and decision with its weight (recordweight.mjs: cited where, by whom, conflicts, age,
  // recorded violations) over the ledger lines, the newest NOTES_MAX runs' notes (read once per file version) and the scope refusals
  const NOTES_MAX = 400, noteIds = new Map(), NOTE_IDS = new RegExp(`\\b${NID('(?:DIR|DEC)')}\\b`, 'g');   // path -> { m: mtime, text: the DIR / DEC ids it names, DIR-a-12 too (NID) }
  // the notes files of those runs, each once per lane that shares it (a lane's runs write into its one NOTES.md), once per fold (runsOf's array is the fold's, frozen); sig = each file's mtime, what the
  // ids were read from
  const noteFiles = new WeakMap(), fwd = f => f.replace(/\\/g, '/').replace(/^[a-z]:/, d => d.toUpperCase());   // c:/x and C:/x are one file
  async function noteTexts(runs) {
    let xs = noteFiles.get(runs);
    if (!xs) noteFiles.set(runs, xs = [...new Map(runs.filter(r => r.data?.notes).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, NOTES_MAX).map(r => [`${r.data.lane}|${fwd(r.data.notes)}`, r.data])).values()]);
    const list = (await Promise.all(xs.map(async ({ notes: f, lane = null }) => { const m = (await statA(f))?.mtimeMs; if (!m) return null;
      let c = noteIds.get(f); if (!c || c.m !== m) { c = { m, text: ((await readA(f)).match(NOTE_IDS) || []).join(' ') }; noteIds.set(f, c); }
      return { lane, path: fwd(f), text: c.text, m }; }))).filter(Boolean);
    return { list, sig: list.map(n => `${n.path}@${n.m}`).join(' ') };
  }
  // records-speed S1: the ledger's lines kept on its mtime + size (a 0.8 MB read and split was each GET's); the same array is what
  // recordWeights keeps its ledger ids on
  const ledgers = new Map();
  async function ledgerLines(f) {
    if (!f) return [];
    const s = await statA(f), sig = s ? `${s.mtimeMs}:${s.size}` : '-', c = ledgers.get(f);
    if (c?.sig === sig) return c.lines;
    const lines = s ? await tail(f, Infinity) : []; ledgers.set(f, { sig, lines }); return lines;
  }
  // S10a: a row is what the list shows and its chips, filters and counts read - 3 MB of history and data went to a page listing titles.
  // title: the text's (a decision: the question's, else the choice's) first line, at most TITLE chars; data: lane (lane filter, the row's
  // lane line), fyi (the FYI chip), via (a directive's "by"), made_under only when marked (below the floor, or not judged: RM-b-106 S12); weight: the counts the
  // weight cell shows (a zero left out) and the two ages (the age filter: a missing age passes it, so a 0 stays)
  const TITLE = 160, ROW_DATA = ['lane', 'fyi', 'via'], KINDS = ['directive', 'decision'], IN_FORCE = ['active', 'in-force'];
  const titleOf = i => { const t = String((i.kind === 'directive' ? i.data?.text : i.data?.question ?? i.data?.choice) ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? '';
    return t.length > TITLE ? t.slice(0, TITLE - 1) + '…' : t; };
  const counts = w => (w ? Object.fromEntries([['cited', w.cited.total], ['supersedes', w.supersedes.length], ['conflicts', w.conflicts.length], ['violations', w.violations.length]].filter(([, n]) => n)) : null);
  const rowOf = (p, S, W, i, lane, over) => { const w = W[i.id], d = Object.fromEntries(ROW_DATA.filter(x => i.data?.[x]).map(x => [x, x === 'lane' ? lane : i.data[x]]));
    if (i.data?.made_under?.below_floor || i.data?.made_under?.judged === 'none') d.made_under = i.data.made_under;
    return { id: i.id, kind: i.kind, state: i.state, by: i.by, created: i.created, title: titleOf(i), data: d, ...(over ? { over } : {}), ...(i.superseded_by ? { superseded_by: i.superseded_by } : {}),
      weight: w ? { ...counts(w), age_days: w.age_days, stood_days: w.stood_days } : null, ...foreign(p, S, i.id) }; };
  // records-speed S1 (RM-b-82): the weighed rows kept per project on what they were made from - the fold (a new object after any append),
  // the ledger's lines, the notes' versions and the refusals (each the same object until it changes), so a GET with none of them moved
  // works out nothing (the weights were 75 % of a warm GET). Rows newest first (a tie: the later written first), each with what the view
  // filters on; the two ages are the GET's (aged), so a kept row never shows yesterday's age. tokenCaches: each record's tokens by version
  // (recordWeights' cache), so a rebuild tokenises only the records changed since the last one
  const kept = new Map(), tokenCaches = new Map();
  async function weighed(p) {
    const S = await stAsync(p), [ledger, notes, refused] = await Promise.all([ledgerLines(p.ledger), noteTexts(runsOf(S)), refusedOf(p)]), c = kept.get(p.name);
    const moved = c ? [['fold', c.S === S], ['ledger', c.ledger === ledger], ['notes', c.notes === notes.sig], ['refusals', c.refused === refused]].filter(([, same]) => !same).map(([k]) => k) : ['cold'];
    if (!moved.length) return c;
    recordsBuilds.n++; recordsBuilds.why = [...recordsBuilds.why, moved].slice(-20);
    if (!tokenCaches.has(p.name)) tokenCaches.set(p.name, new Map());
    const now = Date.now(), home = homeIdOf(p.state), laneOf = i => (i.kind === 'lane' ? laneNameIn(i.id, home?.id) : laneHere(i, home, S.items));
    const W = recordWeights(S.items, { ledger, notes: notes.list, refusals: refused, now, cache: tokenCaches.get(p.name), laneOf });
    const over = ordersOver(S.items, now);   // an active order that is over (lib/inforce.mjs) binds nobody: with the ended ones
    const rows = Object.values(S.items).filter(i => KINDS.includes(i.kind)).reverse().sort((a, b) => (String(a.created) < String(b.created)) - (String(a.created) > String(b.created)))
      .map(i => { const row = rowOf(p, S, W, i, laneOf(i), over.get(i.id)?.why), force = IN_FORCE.includes(i.state) && !over.has(i.id); return { row, group: force ? 'force' : 'ended', lane: row.data.lane ?? null, cited: row.weight?.cited ?? 0, stood: force ? null : row.weight?.stood_days }; });
    const v = { S, ledger, notes: notes.sig, refused, W, rows }; kept.set(p.name, v); return v;
  }
  const aged = (x, now) => { if (!x.row.weight) return x.row; const age = ageOf(x.row.created, now); return { ...x.row, weight: { ...x.row.weight, age_days: age, stood_days: x.stood ?? age } }; };
  // the page's view as the query names it (pages/ledger.mjs recordsLoad): kind / group = comma lists (absent: all), age = 7 | 30 | old (under 7 d,
  // 7-30 d, over 30 d; a record with no age passes every one), lane, sort = new | cited, page and size (rows a table, at most PAGE: the page asks
// its sub-view cap); state = one exact state (the CLI-shaped filter)
  const GROUPS = ['force', 'ended'], AGES = ['7', '30', 'old'], PAGE = 100;
  const ageIn = (d, a) => (!a || d === null ? true : a === '7' ? d < 7 : a === '30' ? d >= 7 && d <= 30 : d > 30);
  function viewOf(url) {
    const q = k => url.searchParams.get(k), list = (k, all) => (q(k) === null ? all : q(k).split(',').filter(x => all.includes(x)));
    return { kinds: list('kind', KINDS), groups: list('group', GROUPS), state: q('state'), age: AGES.includes(q('age')) ? q('age') : '', lane: q('lane') ?? '', sort: q('sort') === 'cited' ? 'cited' : 'new', page: Math.max(0, Math.floor(Number(q('page')) || 0)), size: Math.min(PAGE, Math.max(1, Math.floor(Number(q('size')) || PAGE))) };
  }
  // records-speed S1: one page of the view (PAGE rows of each table: 1,536 rows of all homes were 478 KB live) and every count the page
  // shows over all rows - a chip's count passes every filter but its own (kind, group, lane), a table's passes them all
  async function records(p, url) {
    const v = viewOf(url), { rows } = await weighed(p), now = Date.now(), zero = () => ({ directive: 0, decision: 0 });
    const n = { kind: zero(), group: { force: 0, ended: 0 }, lane: {}, shown: zero() }, shown = { directive: [], decision: [] };
    for (const x of rows) {
      if (v.state && x.row.state !== v.state) continue;
      const kind = x.row.kind, k = v.kinds.includes(kind), g = v.groups.includes(x.group), a = ageIn(ageOf(x.row.created, now), v.age), l = !v.lane || x.lane === v.lane;
      if (g && a && l) n.kind[kind]++;
      if (k && a && l) n.group[x.group]++;
      if (x.lane) n.lane[x.lane] = (n.lane[x.lane] ?? 0) + (k && g && a ? 1 : 0);
      if (k && g && a && l) { n.shown[kind]++; shown[kind].push(x); }
    }
    const page = xs => (v.sort === 'cited' ? [...xs].sort((a, b) => b.cited - a.cited) : xs).slice(v.page * v.size, (v.page + 1) * v.size).map(x => aged(x, now));
    return { project: p.name, page: v.page, size: v.size, counts: n, directives: page(shown.directive), decisions: page(shown.decision) };
  }
  // the drawer's record: the whole of one directive or decision and its weight in full (who cites it, conflicts, violations)
  async function record(p, url) {
    const id = url.searchParams.get('id') ?? '', { S, W, rows } = await weighed(p), i = S.items[id];
    if (!i || !KINDS.includes(i.kind)) throw fail(404, `no directive or decision ${id} in ${p.name}`);
    const row = rows.find(x => x.row.id === id), { age_days, stood_days } = aged(row, Date.now()).weight;   // the GET's ages, as the row's
    return { project: p.name, record: { id: i.id, kind: i.kind, state: i.state, ...(row.row.over ? { over: row.row.over } : {}), by: i.by, created: i.created, updated: i.updated, data: { ...i.data, ...(row.lane ? { lane: row.lane } : {}) }, history: i.history, superseded_by: i.superseded_by ?? null, weight: { ...W[i.id], age_days, stood_days }, ...foreign(p, S, i.id) } };
  }
  return {
    routes: {
      'GET /api/records': ({ url }) => records(one(url), url),
      'GET /api/record': ({ url }) => record(one(url), url),
      'POST /api/directive/revoke': ({ data }) => { const p = cx.projectOf(data); return rec(p, { kind: 'directive', ev: 'revoke', id: String(data.id), by: 'dashboard', data: {} }); },
      'POST /api/decision/overrule': ({ data }) => { const p = cx.projectOf(data); return rec(p, { kind: 'decision', ev: 'overrule', id: String(data.id), by: 'dashboard', data: { text: str(data.text, 'Overrule text', 4000), ...(data.rework_lane ? { rework_lane: String(data.rework_lane) } : {}) } }); },
    },
  };
};
