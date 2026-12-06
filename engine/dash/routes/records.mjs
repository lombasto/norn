// The Records page's routes (PLAN-W9 3.4, stage D4): every directive and decision as a list row with its weight's counts (GET /api/records:
// recordweight.mjs over the ledger, the runs' notes and the scope refusals), one record whole when its drawer opens (GET /api/record: its
// data, history and weight in full; S10a), a directive's revoke and a decision's overrule (its rows' two buttons). The
// refusals are the core's (refusedOf: the Guard and Docs read them too, kept per change of the file). server.mjs loads it with every
// module of the folder. It imports neither server.mjs nor another route module. The prose renderer's keys are no part of the answer: the page
// reads them as ctx.prose (GET /api/prose, readable-text S7).
import { NID } from '../../lib/nid.mjs';
import { statA } from '../../lib/fsnap.mjs';
import { recordWeights } from '../../lib/recordweight.mjs';

export default cx => {
  const { one, stAsync, foreign, readA, tail, refusedOf, rec, str, fail } = cx;
  // the Records page: every directive and decision with its weight (recordweight.mjs: cited where, by whom, edits, conflicts, age,
  // recorded violations) over the ledger lines, the newest NOTES_MAX runs' notes (read once per file version) and the scope refusals
  const NOTES_MAX = 400, noteIds = new Map(), NOTE_IDS = new RegExp(`\\b${NID('(?:DIR|DEC)')}\\b`, 'g');   // path -> { m: mtime, text: the DIR / DEC ids it names, DIR-a-12 too (NID) }
  async function noteTexts(runs) {
    const xs = runs.filter(r => r.data?.notes).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, NOTES_MAX);
    return (await Promise.all(xs.map(async r => { const f = r.data.notes, m = (await statA(f))?.mtimeMs; if (!m) return null;
      let c = noteIds.get(f); if (!c || c.m !== m) { c = { m, text: ((await readA(f)).match(NOTE_IDS) || []).join(' ') }; noteIds.set(f, c); }
      return { run: r.id, lane: r.data.lane ?? null, path: f.replace(/\\/g, '/'), text: c.text }; }))).filter(Boolean);
  }
  // each project's record tokens by version (recordWeights' cache): a GET tokenises only the records changed since the last one
  const tokenCaches = new Map();
  async function weighed(p) {
    const S = await stAsync(p), all = Object.values(S.items);
    const [ledger, notes, refused] = await Promise.all([p.ledger ? tail(p.ledger, Infinity) : [], noteTexts(all.filter(i => i.kind === 'run')), refusedOf(p)]);
    if (!tokenCaches.has(p.name)) tokenCaches.set(p.name, new Map());
    return { S, all, W: recordWeights(S.items, { ledger, notes, refusals: refused, cache: tokenCaches.get(p.name) }) };
  }
  // S10a: a row is what the list shows and its chips, filters and counts read - 3 MB of history and data went to a page listing titles.
  // title: the text's (a decision: the question's, else the choice's) first line, at most TITLE chars; data: lane (lane filter, the row's
  // lane line), fyi (the FYI chip), via (a directive's "by"), made_under only when below the floor (its mark); weight: the counts the
  // weight cell shows (a zero left out) and the two ages (the age filter: a missing age passes it, so a 0 stays)
  const TITLE = 160, ROW_DATA = ['lane', 'fyi', 'via'];
  const titleOf = i => { const t = String((i.kind === 'directive' ? i.data?.text : i.data?.question ?? i.data?.choice) ?? '').split('\n').map(x => x.trim()).find(Boolean) ?? '';
    return t.length > TITLE ? t.slice(0, TITLE - 1) + '…' : t; };
  const counts = w => (w ? Object.fromEntries([['cited', w.cited.total], ['edits', w.edits], ['supersedes', w.supersedes.length], ['conflicts', w.conflicts.length], ['violations', w.violations.length]].filter(([, n]) => n)) : null);
  const rowOf = (p, S, W, i) => { const w = W[i.id], d = Object.fromEntries(ROW_DATA.filter(x => i.data?.[x]).map(x => [x, i.data[x]]));
    if (i.data?.made_under?.below_floor) d.made_under = i.data.made_under;
    return { id: i.id, kind: i.kind, state: i.state, by: i.by, created: i.created, title: titleOf(i), data: d, ...(i.superseded_by ? { superseded_by: i.superseded_by } : {}),
      weight: w ? { ...counts(w), age_days: w.age_days, stood_days: w.stood_days } : null, ...foreign(p, S, i.id) }; };
  async function records(p, url) {
    const kinds = ['decision', 'directive'], k = url.searchParams.get('kind'), s = url.searchParams.get('state'), { S, all, W } = await weighed(p);
    const items = all.filter(i => kinds.includes(i.kind) && (!k || i.kind === k) && (!s || i.state === s)).map(i => rowOf(p, S, W, i));
    return { project: p.name, decisions: items.filter(i => i.kind === 'decision'), directives: items.filter(i => i.kind === 'directive') };
  }
  // the drawer's record: the whole of one directive or decision and its weight in full (who cites it, conflicts, violations)
  async function record(p, url) {
    const id = url.searchParams.get('id') ?? '', { S, W } = await weighed(p), i = S.items[id];
    if (!i || !['decision', 'directive'].includes(i.kind)) throw fail(404, `no directive or decision ${id} in ${p.name}`);
    return { project: p.name, record: { id: i.id, kind: i.kind, state: i.state, by: i.by, created: i.created, updated: i.updated, data: i.data, history: i.history, superseded_by: i.superseded_by ?? null, weight: W[i.id], ...foreign(p, S, i.id) } };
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
