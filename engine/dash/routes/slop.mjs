// The Slop page's routes (PLAN-W9 3.4, stage D7): the Guard (GET /api/guard: a query over the advisory records, SloppaChoppa's open
// blocks, the second voice, the scope refusals; its chips, a sub-view's part - Rules with the rule table (slop-rules-ui S1) -, the Fix all sheet) and the fixer's POSTs (Fix all and
// its rest, Curate this file, a result card's Apply / Discard, a decline's accept / re-scope, an audit hunk, a second-voice thumb).
// The meter the strip shows (meterView) is written here and shared (cx.use('slop')). The instruction scan is Context's, the doc list
// Docs', the tests view Tests' (cx.use). server.mjs loads it with every module of the folder. It imports neither server.mjs nor
// another route module.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, laneIdIn } from '../../lib/records.mjs';
import { lanesState } from '../../lib/lanestate.mjs';
import { prime, forget, readText } from '../../lib/fsnap.mjs';
import { pageTargets, targetsFiles } from '../../lib/codetargets.mjs';
import { keepSection } from '../../lib/instructions.mjs';
import { auditsView, acceptText, auditFiles } from '../../lib/audit.mjs';
import { keepFindings, writeFindings, fixerRows, curateRow, curateGuard, fixPlan, fixBatch, runsFor, fixCards, verdictText, verdictIds, readRunBrief, FIX_LANE, markDeclines, fixDeclines, fixInputs, DECLINE_LANE } from '../../lib/fixer.mjs';
import { testsFiles } from '../../lib/testscli.mjs';
import { projectHome } from '../../lib/monorepo.mjs';
import { guardRows, guardView, openRefusals } from '../../lib/guardview.mjs';
import { crossingsAsync, placeText } from '../../lib/advisory.mjs';
import { slopHist } from '../../lib/slophist.mjs';
import { openHolds, leftWithBranch, slopFiles, meterSeries, waiverCmd, voiceFindings, voicePrecision, hostRate, slopLogs, ratedOf, slopSeries } from '../../lib/slop/host.mjs';
import { logRows, keep } from '../../lib/slop/store.mjs';
import { activeWaivers } from '../../lib/slop/waivers.mjs';
import { meterDelta, loadMeter } from '../../lib/slop/meter.mjs';
import { effectiveRules, explainOf, primeRules, ruleTable } from '../../lib/slop/check.mjs';
import { copyAtMainA } from '../../lib/slop/runend.mjs';
import { lintersFiles } from '../../lib/slop/linters.mjs';
import { storeView, primeStore, foundPlan, acceptPlan, undoPlan, noteWritten } from '../../lib/slop/rulestore.mjs';
import { atomicWriteAsync } from '../../lib/atomic.mjs';
import { REFUSAL_DAYS } from '../../lib/scope.mjs';
import { ordersInForce } from '../../lib/inforce.mjs';
import { GUARD_PARTS, unknownPart, guardSummary, guardPart, guardHead, fixSheet, fixPick, fixOne, structureOf } from '../guardparts.mjs';
import { SUB_CAP } from '../subviews.mjs';

export default cx => {
  // refusedOf: the core's refusals, followed in memory (lib/slop/store.mjs; the Records and Docs pages read them too)
  const { fail, one, st, rec, line, track, runsOf, policyOf, readA, refusedOf } = cx;
  // META-TEND P6: the Guard overview = a query over the advisory records of every phase + SloppaChoppa's open BLOCK findings (it owns
  // no data; first_seen / new come from the one seen store, advisory.mjs crossings). A part that fails names itself and the rest shows.
  // The instructions part is the Context module's shared scan (pending before its first answer). dash-process P3: the Slop page's parts
  // ask for it (insAsk); the header part (every page's header, Runs, Settings) and the POSTs read the kept view and ask nothing.
  function insForGuard(p, ask) {
    const c = ask ? cx.use('context').insAsk(p) : cx.use('context').insCache(p);
    return { v: c.v ?? (c.error ? { error: c.error } : null), pending: !c.v && !c.error, scanned: c.iso };
  }
  let bands = null;   // meter.json's bands: an engine file, read once (it was read sync in every answer)
  // slop-meter S1: the meter as the daily report stored it (series.json: a file read, never a scan) - the score, the band, the change in
  // 7 days; full: + the groups, 30 days of the total and the 10 worst offenders, each with its absolute path (the Docs reader's path: key)
  function meterView(p, { full = true } = {}) {
    const s = meterSeries(p.state), last = s.at(-1);
    if (!last) return null;
    const head = { day: last.day, score: last.score, band: last.band, delta: meterDelta(s.slice(0, -1), last.day, last.score) };
    if (!full) return head;
    const home = projectHome(p), since = new Date(Date.parse(last.day + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
    return { ...head, bands: (bands ??= loadMeter().bands), groups: last.groups || {}, trend: s.filter(x => x.day >= since).map(x => ({ day: x.day, score: x.score })),
      top: (last.top || []).map(o => ({ ...o, abs: path.join(home, o.file).replace(/\\/g, '/') })) };
  }
  async function guardOf(p, { ask = false } = {}) {
    await Promise.all([prime({ files: [...testsFiles(p.state), ...slopFiles(p.state), ...targetsFiles(p.state), ...lintersFiles()] }), primeRules(p.project_dir)]);   // META-DASH-ASYNC R1: the parts' files on fs.promises
    const errors = [], fault = (name, e, dflt) => { errors.push(`${name}: ${String(e.message).slice(0, 200)}`); return dflt; };
    const part = (name, f, dflt) => { try { return f(); } catch (e) { return fault(name, e, dflt); } }, partA = async (name, f, dflt) => { try { return await f(); } catch (e) { return fault(name, e, dflt); } };
    const ig = insForGuard(p, ask), ins = ig.v?.error ? (errors.push(ig.v.error), null) : ig.v, tests = part('tests', () => cx.use('tests').testedView(p.state), null), advice = await cx.use('spend').adviceOf(p).catch(e => { errors.push(`models: ${String(e.message).slice(0, 200)}`); return null; });
    // the project's one SloppaChoppa switch: off = no slop rows (his recorded holds stay on disk)
    const pol = policyOf(p).policy, slop = pol.slop.enabled;
    const world = !slop ? null : part('lanes', () => cx.use('lanes').worldOf(p), null), holds = !world ? [] : part('code', () => openHolds(p.state, { facts: world }), []);
    // RM-43: the second voice's unrated findings (thumbs) and each model rule's precision (the Rules view)
    // guard-speed S1: checks.jsonl and ratings.jsonl are followed in memory (lib/slop/store.mjs): a GET stats them, reads no log whole
    const voiceRows = !slop ? [] : await partA('voice', () => keep('voice ' + p.state, slopLogs(p.state), (checks, ratings) => voiceFindings(p.state, { checks, rated: ratedOf(ratings) })), []);
    const precision = !slop ? [] : await partA('voice', () => { const rules = effectiveRules({ projectDir: p.project_dir }).filter(r => r.kind === 'model');
      return keep('precision ' + p.state, slopLogs(p.state).slice(1), ratings => voicePrecision(p.state, rules, { rated: ratedOf(ratings) }), JSON.stringify(rules.map(r => [r.id, r.title, r.level, !!r.shadow]))); }, []);
    // the first Guard scan of a project is its baseline (<state>/advisory/guard-baseline.json, one timestamp): what was open then is
    // not NEW to anyone, on that scan or later - only a crossing after it warns. It is written once the instruction scan has landed.
    const bf = path.join(p.state, 'advisory', 'guard-baseline.json');
    let at = null; try { at = Date.parse(JSON.parse(await readA(bf, 'null')).at); } catch { at = null; /* no baseline kept (none yet, or unreadable): this scan writes one below */ }
    const meter = !slop ? null : part('meter', () => meterView(p), null);
    const targets = !slop ? null : part('targets', () => pageTargets(p.state), null);   // RM-a-65: what `norn code targets` stored, for To fix
    const refused = !world ? [] : await partA('scope', async () => { const all = await refusedOf(p), since = Date.now() - REFUSAL_DAYS * 86400000;
      const on = new Set(lanesState(world).filter(s => ['idle', 'finished', 'waits-you'].includes(s.state) && s.facts.some(f => ['work', 'delivery'].includes(f.key) && f.tone === 'green')).map(s => s.lane));   // the lanes whose state says their work is on main
      // lanesState leaves the archived lanes out: their records say it (124 refusals of runs that had ended done came back as open the moment their lane was archived)
      return openRefusals(all.filter(r => Date.parse(r.at) >= since), runsOf(st(p)), { landed: l => on.has(l) || world.items[laneIdIn(l, world.home?.id)]?.state === 'archived' }); }, []);   // META-DOD 2; owner 11-24: only the refusals that can still change something
    // RM-27: a SloppaChoppa row carries its rule's what / why / fix and the waiver path (the same text norn slop check prints)
    const told = new Map(holds.flatMap(h => h.blocks.map(b => ['S-' + b.fp, { ...explainOf(b.rule, p.project_dir), waiver: waiverCmd(b) }])));
    const crossed = (await crossingsAsync(p.state, guardRows({ ins, tests, advice, holds, voice: voiceRows, refusals: refused, docs: cx.use('docs').docsList(p) }))).map(r => (told.has(r.id) && told.get(r.id).what ? { ...r, explain: told.get(r.id) } : r));
    if (!Number.isFinite(at) && !ig.pending) { at = Date.now(); try { await fs.promises.mkdir(path.dirname(bf), { recursive: true }); await fs.promises.writeFile(bf, JSON.stringify({ at: new Date(at).toISOString() })); forget(bf); } catch { /* read-only state: no baseline */ } }
    const rows0 = crossed.map(r => (r.new && !(Number.isFinite(at) && Date.parse(r.first_seen) > at) ? { ...r, new: false } : r));   // no baseline yet (the scan is pending): nothing is new
    // a fixer's reasoned decline stands on its finding until the finding or its file changes: each declined row's file read from the snapshot
    const rows = await partA('declines', async () => { const items = st(p).items, declines = fixDeclines(items);
      await prime({ files: rows0.filter(r => declines.has(r.id)).flatMap(r => r.places?.find(x => x.file)?.file ?? []) });
      return markDeclines(rows0, items, { declines, readFile: readText }); }, rows0);
    const v = guardView(rows, { rules: ins?.rules?.counts ?? null, slop }), sent = fixSent(p, v.rows || []);
    // ui-spend-slop: the closed findings per type (lib/slophist.mjs), stepped only on a whole view - a pending scan or a failed part would close ids it merely lacks
    const hist = await logRows(slopLogs(p.state).slice(0, 1)).then(([checks]) => slopHist(p.state, rows, { types: v.types.map(t => t.type), step: !ig.pending && !errors.length,
      left: () => new Set([...leftWithBranch(p.state, { checks, facts: world })].map(fp => 'S-' + fp)) })).catch(() => null);
    return { project: p.name, ...v, rows: sent.rows, sent: sent.sent, fixcards: sent.cards ?? [], pending: ig.pending, scanned: ig.scanned, slop, voice: pol.voice, precision, errors, hist, meter, targets };
  }
  // Fix all sent and not done yet: every order a Send wrote (data.fixall) holds its findings while it is in force (lib/inforce.mjs). Those
  // rows are marked sent (sent: DEC-n) - Fix all no longer offers them, the page says they are with the fixer - until the fixer runs it
  // approved are done and decided, or the findings are fixed; what is open after that is offered again. Without this a sent sheet came
  // back whole once the tab was left (the sent state lived only in the page).
  const fixOrders = p => ordersInForce(st(p).items, Date.now()).filter(i => i.data?.fixall && Array.isArray(i.data.findings));
  function fixSent(p, rows) {
    const live = fixOrders(p);
    if (!live.length) return { rows, sent: [], cards: [] };
    track(keepFindings(p.state, st(p).items, rows)).catch(() => { /* read-only state: the fixer waits for the next draw */ });   // S7: the rows `norn fix start` briefs, on fs.promises (not awaited: the answer needs none of it)
    const items = st(p).items, batch = fixBatch(policyOf(p).policy), cards = fixCards(items, { batch, root: p.root });
    const by = new Map();
    for (const d of live) for (const id of d.data.findings) if (!by.has(id)) by.set(id, d.data.fixall);
    const out = rows.map(r => (by.has(r.id) ? { ...r, sent: by.get(r.id) } : r));
    // S7: where each directive's fixer is - queued / running (its run), a card to decide (ready / failed / declined), or starting
    const sent = live.map(d => {
      const pl = fixPlan(d, items, { batch, readBrief: readRunBrief }), c = cards.filter(x => x.directive === d.id), run = pl.live ? items[pl.live] : null;
      const at = run ? (run.state === 'queued' ? 'queued' : 'running') : c.some(x => x.state === 'ready') ? 'card' : c.some(x => x.state === 'failed') ? 'failed' : c.length ? 'declined' : pl.next ? 'starting' : 'done';
      return { id: d.data.fixall, directive: d.id, n: d.data.findings.length, open: out.filter(r => r.sent === d.data.fixall).length, at: d.created ?? null,
        fixer: { at, run: pl.live ?? c[0]?.run ?? null } };
    }).filter(x => x.open > 0 || ['card', 'failed', 'declined'].includes(x.fixer.at));
    return { rows: out, sent, cards };
  }
  // META-UX-BUILD S2: ?part=summary (no list) or one sub-view's part (&limit= rows, SUB_CAP by default); header = the header's and the chips' rows
  // (guard-speed S2). S2b: the part is required, checked before guardOf so a bad URL costs no build
  async function guardAt(p, url) {
    const name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit'));
    if (!GUARD_PARTS.includes(name)) throw unknownPart(name);
    const g = await guardOf(p, { ask: name !== 'header' });
    if (name === 'header') return guardHead(g);
    if (name === 'rules') Object.assign(g, await ruleRows(p, g.precision));   // slop-rules-ui S1: the rule table, for this part only
    if (name === 'age') try { g.structure = structureOf(slopSeries(p.state).days); } catch (e) { g.structure = { error: String(e.message).slice(0, 200) }; }   // RM-42 S2: series.json (primed with the slop files); a torn file is said in the chart's place
    if (name === 'sheet') return { sheet: { ...fixSheet(g), usage: await fixUsage(p) } };   // S6: the Fix all sheet
    return name === 'summary' ? guardSummary(g) : guardPart(g, name, Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP, url.searchParams.get('batch'), url.searchParams.get('finding'));
  }
  // slop-rules-ui S1 (RM-39): the rule table, only for the Rules part - every rule of the project with its levels, its patch, its 30 days of
  // findings and waivers, a model rule's thumbs (the precision guardOf read). The same reads as `norn slop rules` (lib/slop/cli.mjs), so
  // both print the same rows; checks.jsonl is followed in memory (lib/slop/store.mjs), as the voice rows' logs are
  // S3: rulefiles = the store as the page shows it (lib/slop/rulestore.mjs storeView): the hand-edit notices, each rule's history; the
  // table rows stay the CLI's
  async function ruleRows(p, precision) {
    const [checks] = await logRows(slopLogs(p.state).slice(0, 1));
    await primeStore(p.state, p.project_dir);
    // S4: the copy at main's tip (async git), so a row says what the PR job runs, as the CLI's does
    const copy = p.project_dir && p.root ? await copyAtMainA(p.root, { main: p.deliverables?.main, remote: p.deliverables?.remote }) : null;
    return { table: ruleTable({ projectDir: p.project_dir, checks, waivers: activeWaivers(p.state), precision, copy }), rulefiles: storeView({ projectDir: p.project_dir, state: p.state, items: st(p).items }) };
  }
  // slop-rules-ui S3 (RM-39): Slop > Rules' store acts - found (the first run: every rule file as it is), accept (a hand edit of one file:
  // its difference) and undo (one decision's change of one rule, back through overridePlan, the switch's writer). Each is ONE decision
  // of lane slop-rules first, then the file (undo only) and the store of Norn's last write. The owner's why is required
  async function storeAct(p, data) {
    if (!p.project_dir) throw fail(400, 'the slop rule files are in a project folder: this project has none');
    const why = typeof data.why === 'string' ? data.why.trim() : '', o = { projectDir: p.project_dir, state: p.state, items: st(p).items };
    if (!why) throw fail(400, 'why is required: the decision keeps your reason');
    let x; try { x = data.act === 'found' ? foundPlan(o) : data.act === 'accept' ? acceptPlan({ ...o, file: String(data.file ?? '') }) : data.act === 'undo' ? undoPlan({ ...o, id: String(data.id ?? ''), dec: String(data.dec ?? '') }) : null; } catch (e) { throw fail(e.status ?? 400, e.message); }
    if (!x) throw fail(400, 'act is found, accept or undo');
    const d = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'slop-rules', question: x.slop ? `slop rule ${x.slop.id}` : `slop rule files ${data.act === 'found' ? 'as found' : 'edited by hand'}`, choice: x.choice, why: why.slice(0, 600),
      ...(x.slop ? { slop_rule: x.slop, undo: String(data.dec) } : x.data) } });
    if (x.slop) await atomicWriteAsync(x.file, x.text);
    if (x.copy) await atomicWriteAsync(x.copy.file, x.copy.after);   // slop-rules-ui S4: the published copy, beside the patch
    await noteWritten(p.state, p.project_dir, x.names ?? ['overrides.json'], d.id, { found: data.act === 'found' });
    return { ok: true, decision: d.id };
  }
  // the usage a Send approves: one docs-class run as Settings routes it today, at the class's measured median cache reads (7 days)
  async function fixUsage(p) {
    const { primeCost, classesFor } = cx.use('spend'); await primeCost([p]);
    const e = policyOf(p).policy.executors?.docs ?? {}, who = [e.executor, [e.model, e.effort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const c = classesFor(p, Date.now()).byClass.filter(x => x.project === p.name && x.class === 'docs').sort((a, b) => b.measured - a.measured)[0];
    const med = c?.measured ? c.cache_read.median : null;
    const run = `(docs work: ${who || 'the docs class'})${med !== null ? ` · the median docs run is ~${(med / 1e6).toFixed(1)} M cache reads (${c.measured} runs, 7 days)` : ' · no measured docs run in 7 days'}`;
    const batch = fixBatch(policyOf(p).policy);   // one run takes at most batch findings; the sheet counts the runs
    return { executor: e.executor ?? null, model: e.model ?? null, effort: e.effort ?? null, median_cache_read: med, runs: c?.measured ?? 0, run, batch, line: `One fixer run ${run}` };
  }
  return {
    routes: {
      'GET /api/guard': ({ url }) => guardAt(one(url), url),   // META-TEND P6
      'POST /api/audit': async ({ data }) => { const p = cx.projectOf(data);   // META-TEND P5: an audit hunk card's tap - accept (a decision + the directive the check-in applies) or decline (a decision)
        if (!['accept', 'decline'].includes(data.verdict)) throw fail(400, 'verdict must be accept or decline');
        const c = auditsView(p, loadState(p.state).items).cards.find(x => x.id === data.id);
        if (!c) throw fail(409, 'That hunk is no longer open (decided already). Reload.');
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'audit', advisory: c.id, question: `audit hunk ${c.id} (${c.run}): ${placeText(c.places[0])}`,
          choice: data.verdict === 'accept' ? 'accepted: apply the hunk' : 'declined: keep the text', why: c.why } });
        const d = data.verdict === 'accept' ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: acceptText(c).slice(0, 4000), via: 'dashboard' } }) : null;
        return { ...r, directive: d?.id ?? null };
      },
      'POST /api/fixresult': async ({ data }) => { const p = cx.projectOf(data);   // S7 (REPORT s.3 step 4): the result card's tap - Apply all (minus skipped files) or Discard = ONE decision (+ ONE directive: the audit accept path)
        if (!['apply', 'discard'].includes(data.choice)) throw fail(400, 'choice must be apply or discard');
        const items = st(p).items, batch = fixBatch(policyOf(p).policy), c = fixCards(items, { batch, root: p.root }).find(x => x.run === String(data.run));
        if (!c) throw fail(409, 'That result is decided already. Reload.');
        if (data.choice === 'apply' && c.state !== 'ready') throw fail(409, c.state === 'declined' ? 'The fixer declined every finding: there is nothing to apply.' : 'This run drafted no hunk: there is nothing to apply.');
        const skip = (Array.isArray(data.skip) ? data.skip.map(String) : []).filter(x => c.files.some(f => f.file === x));
        const kept = c.files.filter(f => !skip.includes(f.file)).reduce((n, f) => n + f.n, 0), choice = data.choice === 'apply' && kept ? 'apply' : 'discard';
        const d = items[c.directive], pl = fixPlan(d, items, { batch, readBrief: readRunBrief }), { ids: took, open } = verdictIds(c), done = new Set([...pl.resolved, ...took]);
        const closes = d.state === 'active' && (d.data.findings || []).every(x => done.has(x));
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall-result', directive: c.directive, run: c.run, ids: took, ...(open.length ? { open } : {}), choice, skipped_files: skip,
          question: `Fixer result ${c.run} (${c.directive}): ${c.n} hunk(s) in ${c.files.length} file(s)`, why: choice === 'apply' ? `The owner applies ${kept} hunk(s)${skip.length ? `; skipped: ${skip.join(', ')}` : ''}.` : c.state === 'declined' ? 'The fixer declined every finding with a reason: nothing to apply. Each decline stands on its finding (Slop page: accept it or re-scope).' : 'The owner discards the drafts: nothing changes.' } });
        const text = verdictText(c, { choice, skip });
        const x = text ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: text.slice(0, 4000), via: 'dashboard' } }) : null;
        if (closes) await rec(p, { kind: 'directive', ev: 'done', id: d.id, by: 'dashboard', data: { refs: [r.id] } });   // every finding has its verdict: closed here, not by a sentence that asks a check-in to
        return { ...r, directive: x?.id ?? null, closes };
      },
      'POST /api/fixdecline': async ({ data }) => { const p = cx.projectOf(data);   // a declined finding's owner tap: accept the decline (the finding closes) or re-scope it (a new fix sentence: offered again)
        if (!['accept', 'rescope'].includes(data.verdict)) throw fail(400, 'verdict must be accept or rescope');
        const scope = data.verdict === 'rescope' ? line(data.scope ?? '').slice(0, 300) : null;
        if (data.verdict === 'rescope' && !scope) throw fail(400, 're-scope needs the new fix sentence (scope)');
        const r0 = (await guardOf(p)).rows.find(x => x.id === String(data.id) && x.declined);
        if (!r0) throw fail(409, 'That finding is not declined now (decided already, or it changed). Reload.');
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: DECLINE_LANE, finding: r0.id, run: r0.declined.run, verdict: data.verdict, ...(scope ? { scope } : {}),
          question: `${r0.id} declined by ${r0.declined.run}: ${r0.declined.why}`.slice(0, 600), choice: scope ? `re-scope: ${scope}` : 'accept the decline: close the finding',
          why: scope ? `The owner re-scopes the fix of ${r0.id} (was: ${r0.action ?? '-'}); Fix all offers it again with the new fix.` : `The owner accepts ${r0.declined.run}'s reason; the finding is closed.` } });
        return { ...r, finding: r0.id };
      },
      'POST /api/fixall': async ({ data }) => { const p = cx.projectOf(data);   // META-UX-BUILD S6 (REPORT s.3 step 2, DIR-65 Q2 A): Send the fixer = ONE decision + ONE directive (the audit card's path) with the ids
        if (data.rest) {   // S7: "n left: send the fixer for the rest (m runs)" = ONE decision (lane fixall, rest_of) approving m more runs
          const items = st(p).items, d = items[String(data.rest)];
          if (!d || d.kind !== 'directive' || !d.data?.fixall || d.state !== 'active') throw fail(409, 'That Fix all is closed. Reload.');
          const u = await fixUsage(p), pl = fixPlan(d, items, { batch: u.batch, readBrief: readRunBrief });
          if (pl.live || pl.next || !pl.left.length) throw fail(409, pl.live ? `The fixer run ${pl.live} is still on it.` : pl.next ? 'The approved runs are not all done yet.' : 'Nothing is left.');
          const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: FIX_LANE, rest_of: d.id, runs: pl.more, question: `Fix all ${d.id}: ${pl.left.length} finding(s) left`,
            choice: `send the fixer for the rest (${pl.more} run${pl.more === 1 ? '' : 's'})`, why: `The owner's tap approves ${pl.more} more fixer run(s): ${u.line}. Each drafts at most ${u.batch} findings; nothing lands before Apply.` } });
          return { ok: true, id: r.id, directive: d.id, runs: pl.more, left: pl.left.length };
        }
        if (data.curate) {   // doc-findings-view S5: "Curate this file" (the Docs reader's head) = Send's ONE decision + ONE directive, its one finding the file's curation row
          const c = cx.use('context').insCache(p), f = await cx.use('docs').docFile(p, c, String(data.curate));
          if ((!f.id && !/^doc-\d+$/.test(f.key ?? '')) || f.image || f.code || !f.sections) throw fail(400, 'Curate takes an instruction file of the scan or a project doc (a markdown file)');
          const own = curateGuard(f);   // Q3 A: the owner's home files and Norn's prompts are shown, and sent only on his own tap
          if (own && data.tap !== true) throw fail(403, `${path.basename(String(f.path))} is ${own}: it is curated only on your own tap`);
          const row = curateRow(f, { keep: (s, text) => keepSection(text, s) }), wasDir = fixOrders(p).find(i => i.data.findings.includes(row.id));
          if (wasDir) return { ok: true, id: wasDir.data.fixall, directive: wasDir.id, n: 1, again: true };
          const u = await fixUsage(p), name = String(f.path).split('\\').join('/'), cf = row.curate.findings.length;
          const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: FIX_LANE, question: `Curate ${name} on ${p.name}: ${row.curate.sections.length} section(s), ${cf} finding(s)`,
            choice: `send the fixer: curate this file${own ? ` (${own}: tapped)` : ''}`, why: `The owner's tap on "Curate this file" approves ONE fixer run: ${u.line}. It drafts the file's whole change by the rulings (DEC-b-226 Q1 A, Q-b-111 Q2 A+C, Q3 A) and edits nothing; it lands only on Apply on its one result card.`,
            findings: [row.id], curate: name, usage: u.line, runs: 1, batch: u.batch, ...(own ? { tap: own } : {}) } });
          const d = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: `Curate ${name} (${r.id}): the engine starts ONE read-only fixer run by code ${u.run}; it drafts the file's whole change (its ${cf} finding(s), its section table, the owner's rulings) and edits nothing; the owner applies it on one result card. A check-in never reads this id: ${row.id}`.slice(0, 4000), via: 'dashboard', findings: [row.id], fixall: r.id } });
          await writeFindings(p.state, d.id, [row]);   // the curation row is no guard row: keepFindings would never write it
          return { ok: true, id: r.id, directive: d.id, n: 1, again: false };
        }
        const g = await guardOf(p);
        if (g.pending) throw fail(409, 'The instruction-file scan is still running: reload the sheet when it lands.');
        if (!data.id && data.sig !== fixSheet(g).sig) throw fail(409, 'The findings changed since the sheet was drawn. Reload it and look again.');
        // ui-context-docs: { id, way? } = one finding from the Docs reader's line popover, the same decision + directive as the sheet
        let x; try { x = data.id ? fixOne(g, { id: String(data.id), way: data.way ?? null }) : fixPick(g, { keys: data.keys, picks: data.picks }); } catch (e) { throw fail(e.status ?? 400, e.message); }
        const items = Object.values(st(p).items);   // the same open set sent again (a second tap): the pair it wrote, no second pair
        const was = items.find(i => i.kind === 'decision' && i.state === 'in-force' && i.data.lane === 'fixall' && i.data.set === x.set);
        const wasDir = was && fixOrders(p).find(i => i.data.fixall === was.id);
        if (wasDir) return { ok: true, id: was.id, directive: wasDir.id, n: x.ids.length, again: true };
        const u = await fixUsage(p), ways = x.picks.map(q => `${q.key}: ${q.way} (${q.ids.length})`).join('; ');
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: `Fix all on ${p.name}: ${x.ids.length} finding(s) in ${x.batches} batch(es)`,
          choice: `send the fixer${ways ? ` - your call: ${ways}` : ''}`, why: `The owner's tap on the Fix all sheet approves ${runsFor(x.ids.length, u.batch)} fixer run(s) of at most ${u.batch} findings: ${u.line}. It drafts every change and edits nothing; a change lands only on Apply on its run's result card (DIR-65 Q2 A).`,
          findings: x.ids, picks: x.picks.map(q => ({ key: q.key, way: q.way, n: q.ids.length })), usage: u.line, set: x.set, runs: runsFor(x.ids.length, u.batch), batch: u.batch } });
        const m = runsFor(x.ids.length, u.batch), head = `Fix all (${r.id}): the engine starts the fixer by code (${m} run${m === 1 ? '' : 's'} of at most ${u.batch} findings ${u.run}) on ${x.ids.length} finding(s)${ways ? `; your call: ${ways}` : ''}. A check-in never reads these ids. It drafts every change as hunks in the audit format and edits nothing; the owner applies them on each run's result card. Findings:`;
        const ids = []; let len = head.length;
        for (const id of x.ids) { if (len + id.length + 1 > 3900) break; ids.push(id); len += id.length + 1; }
        const text = `${head} ${ids.join(' ')}${ids.length < x.ids.length ? ` +${x.ids.length - ids.length} more (every id in ${r.id} and in this directive's findings)` : ''}`;
        const d = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text, via: 'dashboard', findings: x.ids, fixall: r.id } });
        await writeFindings(p.state, d.id, fixerRows(g.rows, x.ids));   // the brief's rows kept before the answer: the guard GET's keepFindings writes them after its own answer, not awaited
        return { ok: true, id: r.id, directive: d.id, n: x.ids.length, again: false };
      },
      'POST /api/slop/rules': ({ data }) => storeAct(cx.projectOf(data), data),   // slop-rules-ui S3: found | accept | undo
      'POST /api/slop/rate': async ({ data }) => { const p = cx.projectOf(data);   // RM-43: a thumb on a second-voice finding = one rating line (the last one counts); only a stored model finding
        if (typeof data.fp !== 'string' || typeof data.up !== 'boolean') throw fail(400, 'fp (a finding fingerprint) and up (true or false) are needed');
        try { return { ok: true, ...(await hostRate(p.state, { fp: data.fp, up: data.up, by: 'dashboard' })) }; } catch (e) { throw fail(400, e.message); }   // awaited inside the try: a refusal is the 400
      },
    },
    // the core's GET snapshot (primeFor) asks it: the audit stamp, each audit run's notes, each fixer run's brief, sigs and notes (fixSent's cards, the declines)
    prime: (p, folded) => folded.then(x => prime({ files: [...auditFiles(p, x.items), ...fixInputs(x.items).files] })),   // both lists once per fold (S11f)
    // dash-speed S11a: the Guard's logs (the files guardOf reads: tests, slop holds / report / series, the checks and ratings logs, the code
    // targets), one stat each - a change is the stream's `derived` part guard (the Slop page; the strip's meter reads series.json)
    sig: p => Promise.all([...testsFiles(p.state), ...slopFiles(p.state), ...slopLogs(p.state), ...targetsFiles(p.state)].map(f => cx.statSig(f))).then(xs => ({ guard: xs.join('|') })),
    share: { meterView },   // the strip's meter (shell.mjs)
  };
};
