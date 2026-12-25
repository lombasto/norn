// `norn rec` command handlers (records ledger CLI).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { qShown } from '../../lib/qshown.mjs';
import { record, refreshViews, loadState, loadShared, kindOfId, kindNamed, KINDS, RecordError, pickRefusal, laneId, laneHere, homeOf, SEEN_MIN, isoSec } from '../../lib/records.mjs';
import { NID } from '../../lib/nid.mjs';
import { unanswered } from '../../lib/qthread.mjs';
import { writeQueueView } from '../../lib/runs.mjs';
import { RunError } from '../../lib/runerrors.mjs';
import { order, OWNER_WROTE, title } from '../../lib/mcp.mjs';
import { projectHome } from '../../lib/monorepo.mjs';
import { renderCv, writeCvView } from '../../lib/cv.mjs';
import { fail } from '../../lib/clierr.mjs';
import { pathsWarning } from '../../lib/declinks.mjs';
import { slopHolds, slopChecks } from '../../lib/slop/host.mjs';
import { writeWaiverFile, WAIVER_FILE } from '../../lib/slop/waivers.mjs';
import { dupOf, dupMessage } from '../../lib/dupdirs.mjs';
import { picsSaid, showRoots } from '../../lib/chatact.mjs';
import { sourceQuestion, SourceError, sourceOf, openFromSource } from '../../lib/qsource.mjs';
import { Usage, shapeUsage, csv, repoCsv, drop, warnViews, openItem, linkItem, machineOf, cvOf, fillIfQueued, where } from './shared.mjs';

const USAGE = {
  'add question': 'norn rec add question --lane L --title T [--body TEXT | --body-file F] [--from-source "<file>#<section>"] [--option "key|text|cost"]... [--recommend "key|why" | --no-recommend "<why>"] [--class i..v] [--blocks a,b] [--source S] [--owner-only] [--new]    (list every real alternative - 3-4 where they exist; never trim to two, never pad with a fake one. Two or more options need --recommend (the one you would take) or --no-recommend; a --from-source section that marks one needs neither. --from-source copies every alternative the section lists, verbatim, and records the file + section; an --option next to it is marked "added by <you>". exit 3 = the lane has an open question from the same file + section: supersede that one, or --new to post it anyway)',
  'add decision': 'norn rec add decision --lane L --question Q --choice C --why W [--cost C] [--source S] [--answers Q-n --owner-words "<owner words, verbatim>" [--reply T] | --not-an-answer] [--notify] [--on-runs RUN-1,RUN-2] [--paths a/b.mjs,c] [--approach-review RM-n]    (exit 3 = an owner pick on a lane with an open Q: name it with --answers, or --not-an-answer; --reply T = your reply in the thread of that Q, written before the answer in the same act)',
  'add directive': 'norn rec add directive --text T --via dashboard|talk|chat [--scope a,b] [--paths a/b.mjs,c] [--expires UTC] [--new]    (owner contexts only; exit 3 = it restates an active DIR: supersede that one, or --new to create anyway)',
  'add waiver': 'norn rec add waiver --rule K2 --scope <fingerprint | path glob> --why W [--until ISO] [--q Q-n]    (owner / controller: a slop finding that may stay; a check-in only with --q, the answered Q whose ruling is the waiver)',
  'add lane': 'norn rec add lane --name N [--worktree W] [--notes F] [--branch B] [--brief-dir D] [--stage STAGE] [--executor-hint E] [--item RM-n (links lane:N to the roadmap item)]',
  answer: 'norn rec answer Q-n --text "<owner words>" --via dashboard|chat [--choice key]  |  norn rec answer Q-n --from DEC-m (the owner words the DEC recorded; + apply)  |  norn rec answer --each "Q-50=a,Q-51=b" --text "<owner words>" --via chat',
  say: 'norn rec say Q-n --text "<owner words>" --via dashboard|chat    (the owner message on an open Q: the Q stays open, the controller replies in its thread)',
  reply: 'norn rec reply Q-n --text T [--option "key|text|cost"]... [--recommend "key|why"] [--propose "key|ruling"]    (the controller in the thread of a Q: --option revises the whole option list, --propose = a ruling from the owner words the owner confirms with one tap; key may be empty. On an answered / applied Q: --text only, the closing note)',
  seen: 'norn rec seen Q-n [--seq N]    (the controller / a check-in, FIRST when it takes an owner message in a thread: marks the newest waiting message (or #N) seen - the Inbox says who saw it; while the mark is fresh, policy.inbox.seen_min (10 min), a reply by another writer is refused with exit 5; your reply ends it)',
  apply: 'norn rec apply Q-n --refs DEC-n,RUN-n',
  'not-an-answer': 'norn rec not-an-answer DEC-m --q Q-n [--why W]    (the DEC is not the answer to Q-n: the digest / Inbox stop pointing at it)',
  supersede: 'norn rec supersede ID --by ID --why W',
  withdraw: 'norn rec withdraw Q-n [--why W]',
  reopen: 'norn rec reopen Q-n',
  overrule: 'norn rec overrule DEC-n --text T [--rework-lane L]',
  done: 'norn rec done DIR-n --refs X,Y | norn rec done L:name',
  revoke: 'norn rec revoke DIR-n',
  park: 'norn rec park L:name --why W [--q Q-n]',
  unpark: 'norn rec unpark L:name',
  archive: 'norn rec archive L:name',
  unarchive: 'norn rec unarchive L:name',
  list: 'norn rec list [--open] [--kind Q|DEC|DIR|L|RUN] [--lane x] [--json]',
  show: 'norn rec show ID [--json] [--full]    (a long id list prints as its first ids + a count; --full prints all)',
  views: 'norn rec views',
};

const COMMON = ['state', 'project', 'as'];

const FLAGS = {
  'add question': ['lane', 'title', 'body', 'body-file', 'from-source', 'option*', 'recommend', 'no-recommend', 'class', 'blocks', 'source', 'owner-only!', 'new!'],
  'add decision': ['lane', 'question', 'choice', 'why', 'cost', 'source', 'answers', 'owner-words', 'reply', 'not-an-answer!', 'notify!', 'on-runs', 'paths', 'approach-review'],
  'add directive': ['text', 'via', 'scope', 'paths', 'expires', 'new!'],
  'add waiver': ['rule', 'scope', 'why', 'until', 'q'],
  'add lane': ['name', 'worktree', 'notes', 'branch', 'brief-dir', 'stage', 'executor-hint', 'item'],
  answer: ['text', 'via', 'choice', 'each', 'from'], say: ['text', 'via'], reply: ['text', 'option*', 'recommend', 'propose'], seen: ['seq'], apply: ['refs'], 'not-an-answer': ['q', 'why'], supersede: ['by', 'why'], withdraw: ['why'], reopen: [],
  overrule: ['text', 'rework-lane'], done: ['refs'], revoke: [], park: ['why', 'q'], unpark: [], archive: [], unarchive: [],
  list: ['open!', 'kind', 'lane', 'json!'], show: ['json!', 'full!'], views: [],
};

export const ALL_USAGE = 'usage: norn rec <add question|add decision|add directive|add lane|add waiver|answer|say|reply|seen|apply|not-an-answer|supersede|withdraw|reopen|overrule|done|revoke|park|unpark|archive|unarchive|list|show|views> ...';

// META-UX-BUILD S7: `rec show` without --full - a long id list (a Fix all directive holds hundreds) = its first ids + a count, a long
// text = its head + a count; a check-in reads what the record is, never the whole list
const SHOW_IDS = 5, SHOW_CHARS = 400;

function shortData(d) {
  const one = v => (Array.isArray(v) && v.length > SHOW_IDS * 2 ? [...v.slice(0, SHOW_IDS).map(one), `+${v.length - SHOW_IDS} more (--full prints all)`]
    : typeof v === 'string' && v.length > SHOW_CHARS ? `${v.slice(0, SHOW_CHARS)}... (+${v.length - SHOW_CHARS} chars, --full prints all)`
      : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(x)])) : v);
  return one(d);
}

function parse(cmd, argv) {
  const spec = [...FLAGS[cmd], ...COMMON];
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const name = a.slice(2), s = spec.find(f => f.replace(/[*!]$/, '') === name);
    if (!s) throw new Usage(`unknown flag --${name}`, cmd);
    if (s.endsWith('!')) { flags[name] = true; continue; }
    if (i + 1 >= argv.length) throw new Usage(`--${name} needs a value`, cmd);
    const v = argv[++i];
    if (s.endsWith('*')) (flags[name] ||= []).push(v); else flags[name] = v;
  }
  return { flags, pos };
}

const optionsOf = (f, cmd) => (f.option || []).map(o => {
  const [key, text, cost = ''] = o.split('|');
  if (!key || text === undefined) throw new Usage(`--option must be "key|text|cost" (got ${JSON.stringify(o)})`, cmd);
  return { key: key.trim(), text: text.trim(), cost: cost.trim() };
});

const recommendOf = (f, cmd, by) => {
  if (f.recommend === undefined) return undefined;
  const i = f.recommend.indexOf('|');
  if (i < 1) throw new Usage('--recommend must be "key|why"', cmd);
  return { key: f.recommend.slice(0, i).trim(), why: f.recommend.slice(i + 1).trim(), from: by };
};

// slop-ci-waivers (DEC-a-689): a waiver's add / revoke also rewrites its committed copy (slop-waivers.json, lib/slop/waivers.mjs) in the
// checkout the finding is on: the worktree of the lane whose held / checked finding has the scope's fingerprint, else the project's repo
function publishWaiver(state, project, id, err) {
  const w = loadShared(state, 'waiver').items[id], fp = w.data.scope;
  const lane = Object.values(slopHolds(state)).find(h => h.blocks.some(b => b.fp === fp))?.lane ?? slopChecks(state).findLast(c => c.findings.some(f => f.fp === fp))?.lane;
  const wt = lane && loadState(state).items[laneId(lane, state)]?.data?.worktree, dir = wt || (project?.root ? projectHome(project) : null);
  if (!dir || !fs.existsSync(dir)) { err(`${id}: no checkout to write ${WAIVER_FILE} into (no lane holds the finding, no project): CI does not see this waiver`); return; }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 60000 }).stdout.trim();
  if (!top) { err(`${id}: ${dir} is not a git checkout: ${WAIVER_FILE} not written`); return; }
  const r = writeWaiverFile(state, top, { add: w.state === 'active' ? id : null });
  if (r.changed) err(`${id}: ${r.file} rewritten; commit it with the branch (CI honours it once it is on the merge base)`);
}

function addData(what, f, cmd, by) {
  if (what === 'question') {
    let options = optionsOf(f, cmd), recommend = recommendOf(f, cmd, by), origin, source = f.source;
    if (f['from-source'] !== undefined) {   // INBOX-REPLIES (6a): every alternative the section names, verbatim; the writer's own marked
      let q;
      try { q = sourceQuestion(f['from-source']); } catch (e) { if (e instanceof SourceError) throw new Usage(e.message, cmd); throw e; }
      const taken = new Set(q.options.map(o => o.key));
      for (const o of options) if (taken.has(o.key)) throw new Usage(`--option ${o.key}: the source already has an option ${o.key} (${q.options.find(x => x.key === o.key).text}) - pick another key`, cmd);
      options = [...q.options, ...options.map(o => ({ ...o, added_by: by }))];
      recommend ??= q.recommend; origin = q.origin; source ??= `${q.origin.file}#${q.origin.section}`;
    }
    // AS1 (RM-b-111): the Inbox draws the star only from recommend, so a choice names its pick or says as a fact that there is none
    const no = pickRefusal({ options, recommend, recommend_none: f['no-recommend'] }, { rec: '--recommend "key|why"', none: '--no-recommend "<why>"' });
    if (no) throw new Usage(no, cmd);
    const body = f['body-file'] !== undefined ? fs.readFileSync(f['body-file'], 'utf8') : f.body;
    return drop({ title: f.title, lane: f.lane, body, options, recommend, recommend_none: f['no-recommend'], class: f.class, blocks: csv(f.blocks) || [], source, origin, owner_only: f['owner-only'] ? true : undefined });
  }
  if (what === 'decision') return drop({ lane: f.lane, question: f.question, choice: f.choice, why: f.why, cost: f.cost, source: f.source, answers: f.answers, owner_words: f['owner-words'], reply: f.reply, not_an_answer: f['not-an-answer'] ? true : undefined, notify: f.notify ? true : undefined, on_runs: csv(f['on-runs']), paths: repoCsv(f.paths), approach_review: f['approach-review'] });
  if (what === 'directive') return drop({ text: f.text, via: f.via, scope: csv(f.scope), paths: repoCsv(f.paths), expires_utc: f.expires });
  if (what === 'waiver') return drop({ rule: f.rule, scope: f.scope, why: f.why, until: f.until, q: f.q });
  if (what === 'lane') return drop({ name: f.name, worktree: f.worktree, notes: f.notes, branch: f.branch, brief_dir: f['brief-dir'], stage: f.stage, executor_hint: f['executor-hint'] });
  throw new Usage(`unknown kind ${what}`, cmd);
}

function eventData(ev, f, by) {
  switch (ev) {
    case 'answer': return drop({ choice: f.choice, text: f.text, via: f.via, from: f.from });
    case 'say': return drop({ text: f.text, via: f.via });
    case 'reply': {
      let propose;
      if (f.propose !== undefined) { const i = f.propose.indexOf('|'); if (i < 0) throw new Usage('--propose must be "key|ruling" (key may be empty)', 'reply'); propose = drop({ key: f.propose.slice(0, i).trim() || undefined, text: f.propose.slice(i + 1).trim() }); }
      return drop({ text: f.text, options: f.option ? optionsOf(f, 'reply') : undefined, recommend: recommendOf(f, 'reply', by), propose });
    }
    case 'seen': return drop({ seq: f.seq === undefined ? undefined : Number(f.seq) });
    case 'not-an-answer': return drop({ q: f.q, why: f.why });
    case 'apply': case 'done': return drop({ refs: csv(f.refs) });
    case 'supersede': return drop({ by: f.by, why: f.why });
    case 'withdraw': return drop({ why: f.why });
    case 'overrule': return drop({ text: f.text, rework_lane: f['rework-lane'] });
    case 'park': return drop({ why: f.why, q: f.q });
    default: return {};
  }
}

const isOpen = i => (i.kind === 'question' && ['open', 'answered'].includes(i.state)) || (i.kind === 'directive' && i.state === 'active')
  || (i.kind === 'lane' && i.state === 'parked') || (i.kind === 'run' && (i.state === 'queued' || (['exited', 'lost', 'killed'].includes(i.state) && !i.review)));

// NORN-WATCH S3: one chat reply -> named Q answers. One answer event per Q (all-or-nothing), mapped_from = the shared owner text,
// echoed back so the owner sees what was recorded (undo = norn rec reopen Q-n, then a fresh answer).
// work-order W3: an event on a record a queued run's after: names (an answer, an apply, a done, a withdraw) is judged by a fill now: met,
// the run starts; gone, it is held as needs a ruling - not at the next run end or tick
const fillWaiters = (state, ids, out) => fillIfQueued(state, 'rec', out, r => (r.data.after || []).some(c => ids.includes(c.id)));

function answerEach(state, f, pos, by, vpaths, out, err) {
  if (pos.length) throw new Usage('--each replaces the Q-n argument', 'answer');
  if (f.choice !== undefined) throw new Usage('--each carries the choices (Q-n=key); drop --choice', 'answer');
  const pairs = f.each.split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const m = new RegExp(`^(${NID('Q')})=(\\S+)$`).exec(x);
    if (!m) throw new Usage(`--each wants "Q-n=key,..." (got ${JSON.stringify(x)})`, 'answer');
    return [m[1], m[2]];
  });
  if (!pairs.length) throw new Usage('--each is empty', 'answer');
  if (new Set(pairs.map(p => p[0])).size !== pairs.length) throw new Usage('--each names a Q twice', 'answer');
  const items = loadState(state).items;
  for (const [id, key] of pairs) {   // name the Q in the error (the records core checks the same again inside the batch)
    const opts = items[id]?.data?.options || [];
    if (items[id] && opts.length && !opts.some(o => o.key === key)) throw new RecordError(`${id}: choice ${key} is not one of ${opts.map(o => o.key).join(' | ')}`, 2);
  }
  let views = { refused: [] };
  record(state, pairs.map(([id, choice]) => ({ kind: 'question', ev: 'answer', id, by, data: drop({ choice, text: f.text, via: f.via, mapped_from: f.text }) })),
    { views: vpaths, onViews: v => { views = v; } });
  const opt = (id, key) => items[id].data.options?.find(o => o.key === key)?.text;
  out('Recorded: ' + pairs.map(([id, key]) => `${id} ${items[id].data.title} = ${key}${opt(id, key) ? ` (${opt(id, key)})` : ''}`).join('; ') + ". Say 'no' to undo.");
  fillWaiters(state, pairs.map(p => p[0]), out);
  warnViews(views, err);
  return 0;
}

export function recCmd(argv, env, out, err) {
  let cmd = null;
  try {
    let rest = argv;
    if (rest[0] === 'add') { cmd = 'add ' + (rest[1] || ''); rest = rest.slice(2); } else { cmd = rest[0]; rest = rest.slice(1); }
    if (!cmd || !FLAGS[cmd]) { const c = cmd; cmd = null; throw new Usage(c ? `unknown subcommand ${c}` : 'missing subcommand', null); }
    const { flags, pos } = parse(cmd, rest);
    // the project and state in where()'s one order (wt-project S2: inside a run, the run's own); its refusal is a usage error here.
    // The project.json views belong to the project's own state (S9), so another state (--state) writes its own <state>/views
    let w; try { w = where(flags, env); } catch (e) { if (e instanceof RunError) throw new Usage(e.message, cmd); throw e; }
    const { project, state } = w, vpaths = project && path.resolve(state) === path.resolve(project.state) ? project.views || {} : {};
    const st = () => loadState(state);

    if (cmd === 'list') {
      if (pos.length) throw new Usage(`unexpected ${pos[0]}`, cmd);
      const kind = flags.kind && kindNamed(flags.kind);
      if (kind && !KINDS[kind]) throw new Usage(`--kind must be Q|DEC|DIR|L|RUN`, cmd);
      // answer-pending: a question's words on this home; inbox-thread S4: owner_wrote = its owner messages no reply has followed, marked
      // with the controller's to-do words (mcp.mjs OWNER_WROTE) - never "waiting", which names an answer waiting for its home
      // lane: the one the record names, as this home types it (another home's x is a/x)
      const v = st(), home = homeOf(state), laneOf = i => laneHere(i, home, v.items), shown = i => (i.kind === 'question' ? { shown: qShown(v, i), owner_wrote: unanswered(i).length } : {});
      const items = Object.values(v.items).filter(i => (!kind || i.kind === kind) && (!flags.lane || laneOf(i) === flags.lane || i.id === laneId(flags.lane, state)) && (!flags.open || isOpen(i))).sort(order);
      if (flags.json) out(JSON.stringify(items.map(({ history, ...i }) => ({ ...i, ...(i.data.lane ? { lane: laneOf(i) } : {}), ...shown({ ...i, history }) })), null, 1));
      else for (const i of items) { const s = shown(i); out(`${i.id}\t${s.shown?.short ?? i.state}${s.owner_wrote ? ` - ${OWNER_WROTE}` : ''}${i.review ? ' reviewed' : ''}\t${laneOf(i) ?? ''}\t${title(i)}`.replace(/\t/g, '  ')); }
      return 0;
    }
    if (cmd === 'show') {
      if (pos.length !== 1) throw new Usage('show needs one ID', cmd);
      const v = st(), it = v.items[pos[0]];
      if (!it) throw new RecordError(`${pos[0]} does not exist`, 2);   // a refusal by existence: no usage (S1b)
      const sh = it.kind === 'question' ? qShown(v, it) : null;   // answer-pending: answered here and waiting for its home, or refused there
      if (flags.json) out(JSON.stringify(sh ? { ...it, shown: sh } : it, null, 1));
      else {
        out(`${it.id} ${it.kind} ${it.state}: ${flags.full ? title(it) : shortData(String(title(it)))}`);
        if (sh && sh.key !== it.state) out(`  ${sh.long}${sh.seq ? ` (seq ${sh.seq} here)` : ''}`);
        for (const h of it.history) out(`  #${h.seq} ${h.ts} ${h.ev} by ${h.by}${h.run ? ' (' + h.run + ')' : ''} ${JSON.stringify(flags.full ? h.data : shortData(h.data))}`);
      }
      return 0;
    }
    if (cmd === 'views') {
      const role = 'norn rec views', v = refreshViews(state, vpaths, role), qv = writeQueueView(state, vpaths, { role });
      for (const k of ['written', 'unchanged', 'refused']) v[k].push(...qv[k]);
      // META-GTP-CV piece 2: CV.md with the other views (the CV of this state; a hand edit refused like every view): views.cv, else beside
      // the project.json views (one copy, S9), else <state>/views
      const vp0 = Object.values(vpaths)[0], cvFile = vpaths.cv || (vp0 ? path.join(path.dirname(vp0), 'CV.md') : null);
      const cvv = writeCvView(state, renderCv(cvOf([{ project, state }], { m: machineOf({}, env), env })), cvFile);
      for (const k of ['written', 'unchanged', 'refused']) v[k].push(...cvv[k]);
      warnViews(v, err);
      return v.refused.length ? 1 : 0;
    }

    const by = flags.as || env.META_ROLE;
    if (!by) throw new Usage('no role: pass --as <role> or set META_ROLE', cmd);
    if (cmd === 'answer' && flags.each !== undefined) return answerEach(state, flags, pos, by, vpaths, out, err);
    let ev;
    if (cmd.startsWith('add ')) {
      if (pos.length) throw new Usage(`unexpected ${pos[0]}`, cmd);
      const kind = cmd.slice(4);
      ev = { kind, ev: 'create', by, data: addData(kind, flags, cmd, by) };
    } else {
      if (pos.length !== 1) throw new Usage(`${cmd} needs one ID`, cmd);
      const kind = kindOfId(pos[0]);
      if (!kind) throw new Usage(`${pos[0]} is not a record id (Q-n, DEC-n, DIR-n, L:name)`, cmd);
      ev = { kind, ev: cmd === 'not-an-answer' ? 'notanswer' : cmd, id: pos[0], by, data: eventData(cmd, flags, by) };
    }
    if (cmd === 'seen') {   // inbox-thread S3: the newest waiting message unless --seq; the lease from this project's policy.inbox.seen_min
      const q = st().items[ev.id], w = q?.kind === 'question' ? unanswered(q) : [];
      if (q && !w.length && ev.data.seq === undefined) throw new RecordError(`${ev.id} is ${q.state}: no owner message waits for a reply in its thread`, 2);
      ev.data = { seq: ev.data.seq ?? w.at(-1)?.seq, until: isoSec(new Date(Date.now() + Number(project?.policy?.inbox?.seen_min ?? SEEN_MIN) * 60000)) };
    }
    if (flags.item) {   // META-ROADMAP S3: --item RM-n (add lane only) - checked before the lane exists
      try { openItem(state, flags.item); } catch (x) { throw new RecordError(x.message, 2); }   // existence / state, role: refusals (S1b)
      if (!KINDS.item.events.link.roles.includes(by)) throw new RecordError(`role ${by} may not link roadmap items`, 2);
    }
    if (cmd === 'add directive') {   // gap #5: a restatement of an active directive is refused (exit 3) unless --new; --new keeps the pair out of the digest
      const dup = dupOf(st().items, ev.data.text ?? '');
      if (dup && !flags.new) { err('error: ' + dupMessage(dup)); return 3; }
      if (dup) ev.data.distinct_from = [dup.id];
    }
    if (cmd === 'add question' && !flags.new) {   // DIR-b-38: a question the lane already holds open from the same file + section (origin, or a file#section source)
      const { items } = st(), home = homeOf(state), src = sourceOf(ev.data), open = openFromSource(items, ev.data.lane, src, { laneOf: i => laneHere(i, home, items) });
      if (open.length) { err(`error: ${open.map(q => `${q.id} (${q.data.title})`).join(', ')} open from ${src.file}#${src.section}: it restates an open question: supersede that one, or --new`); return 3; }
    }
    let views = { refused: [] };
    const e = record(state, ev, { views: vpaths, onViews: v => { views = v; } });
    if (flags.item) linkItem(state, flags.item, 'lane:' + ev.data.name, by, err);
    if (ev.kind === 'waiver') publishWaiver(state, project, e.id, err);
    out(cmd.startsWith('add ') ? e.id : `${e.id} ${(ev.kind === 'waiver' ? loadShared(state, 'waiver') : loadState(state)).items[e.id].state}`);   // a waiver is a shared kind, not in loadState
    if (cmd === 'add decision' && ev.data.answers && ev.data.owner_words) out(`${ev.data.answers} ${loadState(state).items[ev.data.answers]?.state}`);   // META-Q-RECONCILE R1
    fillWaiters(state, [e.id, ev.data.answers].filter(Boolean), out);
    warnViews(views, err);
    if (cmd === 'add decision' || cmd === 'add directive') { const w = pathsWarning(e.id, ev.data, project?.root ? projectHome(project) : process.cwd()); if (w) err(w); }   // RM-a-58: names files, states none
    // pictures-view S5: each picture the text names that the page will not draw, by file name, on stderr after the write (stdout: the id, as before)
    if (['add question', 'add decision', 'reply'].includes(cmd)) for (const l of picsSaid([ev.data.body, ev.data.text, ev.data.reply, ...(ev.data.options ?? []).flatMap(o => [o.text, o.cost])], () => showRoots(state, project)).lines) err(l);
    return 0;
  } catch (e) {
    if (e instanceof Usage || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, cmd && USAGE[cmd] || ALL_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    if (e.code === 'ENOENT') return fail(err, e.message, cmd && USAGE[cmd] || ALL_USAGE);
    throw e;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  rec: { run: recCmd, usage: ALL_USAGE, help: [['Every day', 90, 'norn rec                         questions, decisions, directives, lanes: the records']] },
};
