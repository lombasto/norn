// The Dwarves page's routes (DWARVES S4, 3.1-3.2; a W9 module): GET /api/dwarves - the crew (machine-wide: crew.mjs's store) with
// each dwarf's working / free, G, AVG and $ for 7 days, the box scores (runstats.mjs over every project's ended worker runs: one row per
// dwarf and one per config, each + stat with its words and gate), the retired hall, and with &dwarf=<id> its dossier (the config of its
// last run, the 4 numbers, Career: places and runs newest first, capped by &limit; S5 Memory: its lessons with where / from / by / at, the
// history counts, the snapshot Restore brings back; S5b: each lesson's fault kind and, tied to one, its since line - lessons.mjs sinceLesson
// over the dwarf's run rows; S4b: the owner's config - role limit, model / effort override, prompt additions - and Restore's target). The GET reads every project (a career spans them); dwarves-speed S1: from memory - the run rows and box scores
// kept until what they read changes, the refusals followed by offset (the core's refusedOf), the crew folded once per change of its store.
// POST /api/dwarves/act { project, id, do: pin | unpin | retire | recall | reroll | pick | back | config | config-restore | fork | reset | restore |
// accept | reject | promote | drop | lesson-restore | edit, lane?, why?, pick?, roles? model? effort? prompt? (config: the whole config), n? (a lesson),
// doc? (promote), text? where? fault? (edit) } and POST /api/dwarves/undo { project, dec }:
// crew.mjs crewActAsync - the crew events and a DEC by the dashboard on that project's records.
// server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import { crewState, crewActAsync, projectOf, CrewError, LOOK_LAYERS, DWARF_ROLES } from '../../lib/crew.mjs';
import { EFFORT_ORDER } from '../../lib/floor.mjs';
import { loadedLessons, openSnapshot, lessonRef, sinceLesson, FAULT_KINDS, MEMORY_CAP } from '../../lib/lessons.mjs';
import { readEventsAsync, crewFile, homeOf, homeOfId } from '../../lib/records.mjs';
import { mergeRoundsOf } from '../../lib/deliverables.mjs';
import { runRows, groupStats, statWords, STATS, ENDED } from '../../lib/runstats.mjs';
import { SUB_CAP } from '../subviews.mjs';

const WEEK = 7 * 86400e3, LOOK_WAYS = ['reroll', 'pick', 'back'];
// a lesson button's do -> its ruling (lessons.mjs LESSON_VERBS; 'restore' alone is the memory's snapshot)
const LESSON_DO = { accept: 'accept', reject: 'reject', promote: 'promote', drop: 'drop', 'lesson-restore': 'restore', edit: 'edit' };
const FAULT_WORDS = Object.fromEntries(Object.entries(FAULT_KINDS).map(([k, f]) => [k, f.words]));
// the Memory sub-view's data: the lessons a person rules or restores (rejected, dropped and landed ones are counts), the counts, the snapshot;
// rows: the dwarf's run rows (a fault-tied lesson's since line), faults: the fault kinds and their words (Edit's choices)
const SHOWN = ['pending', 'accepted', 'promoted', 'archived'];
const memoryView = (d, rows) => { const m = d.memory, snap = openSnapshot(m);
  return { lessons: m.lessons.filter(l => SHOWN.includes(l.state)).map(l => ({ n: l.n, ref: lessonRef(d.id, l.n), text: l.text, where: l.where, fault: l.fault, from: l.from, of: l.of, by: l.by, at: l.at, state: l.state, why: l.why, doc: l.doc,
    since: l.state === 'pending' ? null : sinceLesson(l, rows) })),
    counts: m.counts, loaded: loadedLessons(m).length, cap: MEMORY_CAP, snapshot: snap ? { at: snap.at, n: snap.ns.length } : null, faults: FAULT_WORDS }; };
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const str = v => (v === undefined || v === null ? undefined : String(v).slice(0, 600));   // an Edit field the body leaves out stays as it is
// the Config form's parts (crew.mjs configFrom checks them); a prompt is cut far past its 400 limit, so the refusal counts what was sent
const configOf = d => ({ roles: Array.isArray(d.roles) ? d.roles.slice(0, 8).map(r => String(r).slice(0, 40)) : str(d.roles), model: str(d.model), effort: str(d.effort),
  prompt: d.prompt === undefined || d.prompt === null ? undefined : String(d.prompt).slice(0, 4000) });
// a + stat as the page shows it: the index, its range and verdict, whether the gate lets it show, and its words (statWords: the CLI's)
const slimStat = x => ({ index: x.index, range: x.range, verdict: x.verdict, shown: x.shown, runs: x.runs, ...(x.too_few ? { too_few: x.too_few } : {}), words: statWords(x) });
const slimGroup = g => ({ group: g.group, G: g.G, avg: g.avg, rw: g.rw, q: g.q, crash: g.crash, stopped: g.stopped, lost: g.lost,
  stats: Object.fromEntries(Object.entries(g.stats).map(([k, x]) => [k, slimStat(x)])) });

/** the box builds (dwarves-speed.test: a repeat GET makes none) */
export const dwarvesBuilds = { n: 0 };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export default cx => {
  const { fail, pick, stAsync, refusedOf } = cx;
  // dwarves-speed S1 (RM-b-82): the run rows and both box tables were built on every GET (runstats over every project's runs: 300 ms+
  // live, 1-1.5 s on a busy dashboard) and each project's refusals read whole. Now each GET reads the folds (the store's: a new object
  // after any append) and the refusal lists (refusedOf: followed by offset, the same array until the file grows); all the same, the kept
  // answer parts are used as they are. A moved fold is walked again for the running dwarves and the lanes, and the box is built again
  // only when its own inputs moved: an ended run's events or its dwarf's name (a crew rename: the fold's dwarf_name), a run's redo link,
  // a question a run asked, a merge, a refusal list. The refresher's step does the same between GETs once the page was asked
  // (o.dwarvesWantMs, 15 min), so a GET mostly finds it built.
  let kept = { ins: [], v: null }, box = { sig: null, refused: [], v: null }, asked = 0;
  // every project's runs, questions, merged rounds (deliverables.jsonl, a log of its own) and refusals (runstats' src), the running dwarves and the lanes a pin can name: this home's
  // (a pin reserves runs this machine starts; of another home's lanes, whose records stand here too, it starts none)
  async function gather() {
    const ps = cx.projects, ins = (await Promise.all(ps.map(async p => { const got = await Promise.all([stAsync(p), refusedOf(p)]); return [...got, mergeRoundsOf(p.state)]; }))).flat();
    if (same(ins, kept.ins)) return kept.v;
    const got = { runs: [], questions: [], merged: [] }, busy = {}, lanes = [], sig = [], refused = ins.filter((_, i) => i % 3 === 1);
    ps.forEach((p, n) => { const pre = projectOf(p.state), h = homeOf(p.state);
      for (const x of ins[3 * n + 2]) if (x.merged_at) for (const run of x.runs) { got.merged.push({ project: p.name, run }); sig.push(`${p.name}|${run}+`); }
      for (const i of Object.values(ins[3 * n].items)) {
        if (i.kind === 'run') { got.runs.push([p, i]); if (i.state === 'running' && i.data?.dwarf) busy[i.data.dwarf] = { run: i.id, project: p.name, lane: i.data.lane ?? null };
          if (ENDED.includes(i.state)) sig.push(`${p.name}|${i.id}|${i.state}|${i.history?.length}|${i.data?.dwarf_name}`); else if (i.data?.redo_of) sig.push(`${p.name}|${i.id}>${i.data.redo_of}`); }
        else if (i.kind === 'question') { got.questions.push([p, i]); if (i.data?.ask?.run) sig.push(`${p.name}|${i.id}?`); }
        else if (i.kind === 'lane' && i.state !== 'archived' && (!h || homeOfId(i.id, h.bare_home) === h.id)) lanes.push(`${pre}/${i.data?.name ?? i.id.replace(/^L:/, '')}`);
      }
    });
    const s = sig.join('\n');
    if (s !== box.sig || !same(refused, box.refused)) {
      const own = ([p, i]) => ({ ...i, project: p.name }), rows = runRows({ runs: got.runs.map(own), questions: got.questions.map(own), merged: got.merged,
        refusals: ps.flatMap((p, n) => refused[n].map(r => ({ ...r, project: p.name }))) }), mine = new Map();
      for (const r of [...rows].sort((a, b) => String(b.at).localeCompare(String(a.at)))) { if (!mine.has(r.dwarf_id)) mine.set(r.dwarf_id, []); mine.get(r.dwarf_id).push(r); }
      dwarvesBuilds.n++;
      box = { sig: s, refused, v: { rows, mine, dwarves: groupStats(rows, 'dwarf').groups.map(slimGroup), configs: groupStats(rows, 'config').groups.map(slimGroup) } };
    }
    kept = { ins, v: { ...box.v, busy, lanes: lanes.sort() } };
    return kept.v;
  }
  // the crew once per change of its store (the store's events: one shared array until an append)
  const crews = new WeakMap(), crewOf = es => { let c = crews.get(es); if (!c) crews.set(es, c = crewState(es)); return c; };
  async function view(url) {
    asked = Date.now();
    const p0 = pick(url, { all: true })[0], { rows, mine: byDwarf, dwarves, configs, busy, lanes } = await gather(), st = crewOf(await readEventsAsync(crewFile(p0.state)));
    const want = url.searchParams.get('dwarf'), lim = Number(url.searchParams.get('limit')), limit = Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP;
    if (want && !st.dwarves[want]) throw fail(404, `no dwarf ${want} in the crew`);
    const since = Date.now() - WEEK, all = Object.values(st.dwarves).sort((a, b) => a.order - b.order);
    const mineOf = id => byDwarf.get(id) ?? [];
    // no_cost7: the week's runs the $ leaves out (one nudged or handed off without a figure, any run of an agent CLI that records none); when that is all of them the $ is not known
    const card = d => { const mine = mineOf(d.id), week = mine.filter(r => Date.parse(r.at) >= since), none = week.filter(r => r.usd === null).length;
      return { id: d.id, name: d.name, state: d.state, look: d.look?.config ?? null, pins: d.pins, hired: d.hired, ...(d.retired ? { retired: d.retired, why: d.why } : {}),
        busy: busy[d.id] ?? null, G: mine.length, avg: mine.length ? mine.filter(r => r.landed).length / mine.length : null, usd7: none && none === week.length ? null : sum(week, r => r.usd ?? 0), no_cost7: none }; };
    // the dwarf rows by name (runstats groups by the name a run shows); a run before the crew joins the crew's runs but is no row
    const ids = new Map(all.map(d => [d.name, d.id]));
    const dwarfRows = dwarves.filter(g => ids.has(g.group)).map(g => ({ ...g, id: ids.get(g.group) }));
    const last = d => mineOf(d.id)[0] ?? null, active = all.filter(d => d.state === 'active');
    const box = { labels: STATS.map(s => [s.key, s.label]), dwarves: dwarfRows, configs,
      one_config: new Set(active.map(last).filter(Boolean).map(r => r.config)).size === 1, runs: rows.length };
    const dossier = want ? (() => { const d = st.dwarves[want], mine = mineOf(want), r0 = mine[0], own = dwarfRows.find(g => g.id === want) ?? null;
      const places = new Map(); for (const r of mine) { const k = `${r.project}\u0000${r.lane}`; places.set(k, (places.get(k) || 0) + 1); }
      const best = own ? Object.entries(own.stats).filter(([, x]) => x.shown).sort(([, a], [, b]) => b.runs - a.runs)[0] : null;
      return { ...card(d), prev_look: !!d.prev_look, of: d.of ? { id: d.of, name: st.dwarves[d.of]?.name ?? d.of } : null, memory: memoryView(d, mine), lanes, layers: LOOK_LAYERS, config: r0 ? { role: r0.role, model: r0.model, effort: r0.effort } : null,
        owner_config: d.config, config_back: !!d.prev_config, config_roles: DWARF_ROLES, config_efforts: EFFORT_ORDER,
        numbers: { runs: mine.length, landed: mine.filter(r => r.landed).length, best: best ? { label: STATS.find(s => s.key === best[0]).label, index: Math.round(best[1].index), n: best[1].runs } : null },
        career: { places: [...places].map(([k, n]) => { const [project, lane] = k.split('\u0000'); return { project, lane, n }; }).sort((a, b) => b.n - a.n),
          rows: mine.slice(0, limit).map(r => ({ id: r.id, project: r.project, lane: r.lane, stage: r.stage, outcome: r.outcome, usd: r.usd, landed: r.landed, at: r.at })), n: mine.length },
        box: own }; })() : null;
    return { at: new Date().toISOString(), project: p0.name, limit, crew: active.map(card), retired: all.filter(d => d.state === 'retired').sort((a, b) => String(b.retired).localeCompare(String(a.retired))).map(card), box, dossier };
  }
  // an act through the crew store; its DEC on the asking project's records (cx.rec: the dashboard's writer)
  const crewDo = (p, req) => crewActAsync(p.state, { ...req, by: 'dashboard' }, { rec: ev => cx.rec(p, ev) }).catch(e => { if (e instanceof CrewError) throw fail(409, e.message); throw e; });
  async function act(data) {
    const p = cx.projectOf(data), how = String(data.do ?? ''), look = LOOK_WAYS.includes(how), verb = Object.hasOwn(LESSON_DO, how) ? LESSON_DO[how] : null;
    const cfg = how === 'config' || how === 'config-restore';
    const req = { act: look ? 'look' : verb ? 'lesson' : cfg ? 'config' : how, id: String(data.id ?? ''), lane: data.lane ? String(data.lane) : undefined, why: data.why ? String(data.why).slice(0, 600) : undefined,
      how: look ? { [how]: how === 'pick' ? String(data.pick ?? '') : true } : undefined,
      lesson: verb ? { verb, n: Number(data.n), why: data.why ? String(data.why).slice(0, 600) : undefined, doc: data.doc ? String(data.doc).slice(0, 400) : undefined,
        ...(verb === 'edit' ? { text: str(data.text), where: str(data.where), fault: str(data.fault) } : {}) } : undefined,
      ...(how === 'config' ? { config: configOf(data) } : how === 'config-restore' ? { restore: true } : {}) };
    if (req.act === 'pin' && !(await gather()).lanes.includes(req.lane)) throw fail(409, `no open lane ${JSON.stringify(req.lane ?? '')} on this machine`);
    return crewDo(p, req);
  }
  return {
    routes: {
      'GET /api/dwarves': Object.assign(({ url }) => view(url), { every: true }),   // the crew, the box scores, the retired, a dossier
      'POST /api/dwarves/act': ({ data }) => act(data),
      'POST /api/dwarves/undo': ({ data }) => crewDo(cx.projectOf(data), { undo: String(data.dec ?? '') }),
    },
    refresh: p => { if (p === cx.projects[0] && Date.now() - asked < (cx.o.dwarvesWantMs ?? 900000)) return gather(); },   // a moved input built between two GETs
  };
};
