// The Docs page's routes (PLAN-W9 3.4, stage D6): the one reader (GET /api/docs: the list, one file, Docs > Rules, Docs > Guarantors),
// cut from the Context module's instruction scan (cx.use('context'): never scanned in a request) and the project's docs. The project's
// doc list (docsList) and the path key the Inbox matches files by (fwdLow) are written here. S5: POST /api/curate, the open file's "Curate
// this file" (one read-only run, its result one card in the Inbox). H6c: POST /api/docs/propose, Docs > Rules' "Propose a guarantor" (one read-only run through the CLI), and each row's
// proposal on the Rules part. server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import path from 'node:path';
import { existsS, readText, readJsonS, readdirA, statS, prime } from '../../lib/fsnap.mjs';
import { HOOK_RULES, hookRules } from '../../lib/scope.mjs';
import { slopLogs, breakChecks } from '../../lib/slop/host.mjs';
import { logRows } from '../../lib/slop/store.mjs';
import { firedOf } from '../../lib/slop/homes.mjs';
import { registerDraftCard, registerDraftFile, draftFiles, proposalCards, proposalsDir, jobFile, curationOf, curateGuard, writeCuration, FIX_LANE, PROPOSE_STAGE } from '../../lib/fixer.mjs';
import { ordersInForce } from '../../lib/inforce.mjs';
import { duplicateIn } from '../../lib/runs.mjs';
import { loadRegister } from '../../lib/slop/register.mjs';
import { paragraphs, sectionsOf, keepSection } from '../../lib/instructions.mjs';
import { paraMarks } from '../../lib/readev.mjs';
import { realPathA } from '../../lib/config.mjs';
import { docsList as docsListOf, filesAbove, findingsPerFile, fileLines, rulesPart, guarantorsPart, proposeStates } from '../docparts.mjs';
import { SUB_CAP } from '../subviews.mjs';

export default cx => {
  const { o, fail, one, read, refusedOf, st, runsOf, rec, policyOf, metaCli, cliFail, machineFile } = cx;
  const docsList = p => (p.docs || []).map((d, i) => ({ i, tab: d.tab, path: d.path, exists: existsS(d.path) }));
  function insFile(p, id) {
    const c = cx.use('context').insCache(p);   // the kept view: the GET that shows it asked (docsAt)
    if (!c.v) throw fail(503, 'The first instruction scan of this project is still running');
    const v = c.v, r = v.rows.find(x => x.id === id && x.exists);
    if (!r) throw fail(404, 'No such instruction file');
    const ev = v.evidence?.files?.[r.id] ?? null;   // META-TEND P5: read / cite marks per paragraph; the file's own findings (the list part is capped)
    const text = read(r.path, null);   // doc-findings-view S1: + each line's own age (the scan's runs) and the sections (a pure cut of the text)
    return { ...r, text, sections: text === null ? null : sectionsOf(text), ages: c.ages.get(r.id) ?? null, paras: c.paras.get(r.id)?.map(x => ({ ...x, ...paraMarks(x, ev) })) || null, evidence: ev, read_days: v.evidence?.window_days ?? null,
      findings: findingsOn(v, r.path) };
  }
  // META-UX-BUILD S3: Docs = the one reader. The list = the project's docs + every file of the ONE instruction scan (insCache: served at
  // once, never scanned in the request; pending before the first scan lands), grouped and capped (docparts.mjs). ?part=file&file=<key>:
  // one file - a scan row (its paragraphs with ages) or a project doc (its paragraphs), with the findings that have a place in it, the
  // same ones the list counts. A project doc the scan also lists opens as that scan file.
  const fwdLow = s => String(s ?? '').replace(/\\/g, '/').toLowerCase();
  const findingsOn = (v, file) => findingsPerFile(v).get(fwdLow(file)) ?? [];
  // RM-34: two more Docs keys (purpose.mjs writes them): brief:<file> = a file of the project's briefs_dir, doc:<path> = a file under the
  // project root (a roadmap item's doc: link). Anything that leaves those folders is no key (null: the plain lookup then 404s).
  function docKeyPath(p, key) {
    const b = String(key).match(/^brief:([^\\/]+)$/), d = String(key).match(/^doc:(.+)$/);
    const inside = (dir, f) => { const r = path.relative(dir, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r) ? f : null; };
    return b ? inside(cx.use('lanes').briefsDirOf(p), path.join(cx.use('lanes').briefsDirOf(p), b[1])) : d && p.root ? inside(path.resolve(p.root), path.resolve(p.root, d[1])) : null;
  }
  const HOOK_WHAT = Object.fromEntries(Object.entries(HOOK_RULES).map(([id, h]) => [id, h.what])), HOOK_FIXED = Object.keys(HOOK_RULES).filter(id => !HOOK_RULES[id].policy);
  // doc-findings-view H4b: a PH- row's words are its file's explain (a file that does not load: the kind's words; the hook refuses naming it);
  // what a check stopped or found, and when last: the refusals and the stored slop checks, both logs followed in memory. The checks as the ledger
  // counts them (breakChecks: without what came to main as it was): one rule had 97 here and 11 on Docs > Rules
  const ownWhat = p => { try { return Object.fromEntries(hookRules(p.project_dir).map(r => [r.id, r.explain])); } catch { return {}; /* see above */ } };
  async function guarantorsAt(p, v) {
    const [refusals, [rows]] = await Promise.all([refusedOf(p), logRows([slopLogs(p.state).checks])]), checks = breakChecks(p.state, { checks: rows, facts: cx.use('lanes').worldOf(p) });
    return guarantorsPart(v, { what: { ...HOOK_WHAT, ...ownWhat(p) }, fired: firedOf({ refusals, checks }), fixed: HOOK_FIXED }).guarantors;
  }
  async function docsAt(p, url) {
    // dash-process P3: the list, Rules, Guarantors and a Docs file ask for the scan (insAsk); a file a lane or a run links (path:, brief:,
    // doc: keys, the Lanes page and the feed) reads the kept view and asks nothing
    const name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit')), linked = name === 'file' && /^(path|brief|doc):/.test(url.searchParams.get('file') ?? '');
    const c = linked ? cx.use('context').insCache(p) : cx.use('context').insAsk(p);
    if (name === null) return { project: p.name, ...docsListOf({ v: c.v, docs: docsList(p), limit: Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP }),
      pending: !c.v && !c.error, refreshing: c.busy, error: c.v ? null : c.error, sig: cx.use('context').insSig(p.name) };
    // doc-findings-view H3: Docs > Rules and Docs > Guarantors, cut from the same stored scan (pending: null until it lands)
    // H6: the register draft's card rides on Rules, the guarantor proposals' cards on Guarantors (fixer.mjs keeps them in the state folder)
    if (name === 'rules') { const proposals = await proposalsAt(p), draft = await draftAt(p); return { rules: c.v ? rulesPart(c.v) : null, draft, proposals }; }   // H6c: + each row's proposal
    if (name === 'guarantors') return { guarantors: c.v ? await guarantorsAt(p, c.v) : null, proposals: proposalCards(p.state) };
    if (name !== 'file') throw fail(400, `unknown part ${name} (file, rules, guarantors, or none for the list)`);
    return { doc: await docFile(p, c, String(url.searchParams.get('file') ?? '')) };   // the page merges it as d.doc (d.file = its key)
  }
  // H6c: each register row's guarantor proposal (docparts proposeStates) from the propose runs of the state, their job files beside their
  // briefs and the kept proposals - every file read on fs.promises first (prime), so the GET makes no sync read and starts no process
  const proposeRuns = p => runsOf(st(p)).filter(r => r.data?.lane === FIX_LANE && r.data.stage === PROPOSE_STAGE && r.data.brief);
  async function proposalsAt(p) {
    const runs = proposeRuns(p), dir = proposalsDir(p.state), kept = (await readdirA(dir)).filter(e => e.name.endsWith('.json')).map(e => path.join(dir, e.name));
    await prime({ files: [...kept, ...runs.map(r => jobFile(r.data.brief))] });
    return proposeStates(runs.map(r => ({ id: r.id, state: r.state, end: !!r.end, at: r.created, job: readJsonS(jobFile(r.data.brief)) })), kept.map(readJsonS));
  }
  // the register draft's card: the kept draft, then the files it quotes (its card counts what still stands in them), primed too
  async function draftAt(p) {
    const f = registerDraftFile(p.state); await prime({ files: [f] }); await prime({ files: [...draftFiles(p, readJsonS(f)).values()] });
    return registerDraftCard(p);
  }
  // H6c (PLAN-HOMES s.4 "How a guarantor is proposed"): "Propose a guarantor" on a register row with no guarantor = `norn register propose
  // <row> --queue`: the CLI writes the brief and its job file and starts or queues ONE read-only run (detached: its end is the tick's
  // `norn fix keep`, which keeps the card on Guarantors). Free (outside the serial queue: the CLI child waits on no write of this server, as
  // the adopt scan); one at a time as the CLI's own refuseHeld - the state's in-flight propose run, and `asking` for a second tap while the
  // first CLI still runs (its run is not recorded yet). o.proposeCli: a test's CLI (the real one would start a real run).
  const asking = new Set();
  async function propose(p, data) {
    const id = String(data.row ?? '');
    let reg; try { reg = loadRegister(p.project_dir); } catch (e) { throw fail(409, e.message); }
    const row = reg?.rows.find(x => x.id === id);
    if (!row) throw fail(404, `no register row ${id || '(none named)'}: reload the Rules view`);
    if (row.guarantor?.kind) throw fail(409, `${id} has a guarantor (${row.guarantor.kind} ${(row.guarantor.ids || []).join(', ')}): Docs > Guarantors shows it`);
    const held = duplicateIn(proposeRuns(p), { lane: FIX_LANE, stage: PROPOSE_STAGE, kind: 'audit' });
    if (held || asking.has(p.name)) throw fail(409, held ? `proposal run ${held.id} is ${held.state}: one proposal at a time, start this one after it` : 'a proposal run is starting: one proposal at a time');
    asking.add(p.name);
    try {
      const r = await (o.proposeCli ?? metaCli)(['register', 'propose', id, '--queue', '--json', '--project', p.file, '--state', p.state, ...(machineFile ? ['--machine', machineFile] : []), ...(o.budgetFile ? ['--budget', o.budgetFile] : []), '--as', 'dashboard']);
      if (r.code) throw cliFail(r);
      let j; try { j = JSON.parse(r.out.trim().split(/\r?\n/).at(-1)); } catch { throw fail(502, `norn register propose gave no JSON line: ${r.out.slice(0, 200)}`); }
      return { ok: true, row: id, run: j.run, queued: !!j.queued, kind: j.kind ?? null };
    } finally { asking.delete(p.name); }
  }
  // doc-findings-view S5: "Curate this file" (the reader's head) = ONE decision + ONE directive; the tick starts the directive's one read-only run (lib/fixer.mjs), whose
  // result is one card in the Inbox. A file that is being curated answers with the order it has
  async function curate(p, data) {
    const f = await docFile(p, cx.use('context').insCache(p), String(data.file ?? ''));
    if ((!f.id && !/^doc-\d+$/.test(f.key ?? '')) || f.image || f.code || !f.sections) throw fail(400, 'Curate takes an instruction file of the scan or a project doc (a markdown file)');
    const own = curateGuard(f);   // Q3 A: the owner's home files and Norn's prompts are shown, and sent only on their own tap
    if (own && data.tap !== true) throw fail(403, `${path.basename(String(f.path))} is ${own}: it is curated only on your own tap`);
    const cur = curationOf(f, { keep: (s, text) => keepSection(text, s) }), was = ordersInForce(st(p).items, Date.now()).find(i => i.data.curate === cur.file);
    if (was) return { ok: true, id: was.data.fixall, directive: was.id, again: true };
    const usage = await curateUsage(p), has = `${cur.sections.length} section(s), ${cur.findings.length} finding(s)`;
    const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: FIX_LANE, question: `Curate ${cur.file} on ${p.name}: ${has}`, choice: `draft its change${own ? ` (${own}: tapped)` : ''}`,
      why: `The owner's tap on "Curate this file" approves ONE read-only run (${usage}). It drafts the file's whole change by the rulings (DEC-b-226 Q1 A, Q-b-111 Q2 A+C, Q3 A) and edits nothing; it lands only on Apply on its result card.`, curate: cur.file, usage, ...(own ? { tap: own } : {}) } });
    const d = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { via: 'dashboard', curate: cur.file, fixall: r.id,
      text: `Curate ${cur.file} (${r.id}): the engine starts ONE read-only run by code (${usage}); it drafts the file's whole change (${has}, the owner's rulings) and edits nothing; the owner applies it on its one result card. A check-in does nothing for it.` } });
    await writeCuration(p.state, d.id, cur);
    return { ok: true, id: r.id, directive: d.id, again: false };
  }
  // what a tap approves: one docs-class run as Settings routes it today, at the class's measured median cache reads (7 days)
  async function curateUsage(p) {
    const { primeCost, classesFor } = cx.use('spend'); await primeCost([p]);
    const e = policyOf(p).policy.executors?.docs ?? {}, c = classesFor(p, Date.now()).byClass.filter(x => x.project === p.name && x.class === 'docs').sort((a, b) => b.measured - a.measured)[0];
    return `docs work${e.executor ? `: ${[e.executor, e.model, e.effort].filter(Boolean).join(' ')}` : ''}; ${c?.measured ? `the median docs run is ~${(c.cache_read.median / 1e6).toFixed(1)} M cache reads, ${c.measured} runs in 7 days` : 'no measured docs run in 7 days'}`;
  }
  // RM-36: a file a run touched (the feed's activity view) opens in the reader by its path - judged as GET /api/file judges it (show-roots
  // R1: the controller's pathOk on the fold's roots, rootsOf; its refusals in PIC_FAIL's words: a secret place below a root is refused too);
  // a source file is shown as one code block
  async function pathDoc(p, v, key) {
    const ctl = cx.use('controller'), f = key.slice(5), above = filesAbove(v).has(fwdLow(f)) ? [await realPathA(path.dirname(f))] : [];   // the list's file of a folder above: it alone, its folder stays closed
    const ok = await ctl.pathOk([...await ctl.rootsOf(p), ...above], f), real = ok.real;
    if (ok.why) throw fail(...ctl.PIC_FAIL[ok.why]);
    if (!real) throw fail(404, 'File not found');
    // lane-outputs: an image (a lane's shots/*.png) is shown, not read as text - the page loads it from GET /api/file (same roots)
    if (cx.use('controller').IMAGE[path.extname(real).slice(1).toLowerCase()]) { if (!statS(real)?.isFile()) throw fail(404, 'File not found'); return { key, name: path.basename(real), path: real.split('\\').join('/'), image: true, text: '', lines: 0, paras: null, findings: [] }; }
    const text = read(real, null);
    if (text === null) throw fail(404, 'File not found');
    const md = /\.(?:md|markdown|txt)$/i.test(real);
    return { key, name: path.basename(real), path: real.split('\\').join('/'), text, lines: fileLines(text).length, sections: md ? sectionsOf(text) : null, paras: null, findings: [], ...(md ? {} : { code: path.extname(real).slice(1).toLowerCase() || 'text' }) };
  }
  async function docFile(p, c, key) {
    if (key.startsWith('path:')) { const r = (c.v?.rows || []).find(x => x.exists && fwdLow(x.path) === fwdLow(key.slice(5))); return r ? { ...await docFile(p, c, r.id), key } : pathDoc(p, c.v, key); }   // doc-findings-view S2: a scan file by its path opens as its row
    const kp = docKeyPath(p, key);   // RM-34: a lane's brief / its item's doc (the Lanes page's source links)
    if (kp) { const text = readText(kp); if (text === null) throw fail(404, 'No such file');
      return { key, name: path.basename(kp), path: kp, text, lines: fileLines(text).length, sections: sectionsOf(text), paras: paragraphs(text, null), findings: findingsOn(c.v, kp) }; }
    const m = key.match(/^doc-(\d+)$/), d = m ? docsList(p)[Number(m[1])] : null;
    if (m && !d?.exists) throw fail(404, 'No such doc');
    const row = (c.v?.rows || []).find(r => r.exists && (d ? fwdLow(r.path) === fwdLow(d.path) : r.id === key));
    if (row) return { ...insFile(p, row.id), key: row.id };
    if (!d) { if (!c.v) throw fail(503, 'The first instruction scan of this project is still running'); throw fail(404, 'No such file'); }
    const text = read(d.path, null) ?? '';
    return { key, name: d.tab, path: d.path, text, lines: fileLines(text).length, sections: sectionsOf(text), paras: paragraphs(text, null), findings: findingsOn(c.v, d.path) };
  }
  return {
    routes: {
      'POST /api/curate': ({ data }) => curate(cx.projectOf(data), data),   // S5
      'POST /api/docs/propose': Object.assign(({ data }) => propose(cx.projectOf(data), data), { free: true }),   // H6c
      'GET /api/docs': async ({ url }) => { const p = one(url), kp = docKeyPath(p, url.searchParams.get('file') ?? ''); if (kp) await prime({ files: [kp] }); return docsAt(p, url); },   // META-UX-BUILD S3
    },
    share: { docsList, fwdLow, docFile },
  };
};
