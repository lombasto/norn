// The Records page's routes (PLAN-W9 3.4, stage D4): every directive and decision with its weight (GET /api/records: recordweight.mjs
// over the ledger, the runs' notes and the scope refusals), a directive's revoke and a decision's overrule (its rows' two buttons). The
// refusals are the core's (refusedOf: the Guard and Docs read them too, kept per change of the file). server.mjs loads it with every
// module of the folder. It imports neither server.mjs nor another route module: the prose renderer's keys are the Inbox's (cx.use).
import { NID } from '../../lib/nid.mjs';
import { statA } from '../../lib/fsnap.mjs';
import { recordWeights } from '../../lib/recordweight.mjs';

export default cx => {
  const { one, stAsync, foreign, readA, tail, refusedOf, rec, str } = cx;
  // the Records page: every directive and decision with its weight (recordweight.mjs: cited where, by whom, edits, conflicts, age,
  // recorded violations) over the ledger lines, the newest NOTES_MAX runs' notes (read once per file version) and the scope refusals
  const NOTES_MAX = 400, noteIds = new Map(), NOTE_IDS = new RegExp(`\\b${NID('(?:DIR|DEC)')}\\b`, 'g');   // path -> { m: mtime, text: the DIR / DEC ids it names, DIR-a-12 too (NID) }
  async function noteTexts(runs) {
    const xs = runs.filter(r => r.data?.notes).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, NOTES_MAX);
    return (await Promise.all(xs.map(async r => { const f = r.data.notes, m = (await statA(f))?.mtimeMs; if (!m) return null;
      let c = noteIds.get(f); if (!c || c.m !== m) { c = { m, text: ((await readA(f)).match(NOTE_IDS) || []).join(' ') }; noteIds.set(f, c); }
      return { run: r.id, lane: r.data.lane ?? null, path: f.replace(/\\/g, '/'), text: c.text }; }))).filter(Boolean);
  }
  async function records(p, url) {
    const kinds = ['decision', 'directive'], k = url.searchParams.get('kind'), s = url.searchParams.get('state');
    const S = await stAsync(p), all = Object.values(S.items);
    const [ledger, notes, refused] = await Promise.all([p.ledger ? tail(p.ledger, Infinity) : [], noteTexts(all.filter(i => i.kind === 'run')), refusedOf(p)]);
    const W = recordWeights(S.items, { ledger, notes, refusals: refused });
    const items = all.filter(i => kinds.includes(i.kind) && (!k || i.kind === k) && (!s || i.state === s))
      .map(i => ({ id: i.id, kind: i.kind, state: i.state, by: i.by, created: i.created, updated: i.updated, data: i.data, history: i.history, superseded_by: i.superseded_by ?? null, weight: W[i.id], ...foreign(p, S, i.id) }));
    const prose = await cx.use('inbox').proseOf(p, items.map(i => ({ body: [i.data.text, i.data.question, i.data.choice, i.data.why].filter(Boolean).join('\n') })));
    return { project: p.name, decisions: items.filter(i => i.kind === 'decision'), directives: items.filter(i => i.kind === 'directive'), prose };
  }
  return {
    routes: {
      'GET /api/records': ({ url }) => records(one(url), url),
      'POST /api/directive/revoke': ({ data }) => { const p = cx.projectOf(data); return rec(p, { kind: 'directive', ev: 'revoke', id: String(data.id), by: 'dashboard', data: {} }); },
      'POST /api/decision/overrule': ({ data }) => { const p = cx.projectOf(data); return rec(p, { kind: 'decision', ev: 'overrule', id: String(data.id), by: 'dashboard', data: { text: str(data.text, 'Overrule text', 4000), ...(data.rework_lane ? { rework_lane: String(data.rework_lane) } : {}) } }); },
    },
  };
};
