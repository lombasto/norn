// The Settings page's routes (PLAN-W9 3.4, stage D9): the page (budget + policy rows, profiles, capacity, routing, Settings > Sync), the
// save with its schedule step, the review, the capacity Undo, the models refresh, the notify test (`free`: outside the serial POST queue,
// as before) and Settings > Sync's POSTs. Shares the save path (the chat's default, the advice tap, the guarantor switch) and the
// profile / catalogue helpers Context and the shell read. The sync loop itself is the core's (close awaits its step before the kids).
// server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { genWhyNot } from '../../lib/setup.mjs';
import { profileChoices, profileChanges, getProfile, loadProfiles, COSTS } from '../../lib/profiles.mjs';
import { billingChoices } from '../../lib/billing.mjs';
import { floorOf, replayReportFile, replayScoresOf } from '../../lib/floor.mjs';
import { atomicWriteAsync as atomicA } from '../../lib/atomic.mjs';
import { settingsView, applySettings, generatedLines, rewriteMarked, withDefaults, merged, split, SECTIONS, writeBudgetAsync, onlyChanged, floorChanges, checkinBelowFloor, checkinNotJudged, retiredExecutors, capOfExecutor, getPath, WORK_CLASSES } from '../../lib/policy.mjs';
import { classOfRun } from '../../lib/workclass.mjs';
import { endEv } from '../../lib/runchain.mjs';
import { homeOf as homeIdOf } from '../../lib/records.mjs';
import { hbPath, STALE_MS } from '../../lib/heartbeat.mjs';
import { SHARE_KEY, RESERVE, shareOf } from '../../lib/share.mjs';
import { executorExtra, capsOfRun } from '../../lib/executors.mjs';
import { loadCatalogue, loadCatalogueA, listNames, listOf, listWords, availability, fallbackKey, listTime, ranOn, ranDiffers } from '../../lib/models.mjs';
import { notify as sendNotice, batchHours, ntfyServer, defaultTransport as notifyTransport } from '../../lib/notify.mjs';
import { statA, prime } from '../../lib/fsnap.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { syncWork as syncWorker } from '../syncwork.mjs';

export default cx => {
  const { o, fail, hash, str, st, stAsync, runsOf, rec, read, readA, one, projectOf, settingsState, metaCli, machine, machineFile, metaRootDir, platform } = cx;
  // configured typed executors: names, cap defaults, enabled (META-EXEC-S1, META-AGNOSTIC-EXEC); fair-slots item 8: projects = every
  // registered project (they share this machine's Claude pool): Settings > Capacity has a reserve + a ceiling row for each, on one
  // screen, whichever project's Settings is open
  // settings-models S4: the catalogue of the project's state home (its live lists), read on fs.promises by the Settings GET (catalogueOf)
  const cats = new Map(), catHome = p => path.dirname(path.resolve(p.state));
  const catalogueOf = async p => { const h = catHome(p), c = await loadCatalogueA(h); cats.set(h, c); return c; };
  const exExtra = p => ({ ...executorExtra(p), project: p, projects: cx.projects.map(x => x.name).sort(), catalogue: cats.get(catHome(p)) ?? loadCatalogue() });   // project: a typed executor's own model (a blank row's words)
  // fair-slots item 8c: the Claude pool per registered project, counted as capacity.mjs capacityView counts it (using = a running,
  // non-interactive run on the Claude cap with a fresh heartbeat; queued = a queued one on it) but on fs.promises: capacityView's
  // existsSync / statSync would be sync reads in a GET (DEC-338, tests/dash-async-census)
  const onClaudeCap = d => d.kind !== 'checkin' && capsOfRun(d).includes('max_claude_workers');
  async function capacityOf() {
    const budget = JSON.parse((await readA(o.budgetFile, '{}')) || '{}'), now = Date.now();
    const rows = await Promise.all(cx.projects.map(async p => {
      const rs = runsOf(await stAsync(p)), sh = shareOf(budget, p.name), live = rs.filter(r => r.state === 'running' && r.data.kind !== 'interactive' && onClaudeCap(r.data));
      const beats = await Promise.all(live.map(r => statA(hbPath(p.state, r.id)).then(x => x?.mtimeMs ?? Date.parse(r.created))));
      return { project: p.name, reserved: sh.reserve, using: beats.filter(t => now - t <= STALE_MS).length, queued: rs.filter(r => r.state === 'queued' && onClaudeCap(r.data)).length, ceiling: sh.ceiling };
    }));
    return { cap: Number.isInteger(budget.max_claude_workers) ? budget.max_claude_workers : null, rows: rows.sort((a, b) => a.project.localeCompare(b.project)) };
  }
  async function regenerate(p, m) {
    const lines = generatedLines(m, exExtra(p)), done = [];
    for (const f of p.policy_targets || []) {
      const t = await readA(f, null); if (t === null) continue;
      const r = rewriteMarked(t, lines); if (r.changed.length) { await atomicA(f, r.text); done.push(f); }
    }
    return done;
  }
  // settings-models S5: the list each harness stands on (Settings > Executors & models, one line each); Refresh now = a POST that runs
  // `norn models refresh` for the project's state home (o.refreshModels: a test's stand-in) and reads the catalogue again
  const modelLists = p => { const cat = exExtra(p).catalogue; return listNames(cat).map(h => { const l = listOf(cat, h); return { ...l, text: listWords(cat, l) }; }); };
  const refreshModels = o.refreshModels ?? (p => metaCli(['models', 'refresh', '--state', p.state], { timeout: 90000 }));
  async function modelsRefresh(p) {
    const r = await refreshModels(p);
    if (r?.code) throw fail(500, `models refresh failed: ${(r.err || r.out || '').trim().split(/\r?\n/)[0] || `exit ${r.code}`}`);
    await catalogueOf(p);
    return { ok: true, lists: modelLists(p) };
  }
  // S5: a model the account is not offered (models.mjs availability: a good list only) in the review's words, the fallback named
  const notOfferedText = (a, pol) => { const k = fallbackKey(a); return `${a.label} is not offered to this account (list of ${listTime(a.at)}); ${k ? `a run that asks for it takes ${k} (${getPath(withDefaults({ policy: pol }), k) ?? 'unset'})` : 'pick an offered model'}`; };
  const MODEL_KEY = /^(policy\.executors\.[a-z_]+\.model|policy\.checkin\.merge_model|(checkin|checkin_minor|chat|claude|worker_min)_model)$/;
  function settingsInfo(p) {
    const s = settingsState(p);
    const quietRule = o.quietFile ? read(o.quietFile).split(/\r?\n/)[0] || '(rules file empty)' : '(no rules file)';
    const targets = (p.policy_targets || []).map(f => { const t = read(f, null); return { file: f, exists: t !== null, markers: t === null ? [] : [...t.matchAll(/<!-- policy:([a-z_.]+) -->/g)].map(m => m[1]) }; });
    return { project: p.name, title: p.title ?? null, version: s.version, files: { machine: o.budgetFile, project: p.file },
      settings: settingsView(s.view, { quietRule, quietFile: o.quietFile, ...exExtra(p) }), sections: SECTIONS, generated: generatedLines(s.view, exExtra(p)), targets,
      // F-6: each profile as Settings changes for this project's executors + role agents - the form is filled, Save stays the human step
      profiles: profileChoices(profileFor(p, s)), profile_now: profileNow(p, s), billing: billingChoices(), billing_now: s.budget?.billing ?? null,
      notify: notifyInfo(p), capacity_undo: capUndoOf(p, s), checkin_below: checkinBelowFloor(s.view), model_lists: modelLists(p),
      checkin_unjudged: checkinNotJudged(s.view, unjudgedOf(p)) };   // + capacity (capacityOf, async) at the route; RM-26: checkin_below = the Settings notice while a check-in setting is below the floor; S12: checkin_unjudged = the "not judged" one
  }
  // RM-b-106 S12: what checkinNotJudged reads - the replay scores (the route reads the report first through readA: a lookup here) and the project's own executors
  const unjudgedOf = p => ({ scores: replayScoresOf(p.state), executors: p.executors });
  // settings-models S6: what each work class really ran on - the last RAN_N ended runs of the class in this project (classOfRun: the
  // stamped class, else inferred), grouped by the model they ran on (the end record's resolved id, else the model the launch asked
  // for), and whether the most used one differs from what the row names or resolves to. The records on fs.promises (stAsync).
  // settings-speed S1: each class's last RAN_N models once per fold and settings version (an append makes a new fold, a save a new
  // version): the sort of every ended run was 7 ms of each warm GET live (2,500 runs)
  const RAN_N = 20, rowOf = (pol, c) => { const e = pol.executors?.[c] ?? {}; return { executor: e.executor ?? '', model: e.model ?? '', effort: e.effort ?? '' }; };
  const lastRan = new WeakMap();
  function ranByClass(p, fold, version) {
    const k = lastRan.get(fold); if (k?.version === version) return k.by;
    const pol = withDefaults(settingsState(p).view).policy, at = r => endEv(r)?.ts ?? r.updated;
    const ended = runsOf(fold).filter(r => r.end && r.state !== 'running' && r.state !== 'queued').sort((a, b) => String(at(b)).localeCompare(String(at(a))) || b.id.localeCompare(a.id, 'en', { numeric: true }));   // the newest first (same ms: the later id)
    const by = Object.fromEntries(Object.keys(WORK_CLASSES).map(c => [c, ended.filter(r => classOfRun(r.data, pol).class === c).slice(0, RAN_N).map(r => r.end.model || r.data.model || null)]));
    lastRan.set(fold, { version, by }); return by;
  }
  async function routingRuns(p, info) {
    const cat = exExtra(p).catalogue, by = ranByClass(p, await stAsync(p), info.version);
    return Object.fromEntries(Object.keys(WORK_CLASSES).map(c => {
      const runs = ranOn(cat, by[c]), row = info.settings.find(s => s.key === `policy.executors.${c}.model`), rowModel = row?.value || row?.resolves?.model || '';
      return [c, { n: by[c].length, runs, differs: ranDiffers(cat, runs, rowModel) }];
    }));
  }
  // S6: every other registered project's routing (its project file + the machine budget, on fs.promises), the rows that differ from
  // this one's counted; the page compares them and fills the form from one ("Copy model and effort from"), it saves nothing
  async function routingPeers(p) {
    const others = cx.projects.filter(q => q.name !== p.name).sort((a, b) => a.name.localeCompare(b.name));
    if (!others.length) return [];
    const budget = JSON.parse((await readA(o.budgetFile, '{}')) || '{}'), mine = withDefaults(settingsState(p).view).policy;
    return (await Promise.all(others.map(async q => {
      const t = await readA(q.file, null); if (t === null) return null;
      const pol = withDefaults(merged(budget, JSON.parse(t).policy)).policy;
      const rows = Object.fromEntries(Object.keys(WORK_CLASSES).map(c => [c, { label: WORK_CLASSES[c], ...rowOf(pol, c) }]));
      const differs = Object.keys(WORK_CLASSES).filter(c => ['executor', 'model', 'effort'].some(f => rows[c][f] !== rowOf(mine, c)[f])).length;
      return { name: q.name, differs, rows };
    }))).filter(Boolean);
  }
  // fair-slots item 8d: every save that changes a project's reserve or ceiling records a "capacity" decision with the keys' values
  // before and after (null = unset); the latest one, while its values are still in force, offers an Undo: the before-values written back
  // through the same save path (validated again, recorded again with `undoes`). An Undo is not itself undone (save again instead).
  const CAP_Q = 'capacity';
  const capRec = i => i.kind === 'decision' && i.data?.lane === 'settings' && i.data?.question === CAP_Q;
  const decNum = i => Number(i.id.split('-').pop());
  const capWord = (k, v) => { const [, proj, f] = k.split('.'); return `${proj} ${f === RESERVE ? 'reserve' : 'max'} ${v ?? 'unset'}`; };
  const capWords = (from, to) => Object.keys(to).map(k => `${capWord(k, from[k])} -> ${to[k] ?? 'unset'}`).join(', ');
  const rawOf = (b, k) => getPath(b, k) ?? null;
  function capUndoOf(p, s = settingsState(p)) {
    const d = Object.values(st(p).items).filter(capRec).sort((a, b) => decNum(b) - decNum(a))[0];
    if (!d || d.data.undoes || !Object.entries(d.data.to ?? {}).every(([k, v]) => JSON.stringify(rawOf(s.budget, k)) === JSON.stringify(v))) return null;
    return { id: d.id, choice: d.data.choice, at: d.created };
  }
  async function capUndo(p, id) {
    const s = settingsState(p), u = capUndoOf(p, s);
    if (u?.id !== id) throw fail(409, `${id} is not the last capacity change in force: nothing to undo (a later change or an Undo came after it)`);
    return saveSettings(p, st(p).items[id].data.from, s.version, undefined, id);
  }
  // META-PROFILE-BUG R1: a profile routes to the Codex executors this machine has (setup found codex) and the project did not switch
  // off, never to a retired one (retiredExecutors: its own cap 0 while Codex is open); the role names are the project's own agents
  const CODEX_EX = ['codex-sol', 'codex-astra'];
  // foundOf alone for Context's setup gaps (dash-speed S11g): they need no agents, whose folder exExtra reads sync
  const foundOf = (p, s) => { const gone = retiredExecutors(s.budget); return ['claude', ...CODEX_EX.filter(x => machine.codex?.exe && p.executors?.[x]?.enabled !== false && !gone.includes(x))]; };
  const profileFor = (p, s = settingsState(p)) => ({ found: foundOf(p, s), agents: exExtra(p).agents, floor: floorOf(s.budget) });   // the worker floor: a profile is raised to it (profiles.mjs)
  const capsRec = i => i.kind === 'decision' && i.state !== 'overruled' && /caps profile$/.test(i.data?.question ?? '');
  // dash-speed S11g: the profile in force once per fold and settings version (WeakMap on the fold, as ranByClass): every item was walked
  // on each call, and the strip (setupOf) and Settings ask it on every answer
  const nowOf = new WeakMap();
  /** the profile in force: the latest caps profile decision + how many of its keys (or the owner's own keys of that save) now differ */
  function profileNow(p, s = settingsState(p)) {
    const fold = st(p), hit = nowOf.get(fold); if (hit?.version === s.version) return hit.v;
    const d = Object.values(fold.items).filter(capsRec).sort((a, b) => Number(b.id.split('-').pop()) - Number(a.id.split('-').pop()))[0];
    const name = d?.data?.profile ?? d?.data?.choice, prof = loadProfiles().profiles.find(x => x.name === name);
    let v;
    if (!d || !prof) v = { kind: d ? 'kept' : 'none', label: d?.data?.choice ?? null, at: d?.created ?? null, own: 0 };
    else {
      const view = withDefaults(s.view), differs = (k, x) => JSON.stringify(getPath(view, k)) !== JSON.stringify(x);
      const own = new Set([...Object.entries(d.data.values ?? {}).filter(([k, x]) => differs(k, x)).map(([k]) => k), ...(d.data.own ?? [])]);
      v = { kind: 'profile', name: prof.name, label: prof.label, cost: d.data.cost ?? 'balanced', at: d.created, own: own.size };
    }
    nowOf.set(fold, { version: s.version, v });
    return v;
  }
  /** Review changes: each change in plain words (the setting's label, from -> to) + flags: a recorded ruling names the key, a retired
   *  executor, a check-in model / effort below the check-in floor (policy CHECKIN_FLOOR: a warning, the save is not refused), each member of
   *  a new Controller executors whose check-in would be not judged (S12: a warning too) */
  function reviewSettings(p, changes, version) {
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the diff again.');
    const fc = floorChanges(s.view, changes, exExtra(p)), asked = changes; changes = fc.changes;   // the worker floor raises the settings it leaves below it
    const updated = applySettings(s.view, changes, exExtra(p)), rows = settingsView(s.view, exExtra(p)), retired = retiredExecutors(s.budget), lowCheckin = checkinBelowFloor(updated), cat = exExtra(p).catalogue;
    const rulings = Object.values(st(p).items).filter(i => (i.kind === 'directive' && i.state === 'active') || (i.kind === 'decision' && i.state !== 'overruled' && !capsRec(i) && !capRec(i)));
    const words = v => (v === null || v === undefined ? 'unset' : Array.isArray(v) ? v.join(', ') || '(none)' : String(v));
    const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lines = Object.keys(changes).map(k => {
      const row = rows.find(r => r.key === k), from = row ? row.value : getPath(withDefaults(s.view), k), to = getPath(updated, k), flags = [];
      const named = new RegExp(`(^|[^a-z0-9_.])(policy\\.)?${esc(k.replace(/^policy\./, ''))}($|[^a-z0-9_])`, 'i');
      for (const r of rulings) {
        const t = String((r.kind === 'directive' ? r.data.text : [r.data.question, r.data.choice, r.data.why].join(' ')) ?? '').replace(/\s+/g, ' '), m = named.exec(t);
        if (m) { const a = Math.max(0, m.index - 60), b = Math.min(t.length, m.index + 100);   // the words around the key
          flags.push(`${r.id} names this setting: "${a ? '...' : ''}${t.slice(a, b).trim()}${b < t.length ? '...' : ''}"`); }
      }
      if (typeof to === 'string' && retired.includes(to) && /^policy\.(executors\.[a-z_]+\.executor|fallbacks\.)/.test(k)) flags.push(`${to} is retired (${capOfExecutor(to)} is 0)`);
      const capX = retired.find(x => capOfExecutor(x) === k);
      if (capX && to > 0) flags.push(`re-enables retired ${capX} (${k} is 0)`);
      if (!Object.hasOwn(asked, k)) flags.push('raised to the worker minimum');
      for (const r of lowCheckin) if (r.key === k) flags.push(`${r.value} is ${r.text}`);
      if (k === 'controller_executors') for (const r of checkinNotJudged(updated, unjudgedOf(p))) flags.push(r.text);
      const av = MODEL_KEY.test(k) && typeof to === 'string' && to ? availability(cat, to) : null;
      if (av?.offered === false) flags.push(notOfferedText(av, updated.policy));   // S5: a warning, the save is not refused
      const label = row?.label ?? k;
      return { key: k, label, from, to, text: `${label}: ${words(from)} -> ${words(to)}`, flags };
    });
    // S5: the rows already in force (not changed here) on a model the account is not offered - one line, the save is not refused
    const held = rows.filter(r => MODEL_KEY.test(r.key) && !Object.hasOwn(changes, r.key) && typeof r.value === 'string' && r.value && availability(cat, r.value).offered === false);
    const notOffered = held.length ? `In force on a model not offered: ${held.map(r => `${r.label}: ${notOfferedText(availability(cat, r.value), updated.policy)}`).join('; ')}` : null;
    return { ok: true, lines, not_offered: notOffered };
  }
  // META-NOTIFY-SETUP R1: the Settings Notifications row - backend (+ the ntfy server; never the topic), the fyi batch hours
  function notifyInfo(p) {
    const n = machine.notify ?? { backend: 'none' };
    let server = null, batch_h = null;
    if (n.backend === 'ntfy') { try { server = ntfyServer(n.server).replace(/\/$/, ''); } catch { server = '(invalid server)'; /* a server URL ntfy refuses: the row says so, the rest of the page loads */ } }
    try { batch_h = batchHours(p); } catch { batch_h = null; /* no fyi batch policy readable: the row shows none */ }
    return { backend: n.backend, server, topic_set: n.backend === 'ntfy' ? !!n.topic : null, batch_h };
  }
  // NORN-UI-SYNC: Settings > Sync's state - this project solo or a home (home.json), machine.json ledger (the remote; the doorbell only as
  // on / off: the topic is a secret and never leaves the server), the last publish / fetch (the ledger dir's sync files, sync.mjs syncStatus's),
  // the other homes' newest record (homesOf). version = machine.json's hash: the ledger form refuses a stale one (409). Async reads only.
  async function syncInfo(p) {
    const raw = machineFile ? await readA(machineFile, '') : '';
    let m = {}; try { m = JSON.parse(raw || '{}') || {}; } catch { m = {}; /* a torn machine.json: Sync shows no ledger, its version still refuses a stale save */ }
    await Promise.all(cx.projects.map(x => readA(path.join(x.state, 'home.json'), null)));   // primes each project's home id (homeIdOf below)
    const L = m.ledger || {}, h = homeIdOf(p.state), cfg = metaRootDir ? ledgerConfig(m, { metaRoot: metaRootDir, machineFile }) : null;
    const js = async f => { try { return JSON.parse(await readA(f, 'null')) || {}; } catch { return {}; /* a torn sync file: that block shows nothing */ } };
    const [man, ft, stopped] = cfg ? await Promise.all([js(path.join(cfg.dir, 'home-manifest.json')), js(path.join(cfg.dir, 'sync-fetch.json')), readA(path.join(cfg.dir, 'home-stopped.txt'), null)]) : [{}, {}, null];
    return { version: hash(raw), home: h?.id ?? null, bare_home: h?.bare_home ?? null, remote: typeof L.remote === 'string' ? L.remote : null, home_id: L.home_id ?? null,
      doorbell: !!L.doorbell?.topic, head: man.head ?? null, pushed: man.pushed ?? null, stopped: stopped?.trim() || null,
      fetched_at: ft.fetched_at ?? null, fetch_error: ft.fetch_error ?? null, failed_at: ft.failed_at ?? null, homes: h && cfg?.remote ? await homesOf(p, h.id, ft) : [],
      projects: cx.projects.map(x => ({ name: x.name, home: homeIdOf(x.state)?.id ?? null })) };
  }
  // settings-speed S1: Settings > Sync's Homes rows (home, newest_at, ahead_s) from the fetch's own file: sync.mjs fetchHomes writes
  // sync-fetch.json pushed_at (one key per other home's tip) right after it moves the refs, so the list is the one the refs hold. The
  // Ledger page's syncBlocks asked git for it (for-each-ref) and for the claims (ls-tree, cat-file) on each answer: 3 process starts,
  // 1.2 s of a 1.5 s warm GET live, for a claims block Settings never shows.
  // dash-process P4: newest_at = the home's newest record time, not a lag on this clock - the page counts the lag, so an answer with
  // nothing changed keeps its etag (a nested clock field is in the hash) and is 304
  async function homesOf(p, me, ft) {
    const newest = (await stAsync(p)).newest || {};
    return Promise.all(Object.keys(ft.pushed_at || {}).filter(x => x !== me).sort().map(async x => {
      const m = (await statA(path.join(p.state, 'homes', x, 'records.jsonl')))?.mtimeMs, ts = newest[x];
      return { home: x, newest_at: ts ? new Date(ts).toISOString() : null, ahead_s: ts && m ? Math.max(0, Math.round((ts - m) / 1000)) : null };
    }));
  }
  // the heavy steps (join check / apply, reconcile, home name) run the library in a worker (syncwork.mjs); tests pass o.syncWork (a fake gh)
  const syncWork = o.syncWork ?? syncWorker;
  const HOME_ID = /^[a-z][a-z0-9]{0,7}$/, TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
  const remoteArg = v => { const r = str(v, 'ledger remote', 500); if (/\s/.test(r) || r.startsWith('-')) throw fail(400, 'ledger remote must be one URL or path (no spaces, no leading -)'); return r; };
  // POST /api/sync/{plan,apply,ledger,reconcile} (owner actions, by: dashboard)
  async function syncPost(p, route, data) {
    const raw = machineFile ? await readA(machineFile, '') : '';
    if (!machineFile || !raw) throw fail(409, 'No machine.json: install Norn first (SETUP.md)');
    const m = JSON.parse(raw), L = m.ledger || {};
    if (route === '/api/sync/ledger') {   // the ledger remote and the doorbell topic (write-only: never echoed)
      if (data.version !== hash(raw)) throw fail(409, 'machine.json changed elsewhere. Reload and try again.');
      const next = { ...L };
      if (data.remote !== undefined) {
        const r = remoteArg(data.remote);
        if (L.home_id && L.remote && r !== L.remote) throw fail(409, `This machine is home ${L.home_id} of its ledger: one ledger repo. To move it, edit machine.json ledger.remote by hand (docs/MULTI-HOME.md).`);
        next.remote = r;
      }
      if (data.topic !== undefined) {
        const t = String(data.topic);
        if (t && !TOPIC.test(t)) throw fail(400, 'doorbell topic: 1-64 letters, digits, _ or -');
        const { topic: _old, ...rest } = L.doorbell || {};
        if (t) next.doorbell = { ...rest, topic: t }; else if (Object.keys(rest).length) next.doorbell = rest; else delete next.doorbell;
      }
      if (JSON.stringify(next) === JSON.stringify(L)) return { ok: true, changed: false, doorbell: !!next.doorbell?.topic };
      await atomicA(machineFile, JSON.stringify({ ...m, ledger: next }, null, 2) + '\n');
      return { ok: true, changed: true, doorbell: !!next.doorbell?.topic, remote: next.remote ?? null };
    }
    if (route === '/api/sync/reconcile') return { ok: true, ...(await syncWork('reconcile', { state: p.state, machine: m, metaRoot: metaRootDir, machineFile, by: 'dashboard', dry: data.dry !== false })) };
    // plan / apply: the guided set up (bare: this project as the first home) or join (every registered project the ledger names), as norn sync join
    if (typeof data.home !== 'string' || !HOME_ID.test(data.home)) throw fail(400, 'home id: a letter, then up to 7 letters or digits (a-z, 0-9)');
    const remote = data.remote === undefined || data.remote === '' ? L.remote : remoteArg(data.remote);
    if (!remote) throw fail(400, 'ledger remote is required: the URL of your PRIVATE ledger repo');
    const topic = data.topic === undefined || data.topic === '' ? null : String(data.topic);
    if (topic && !TOPIC.test(topic)) throw fail(400, 'doorbell topic: 1-64 letters, digits, _ or -');
    const bare = data.bare === true, apply = route === '/api/sync/apply';
    const r = await syncWork('join', { home: data.home, remote, topic, machineFile, metaRoot: metaRootDir, projects: bare ? [p] : cx.projects, bare, dry: !apply, by: 'dashboard', iCheckedPrivate: data.checked === true });
    if (apply && !r.refused.length && !cx.syncL) { try { cx.startSyncLoop(JSON.parse(await fs.promises.readFile(machineFile, 'utf8'))); } catch { /* the tick syncs every 15 min */ } }
    return { ok: !r.refused.length, refused: r.refused, lines: r.lines, noop: !!r.noop, dry: !!r.dry };
  }
  // the Settings save path (the Settings tab, and the advice card's one tap with the version it read just now)
  // META-PROFILE-BUG R1: only the changed keys are written (onlyChanged); a save filled from a profile ({ name, cost }) records the
  // "caps profile" decision with the profile's values and the owner's own keys of that save (profileNow counts them)
  // META-DASH-ASYNC R1: genAfterPolicy for the server - the precondition in-process, the regeneration (installProject: a run of sync
  // writes) as the CLI child `norn gen --project` (as scanRoot runs its scan): its stdout = lines, its "error: " lines = problems
  async function genA(p) {
    const g = genWhyNot(p); if (g.not) return g.not;
    const r = await metaCli(['gen', '--project', p.file], { env: { META_ROOT: p.meta } });
    const ls = t => t.split(/\r?\n/).filter(Boolean);
    return { ran: true, problems: ls(r.err).map(l => l.replace(/^error: /, '')), lines: ls(r.out) };
  }
  async function saveSettings(p, changes, version, profile, undoes = null) {   // undoes: the capacity decision an Undo reverts (capUndo)
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the diff again.');
    let values = null, prof = null;
    if (profile !== undefined) {
      if (!profile || typeof profile !== 'object' || !COSTS.includes(profile.cost)) throw fail(400, `profile must be { name, cost: ${COSTS.join(' | ')} }`);
      try { prof = getProfile(String(profile.name)); } catch (e) { throw fail(400, e.message); }
      values = profileChanges(prof, { ...profileFor(p, s), cost: profile.cost });
    }
    const asked = changes; changes = floorChanges(s.view, changes, exExtra(p)).changes;   // the worker floor: raises ride in the same save
    const updated = applySettings(s.view, changes, exExtra(p)), next = onlyChanged(s.view, changes, updated), parts = split(next), written = [];
    const was = withDefaults(s.view).policy.cadence.checkin_interval_min, now = updated.policy.cadence.checkin_interval_min;
    if (await writeBudgetAsync(o.budgetFile, s.budget, next)) written.push(o.budgetFile);
    // GAP-2: a budget change reaches the runs already queued by itself - the queue fill reads the budget in force (runs.mjs liveBudget)
    if (JSON.stringify(parts.policy) !== JSON.stringify(s.proj.policy ?? {})) { await cx.writeProject(p.file, JSON.stringify({ ...s.proj, policy: parts.policy }, null, 2) + '\n'); written.push(p.file); }
    let decision = null;
    if (prof) {
      const own = Object.keys(asked).filter(k => !(k in values) || JSON.stringify(values[k]) !== JSON.stringify(changes[k])), from = Object.keys(asked).length - own.length;
      decision = (await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: 'caps profile', choice: `${prof.label} (${profile.cost})`,
        why: `saved from Settings: ${from} setting(s) from the profile${own.length ? `, ${own.length} of the owner's own` : ''}`, profile: prof.name, cost: profile.cost, values, own } })).id;
    }
    const capKeys = Object.keys(changes).filter(k => k.startsWith(SHARE_KEY + '.') && JSON.stringify(rawOf(s.budget, k)) !== JSON.stringify(rawOf(updated, k)));
    let capacity = null;
    if (capKeys.length) {
      const from = Object.fromEntries(capKeys.map(k => [k, rawOf(s.budget, k)])), to = Object.fromEntries(capKeys.map(k => [k, rawOf(updated, k)]));
      capacity = (await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: CAP_Q, choice: capWords(from, to),
        why: undoes ? `Undo of ${undoes} from Settings > Capacity` : 'saved from Settings > Capacity', from, to, ...(undoes ? { undoes } : {}) } })).id;
    }
    return { ok: true, written, decision, capacity, regenerated: await regenerate(p, updated), gen: await genA(p), interval: now !== was ? now : null };   // DEC-362: sources, then norn gen
  }

  return {
    routes: {
      'GET /api/settings': async ({ url }) => { const p = one(url); await catalogueOf(p); await readA(replayReportFile(p.state), null); const info = settingsInfo(p); return { ...info, sync: await syncInfo(p), capacity: await capacityOf(), routing_runs: await routingRuns(p, info), routing_peers: await routingPeers(p) }; },
      // the save, then its schedule step: a changed check-in interval asks the platform's scheduler (in the serial queue, as the save)
      'POST /api/settings': async ({ data }) => {
        const r = await saveSettings(projectOf(data), data.changes, data.version, data.profile);
        if (r.interval !== null) { try { r.schedule = await platform.setInterval(r.interval); } catch (e) { r.schedule = { ok: false, error: e.message }; } }
        else r.schedule = null;
        return r;
      },
      'POST /api/settings/review': async ({ data }) => { const p = projectOf(data); await readA(replayReportFile(p.state), null); return reviewSettings(p, data.changes, data.version); },
      'POST /api/models/refresh': ({ data }) => modelsRefresh(projectOf(data)),   // settings-models S5: Settings > Executors & models, Refresh now
      'POST /api/settings/capacity-undo': ({ data }) => capUndo(projectOf(data), String(data.id ?? '')),   // fair-slots item 8d
      'POST /api/sync/*': async ({ data, rest }) => {   // NORN-UI-SYNC: Settings > Sync
        const p = projectOf(data), route = '/api/sync/' + rest;
        if (!['/api/sync/plan', '/api/sync/apply', '/api/sync/ledger', '/api/sync/reconcile', '/api/sync/name'].includes(route)) throw fail(404, 'Not found');
        if (route === '/api/sync/name') {   // dash-owner-1123 s.6: name a home (sync.mjs renameHome: the claims ref + the names cache; its git in syncWork's worker)
          const r = metaRootDir ? await syncWork('name', { machine, metaRoot: metaRootDir, machineFile, home: String(data.home ?? ''), name: String(data.name ?? ''), by: 'dashboard' }) : { off: true };
          if (r.ok) return r; throw r.off ? fail(409, 'This project is not synced: no ledger, no home names') : r.refused ? fail(400, r.refused.join('; ')) : fail(500, r.error); }
        return syncPost(p, route, data);
      },
      'POST /api/notify-test': Object.assign(async ({ data }) => {   // Settings > Notifications: free, a test ping waits on no save
        const p = projectOf(data), n = machine.notify;
        if (!n || n.backend === 'none') throw fail(409, 'Notifications are off on this machine: turn them on with norn setup --notify ntfy');
        try { return await sendNotice({ title: 'Norn test ping', body: `A test from the dashboard (${p.name}).`, machine, state: p.state, transport: o.notifyTransport ?? notifyTransport }); }
        catch (e) { throw fail(e.code === 2 ? 409 : 502, e.message); }
      }, { free: true }),
    },
    prime: p => prime({ files: [...(p.policy_targets || []), ...(o.quietFile ? [o.quietFile] : [])] }),   // the core's GET snapshot (primeFor) asks it: the marked policy lines' files, the quiet rules
    share: { saveSettings, catalogueOf, capsRec, profileFor, foundOf, profileNow, decNum },   // the chat's default, the advice tap, the guarantor switch; the shell's aliases; Context's setup review
  };
};
