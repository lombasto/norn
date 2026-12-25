// lane-outputs items 7, 9, 10a: every ruling a finished run's notes ask of the owner reaches the Inbox by code, whatever the run's exit
// (DONE, STOPPED, HANDOFF, no-result, crash, lost). The supervisor calls postRunAsks at its run's end; the tick's sweepAsks covers the
// runs no supervisor ended (lost, killed) and any end the supervisor's post missed. Each ask (laneout.mjs ownerAsks) becomes ONE
// question on the lane - the default the notes name as the recommended option ("No recommendation: <why>" as recommend_none, AS1), the
// notes file + section + line as its origin - and
// an ask already posted (same lane + same title, any state) is skipped, and so is one an OPEN question on the lane already asks from the
// same file, section and line, whatever its title (qsource.mjs openFromSource). This is a run's one path to the owner (a run may not
// file a question): an ask of an "Owner-only questions" section is posted owner_only, so no check-in rules it. applyRulings writes an answered ruling into the stage brief
// that needs it (brief-S<n>.md beside the notes), once (its Q id marks it). `norn asks scan` posts a lane's asks by hand.
// AS2 (RM-b-111): runAsks is the one selection - the files and the two skips - that postRunAsks posts and `norn done` judges (run.mjs doneAsks).
// AS4 (RM-b-122): unshaped / shapeWaits name a posted ruling with no options, the controller's to shape before the owner sees it.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, record, homeOf, laneHere, laneIdIn, gaveAway, RecordError } from './records.mjs';
import { ownerAsks, laneRuns } from './laneout.mjs';
import { openFromSource, pickOf } from './qsource.mjs';
import { fwd } from './config.mjs';
import { readText as read } from './harness/common.mjs';
import { endEv } from './runchain.mjs';

const mtimeOf = f => { try { return fs.statSync(f).mtimeMs; } catch { return null; } };
const listMd = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && /\.(?:md|markdown)$/i.test(e.name)).map(e => e.name); } catch { return []; } };
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '~' : s);
/** a run whose notes may ask the owner something: a lane's worker / audit / merge run (a check-in or a helper never) */
export const asksOf = r => r?.kind === 'run' && !!r.data?.lane && r.data.role !== 'helper' && r.data.kind !== 'checkin';

/** the brief files a run proposed that nothing launched: brief-*.md in its folder that no run took and no lane is named after */
export function unqueued(briefs, dir, items) {
  const runs = Object.values(items).filter(i => i.kind === 'run' && i.data?.brief), lanes = new Set(Object.values(items).filter(i => i.kind === 'lane').map(l => l.id.replace(/^L:(?:[^/]+\/)?/, '')));
  return briefs.filter(b => fs.existsSync(path.join(dir, b)) && !lanes.has(b.replace(/^brief-|\.md$/gi, '')) && !runs.some(r => path.basename(String(r.data.brief)).toLowerCase() === b.toLowerCase()));
}

// AS3 (RM-b-111): a stopped run's question names its pick at the source - the option its notes' STOPPED section or its end.why names
// ("I would take `resume`", pickOf), else the engine's default, this: no recommendation, its why said (never a star guessed from wording)
const STOP_OPTS = [{ key: 'resume', text: 'Resume the lane: a run continues from its notes with your ruling' }, { key: 'accept', text: 'Accept where it stopped: nothing more on this lane' }];
const STOP_NO_PICK = 'the run named neither resume nor accept; whether the lane goes on is a ruling on what it stopped on';
const stopPick = (a, r) => { const k = pickOf(`${a.text} ${r.end?.why ?? ''}`, STOP_OPTS.map(o => o.key));
  return k ? { recommend: { key: k, why: 'the run names it', from: 'source' } } : { recommend_none: STOP_NO_PICK }; };
/** a ruling ask's options as the launcher posts them: its own list, else the default the notes name (rec) and its alternatives; the done gate reads the same */
export const rulingOpts = a => (a.options?.length ? a.options : a.default ? [{ key: 'default', text: a.default, rec: true }, ...a.alts.map((t, i) => ({ key: `alt${i + 1}`, text: t }))] : []);
/**
 * askEntries(run, items, { files }) -> [{ data, a, opts, name }] for every ask in the run's notes folder's Markdown files that the run
 * wrote (changed since its start; NOTES / MERGE-NOTES always): data = the question create data, a = the ask as ownerAsks parsed it, opts
 * its options (rulingOpts), name = the file's name. files = { name: text } (tests), else read from the folder.
 */
function askEntries(r, items, { dir = null, files = null } = {}) {
  const lane = r.data.lane, d = dir ?? (r.data.notes ? path.dirname(r.data.notes) : null);
  if (!d) return [];
  const since = Date.parse(r.created ?? '') - 60e3;
  const texts = files ?? Object.fromEntries(listMd(d).filter(n => /^(?:MERGE-)?NOTES/i.test(n) || !(mtimeOf(path.join(d, n)) < since)).map(n => [n, read(path.join(d, n))]).filter(([, t]) => t !== null));
  const outcome = endEv(r)?.ev === 'end' ? r.end?.outcome ?? 'ended' : endEv(r)?.ev ?? 'ended', out = [];
  for (const [name, text] of Object.entries(texts)) {
    const file = fwd(path.join(d, name));
    for (const a of ownerAsks(text)) {
      const at = `${name}#${a.section} (line ${a.line})`, origin = { file, section: cut(a.section, 200), line: a.line };
      const body = `${a.text}\n\nAsked in ${at}, written by ${r.id} (${outcome}).`;
      if (a.kind === 'not-queued') {
        const left = unqueued(a.briefs, d, items);
        if (!left.length) continue;
        out.push({ a, name, data: { title: cut(`${lane}: queue which of the briefs it proposed? (not queued)`, 120), lane, body, origin, source: `${r.id} ${name}:${a.line}`, blocks: [], ask: { run: r.id, kind: a.kind, briefs: left },
          options: [...left.map((b, i) => ({ key: `q${i + 1}`, text: `Queue ${b}${i === 0 ? ' (ranked first)' : ''}` })), { key: 'none', text: 'Queue none of them now' }],
          recommend: { key: 'q1', why: 'the notes rank the briefs; the first is first', from: 'source' } } });
        continue;
      }
      if (a.kind === 'stopped') {
        out.push({ a, name, data: { title: cut(`${lane}: stopped - ${a.text}`, 120), lane, body, origin, source: `${r.id} ${name}:${a.line}`, blocks: [], ask: { run: r.id, kind: a.kind },
          options: STOP_OPTS, ...stopPick(a, r) } });
        continue;
      }
      const stageBrief = /^brief-/i.test(name) ? file : a.stage && fs.existsSync(path.join(d, `brief-${a.stage}.md`)) ? fwd(path.join(d, `brief-${a.stage}.md`)) : null;
      const opts = rulingOpts(a), rec = opts.find(o => o.rec);
      out.push({ a, opts, name, data: { title: cut(`${lane}: ${a.words}`, 120), lane, body, origin, source: `${r.id} ${name}:${a.line}`, blocks: [], ask: { run: r.id, kind: a.kind },
        options: opts.map(o => ({ key: o.key, text: cut(o.text, 600) })), ...(rec ? { recommend: { key: rec.key, why: 'the default the notes name', from: 'source' } } : {}), ...(a.no_rec ? { recommend_none: a.no_rec } : {}),
        ...(stageBrief ? { brief: stageBrief } : {}), ...(a.owner_only ? { owner_only: true } : {}) } });
    }
  }
  return out;
}
/** questionsFor(run, items, { files, dir }) -> the question create data of every ask the run's files make (askEntries) */
export const questionsFor = (r, items, o = {}) => askEntries(r, items, o).map(e => e.data);

// AS4 (RM-b-122): a run's ruling posted with no options (a stopped, crashed or older run: `norn done` refuses one) would reach the owner
// as a bare text box. It is the controller's to shape (options + pick, `norn rec reply`), rule or withdraw: "unshaped", derived, no key.
// The Inbox leaves it out (its list and its count) until a reply gives it options, or for UNSHAPED_MAX_MS at most: never hidden for good.
// A question posted with no options on purpose has no ask.run and is the owner's as before.
export const UNSHAPED_MAX_MS = 24 * 3600e3;
export const UNSHAPED_WORDS = `nobody gave this question options in ${UNSHAPED_MAX_MS / 3600e3} h`;
export const unshaped = q => q?.state === 'open' && q.data?.ask?.kind === 'ruling' && !!q.data.ask.run && !q.data.options?.length;
/** an unshaped question not yet UNSHAPED_MAX_MS old: not the owner's yet (the Inbox's open rows, a lane's "Waits for you") */
export const shapeWaits = (q, now = Date.now()) => unshaped(q) && now - Date.parse(q.created) < UNSHAPED_MAX_MS;

// the words of a title, for "already asked": a hand-posted "Ruling 1 (UI S1): where does the Landed list live?" holds most of the
// ask's words ("S1: where the landed list lives") in other order
const words = s => new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !/^\d$/.test(w)).map(w => w.replace(/(?<=..)s$/, '')));
/** has the lane asked this already? the same title, or a title holding 60 % of the ask's words (the "<lane>: " prefix is no words:
 *  "view3d-wgpu-plan: Which route?" holds "wgpu" for "The wgpu layer?" only through the lane name) */
export function askedAlready(titles, title, lane) {
  const own = t => (String(t).startsWith(`${lane}: `) ? String(t).slice(lane.length + 2) : String(t)), w = words(own(title));
  return titles.some(t => { if (t === title) return true; const h = words(own(t)); return w.size >= 3 && [...w].filter(x => h.has(x)).length / w.size >= 0.6; });
}
// one note under two homes' folders: a lane this home took over came with its notes
const sameNote = (a, b) => !!a?.file && path.basename(a.file) === path.basename(b.file) && a.section === b.section && a.line === b.line;
/** runAsks(items, id, { files, dir, home }) -> the asks run `id` posts now (askEntries): an ask the lane already asked (any state; or one this run asks twice), or holds open from the same file + section + line,
 *  skipped; so is one another home asked on its lane of that name (home: homeOf's) before it gave the lane to this one, or from the same line of the same note, never one that only reads like it */
export function runAsks(items, id, { files = null, dir = null, home = null } = {}) {
  const r = items[id], lane = r?.data?.lane, laneOf = q => laneHere(q, home, items), rec = l => items[laneIdIn(l, home?.id)];
  if (!asksOf(r)) return [];
  const qs = Object.values(items).filter(q => q.kind === 'question' && q.data?.lane === lane), mine = [];
  return askEntries(r, items, { files, dir }).filter(({ data }) => {
    const asked = [...qs.filter(q => laneOf(q) === lane || gaveAway(rec(laneOf(q)), rec(lane)) || sameNote(q.data.origin, data.origin)).map(q => q.data.title), ...mine];
    return !(askedAlready(asked, data.title, lane) || openFromSource(items, lane, data.origin, { line: true, laneOf }).length) && mine.push(data.title);
  });
}
/** post the asks of run `id` (runAsks: one question each) -> [{ id, title }] */
export function postRunAsks(state, id, { by = 'launcher', views = {}, dry = false, files = null, dir = null } = {}) {
  const out = [];
  for (const { data } of runAsks(loadState(state).items, id, { files, dir, home: homeOf(state) })) {
    if (dry) { out.push({ id: null, title: data.title }); continue; }
    try { const e = record(state, { kind: 'question', ev: 'create', by, data }, { views }); out.push({ id: e.id, title: data.title }); }
    catch (e) { if (!(e instanceof RecordError)) throw e; out.push({ id: null, title: data.title, refused: e.message }); }
  }
  return out;
}

// the sweep's mark: the first sweep starts the clock (runs that ended before this module existed are posted by `norn asks scan`, not
// all at once), then each ended run is read once
const sweptFile = state => path.join(state, 'asks', 'swept.json');
/** the tick: every lane run that ended since the mark and was not swept yet -> postRunAsks; returns [{ run, posted }] */
export function sweepAsks(state, { now = Date.now(), views = {} } = {}) {
  const f = sweptFile(state);
  let m = null; try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { m = null; }
  const save = v => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  if (!m?.since) { save({ since: new Date(Math.floor(now / 1000) * 1000).toISOString(), done: [] }); return []; }   // records keep whole seconds
  const since = Date.parse(m.since), done = new Set(m.done || []), out = [];
  const ended = Object.values(loadState(state).items).filter(r => asksOf(r) && !done.has(r.id)).map(r => [r, endEv(r)]).filter(([, e]) => e && Date.parse(e.ts) >= since);
  for (const [r] of ended) { const posted = postRunAsks(state, r.id, { by: 'checkin', views }); done.add(r.id); if (posted.length) out.push({ run: r.id, posted }); }
  if (ended.length) save({ since: m.since, done: [...done] });
  return out;
}

/** the ruling of an answered question in words: the chosen option's text, else the owner's text */
const rulingText = q => { const a = q.answer ?? {}, o = (q.data.options || []).find(x => x.key === a.choice); return o ? `(${o.key}) ${o.text}` : a.text ?? a.choice ?? '?'; };
/** an answered ask that names a stage brief: its ruling appended to the brief once ("Owner ruling (Q-n)") -> [{ q, brief }] */
export function applyRulings(state) {
  const out = [];
  for (const q of Object.values(loadState(state).items).filter(i => i.kind === 'question' && i.data?.ask && i.data.brief && ['answered', 'applied'].includes(i.state))) {
    const t = read(q.data.brief);
    if (t === null || t.includes(`Owner ruling (${q.id})`)) continue;
    const who = q.history?.findLast(h => h.ev === 'answer');
    fs.appendFileSync(q.data.brief, `${t.endsWith('\n') ? '' : '\n'}\n## Owner ruling (${q.id})\n${q.data.title}\n\n${rulingText(q)}\n\n(answered ${who?.ts ?? '?'} by ${who?.by ?? '?'}; this overrides the default above)\n`);
    out.push({ q: q.id, brief: q.data.brief });
  }
  return out;
}

/** `norn asks scan`: the asks of a lane's runs (newest first) or of one run -> [{ run, posted }] */
export function scanAsks(state, { lane = null, run = null, dry = false, by = 'checkin' } = {}) {
  const items = loadState(state).items, rs = run ? [items[run]].filter(Boolean) : laneRuns(lane, items).filter(r => endEv(r));
  return rs.map(r => ({ run: r.id, posted: postRunAsks(state, r.id, { by, dry }) })).filter(x => x.posted.length);
}
