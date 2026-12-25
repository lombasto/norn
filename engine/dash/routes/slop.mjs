// The Slop page's routes: GET /api/slop?part=growth | chops | rules, one part per view, and part=header, what every page's header, a run's
// row and a class row of Settings read; POST /api/slop/chop (find, start or skip the next chop: `norn slop chop` in a child, so the page and
// the command are one act) and POST /api/slop/rules (the rule files' store).
// The instruction scan is Context's, the tests view Tests', the lane world Lanes' (cx.use). server.mjs loads it with every module of the
// folder. It imports neither server.mjs nor another route module.
import { laneIdIn } from '../../lib/records.mjs';
import { lanesState } from '../../lib/lanestate.mjs';
import { prime } from '../../lib/fsnap.mjs';
import { testsFiles } from '../../lib/testscli.mjs';
import { pageChips, openRefusals } from '../../lib/pagechips.mjs';
import { openHolds, slopFiles, handedOf, slopLogs, slopSeries } from '../../lib/slop/host.mjs';
import { logRows } from '../../lib/slop/store.mjs';
import { growthFile, growthLimit, readGrowth } from '../../lib/slop/growth.mjs';
import { chopsOf } from '../../lib/slop/chop.mjs';
import { growthView, structureOf, chopsView } from '../../lib/slop/view.mjs';
import { activeWaivers } from '../../lib/slop/waivers.mjs';
import { effectiveRules, primeRules, ruleTable } from '../../lib/slop/check.mjs';
import { copyAtMainA } from '../../lib/slop/runend.mjs';
import { lintersFiles, lintersView } from '../../lib/slop/linters.mjs';
import { storeView, primeStore, foundPlan, acceptPlan, undoPlan, noteWritten } from '../../lib/slop/rulestore.mjs';
import { atomicWriteAsync } from '../../lib/atomic.mjs';
import { REFUSAL_DAYS } from '../../lib/scope.mjs';

const DAY = 864e5;
export default cx => {
  // refusedOf: the core's refusals, followed in memory (lib/slop/store.mjs; the Records and Docs pages read them too)
  const { o, fail, one, st, rec, runsOf, policyOf, refusedOf, metaCli, cliFail, track, asRefresher, gitSig } = cx, files = p => [...slopFiles(p.state), growthFile(p.state)];
  const known = async (f, dflt = null) => { try { return await f(); } catch { return dflt; /* a view that cannot be read is "not known" in the header: its own page says what is wrong */ } };
  // the lanes whose state says their work is on main. lanesState leaves the archived ones out: their records say it (124 refusals of runs that
  // had ended done came back as open the moment their lane was archived)
  function landedIn(world) {
    const on = new Set(lanesState(world).filter(s => ['idle', 'finished', 'waits-you'].includes(s.state) && s.facts.some(f => ['work', 'delivery'].includes(f.key) && f.tone === 'green')).map(s => s.lane));
    return l => on.has(l) || world.items[laneIdIn(l, world.home?.id)]?.state === 'archived';
  }
  // the header asks for no scan (dash-process P3): the instruction view is the one kept
  async function header(p) {
    await prime({ files: [...testsFiles(p.state), ...files(p)] });
    const { policy: pol } = policyOf(p), on = pol.slop.enabled, world = on ? await known(() => cx.use('lanes').worldOf(p)) : null, ins = cx.use('context').insCache(p).v, since = Date.now() - REFUSAL_DAYS * DAY;
    return { project: p.name, slop: on, voice: pol.voice, growth: { net: readGrowth(p.state)?.net ?? null, limit: growthLimit(pol) }, ...pageChips({
      ins: ins?.error ? null : ins, tests: await known(() => cx.use('tests').testedView(p.state)), advice: await known(() => cx.use('spend').adviceOf(p)),
      holds: world ? await known(() => openHolds(p.state, { facts: world }), []) : [],
      refusals: world ? await known(async () => openRefusals((await refusedOf(p)).filter(r => Date.parse(r.at) >= since), runsOf(st(p)), { landed: landedIn(world) }), []) : [] }) };
  }
  // held: the queued runs that wait for room, as the queue's own walk said it (the kept plan; null: not walked yet)
  async function growth(p) {
    const [[points]] = await Promise.all([logRows([slopLogs(p.state).landings]), prime({ files: files(p) })]), g = growthView(readGrowth(p.state), policyOf(p).policy, points);
    const up = g.limit && g.net > g.limit ? cx.use('lanes').planOf(p).upnext : [];
    let structure; try { structure = structureOf(slopSeries(p.state).days); } catch (e) { structure = { error: String(e.message).slice(0, 200) }; }   // a torn series.json is said in the chart's place
    return { ...g, held: up?.filter(u => u.terms?.some(t => t.startsWith('growth: '))).map(u => ({ id: u.id, label: u.label })) ?? null, structure };
  }
  async function chops(p) {
    const { landings, chops: log } = slopLogs(p.state), [points, rows] = await logRows([landings, log]), world = cx.use('lanes').worldOf(p);
    return { ...chopsView(chopsOf(p.state, rows), policyOf(p).policy, { world, lanes: lanesState(world, { all: true }), points }), acting: acting(p) };
  }
  // S4: the published copy of the rules at main's tip, so a row says what the PR job runs, as the CLI's does. Kept until main's refs move, and for
  // 10 minutes at most (a project in a subfolder, or in a worktree, shows no refs): its two starts of git are half a second, and a GET starts none
  const copies = new Map();   // project -> { sig, text (a promise) }
  async function publishedCopy(p) {
    const sig = [p.root, await gitSig(p), Math.floor(Date.now() / 600e3)].join('|'), c = copies.get(p.name);
    if (c?.sig === sig) return c.text;
    const text = track(asRefresher(() => copyAtMainA(p.root, { main: p.deliverables?.main, remote: p.deliverables?.remote })));
    copies.set(p.name, { sig, text });
    return text;
  }
  // slop-rules-ui S1 (RM-39): every rule of the project with its levels, its patch, its 30 days of findings and waivers, what came of a model rule's
  // findings. The same reads as `norn slop rules` (lib/slop/cli.mjs), so both print the same rows; the logs are followed in memory: a GET stats
  // them, reads none whole. S3: files = the store as the page shows it (lib/slop/rulestore.mjs storeView): the hand-edit notices, each rule's
  // history; the table rows stay the CLI's. linters: the pinned tools' own rules by the level this project gives them
  async function rules(p) {
    const { checks: cf, answers: af } = slopLogs(p.state), [[checks, answers]] = await Promise.all([logRows([cf, af]), prime({ files: [...files(p), ...lintersFiles()] }), primeRules(p.project_dir), primeStore(p.state, p.project_dir)]);
    const copy = p.project_dir && p.root ? await publishedCopy(p) : null, { v } = cx.use('context').insAsk(p);
    const open = openHolds(p.state, { facts: cx.use('lanes').worldOf(p) }).flatMap(h => h.blocks.map(b => ({ rule: b.rule, msg: b.msg, branch: h.branch })));
    return { ledger: v?.rules?.counts ?? null, table: ruleTable({ projectDir: p.project_dir, checks, waivers: activeWaivers(p.state), handed: handedOf(checks, answers, { since: Date.now() - 30 * DAY }), copy }),
      files: storeView({ projectDir: p.project_dir, state: p.state, items: st(p).items }), linters: lintersView(open, { rules: effectiveRules({ projectDir: p.project_dir }) }) };
  }
  const PARTS = { header, growth, chops, rules };
  async function part(url) {
    const p = one(url), name = url.searchParams.get('part');
    if (!Object.hasOwn(PARTS, name)) throw fail(400, `part is one of ${Object.keys(PARTS).join(', ')}`);
    const v = await PARTS[name](p);
    return name === 'header' ? v : { project: p.name, slop: policyOf(p).policy.slop.enabled, [name]: v };
  }

  // only the machine's own dashboard starts a run (as the speed-fix lane's: a second one over the same state, or a test's, never does); a look reads
  // main and a start makes a lane, so one at a time, however many taps come
  const chopCli = o.chopCli ?? (o.metaRoot && o.registered !== false ? metaCli : null);
  let busy = null;   // the act under way { project, act }: the card says it in every tab (its part and the sig carry it), so no repaint offers Start again meanwhile
  const acting = p => (busy?.project === p.name ? busy.act : null);
  async function chopAct(p, { act, target, why }) {
    const said = typeof why === 'string' ? why.trim() : '';
    if (!['find', 'start', 'skip'].includes(act)) throw fail(400, 'act is find, start or skip');
    if (act === 'skip' && !said) throw fail(400, 'why is required: it is kept with the target that stays');
    if (act !== 'find' && typeof target !== 'string') throw fail(400, 'target is the key of the chop shown');
    if (!chopCli) throw fail(409, "this dashboard is not the machine's own (norn dash): it starts no chop");
    if (busy) throw fail(409, `the last look for a chop is still running (${busy.project})`);
    busy = { project: p.name, act };
    try {
      const r = await chopCli(['slop', 'chop', ...{ find: [], start: ['--start', '--target', target], skip: ['--skip', said, '--target', target] }[act], '--project', p.file, '--as', 'owner']);
      if (r.code === 3) throw fail(409, r.err.trim().split('\n').at(-1).replace(/^refused: /, '').replaceAll('`', ''));   // another target now, or the one before is still on its way; the error line is plain text
      if (r.code) throw cliFail(r);
    } finally { busy = null; }
    await cx.pollStore(p).catch(() => { /* the next poll reads the new run */ });
    return { ok: true };
  }
  // slop-rules-ui S3 (RM-39): the rule files' store acts - found (the first run: every rule file as it is), accept (a hand edit of one file:
  // its difference) and undo (one decision's change of one rule, back through overridePlan, the switch's writer). Each is ONE decision
  // of lane slop-rules first, then the file (undo only) and the store of Norn's last write. The owner's why is required
  async function storeAct(p, data) {
    if (!p.project_dir) throw fail(400, 'the slop rule files are in a project folder: this project has none');
    const why = typeof data.why === 'string' ? data.why.trim() : '', q = { projectDir: p.project_dir, state: p.state, items: st(p).items };
    if (!why) throw fail(400, 'why is required: the decision keeps your reason');
    let x; try { x = data.act === 'found' ? foundPlan(q) : data.act === 'accept' ? acceptPlan({ ...q, file: String(data.file ?? '') }) : data.act === 'undo' ? undoPlan({ ...q, id: String(data.id ?? ''), dec: String(data.dec ?? '') }) : null; } catch (e) { throw fail(e.status ?? 400, e.message); }
    if (!x) throw fail(400, 'act is found, accept or undo');
    const d = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'slop-rules', question: x.slop ? `slop rule ${x.slop.id}` : `slop rule files ${data.act === 'found' ? 'as found' : 'edited by hand'}`, choice: x.choice, why: why.slice(0, 600),
      ...(x.slop ? { slop_rule: x.slop, undo: String(data.dec) } : x.data) } });
    if (x.slop) await atomicWriteAsync(x.file, x.text);
    if (x.copy) await atomicWriteAsync(x.copy.file, x.copy.after);   // slop-rules-ui S4: the published copy, beside the patch
    await noteWritten(p.state, p.project_dir, x.names ?? ['overrides.json'], d.id, { found: data.act === 'found' });
    return { ok: true, decision: d.id };
  }
  return {
    routes: {
      'GET /api/slop': ({ url }) => part(url),
      'POST /api/slop/chop': Object.assign(({ data }) => chopAct(cx.projectOf(data), data), { free: true }),   // free: the child waits on no write of this server
      'POST /api/slop/rules': ({ data }) => storeAct(cx.projectOf(data), data),
    },
    // one stat for each file the parts read (dash-speed S11a): a change is the stream's part slop (this page and the header)
    sig: p => Promise.all([...testsFiles(p.state), ...files(p), ...Object.values(slopLogs(p.state))].map(f => cx.statSig(f))).then(xs => ({ slop: [...xs, acting(p)].join('|') })),
  };
};
