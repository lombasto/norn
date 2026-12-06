// Phone access (META-CONTROLLER C6, remote-header S1 + S2; W9D10 moved it off server.mjs): GET /api/remote (on or off, with the reach sample),
// the desktop's POST /api/remote/pair, /revoke, /on and /off, and the reach sample the strip shows (share: reachStrip). The gate - the Host /
// Origin allow-list, the identity header, a paired device's cookie, an unpaired phone's pairing page and claim - stays in the core: it runs
// before any route. cx.remote / cx.pairing / cx.remoteRaw are the core's live getters (null with dash.remote off): read at each use, never kept.
import { findTailscale, tailscaleA, remoteApply } from '../../lib/remote.mjs';
import { reachOf, statusOf, serveOf } from '../../lib/reach.mjs';
import { testOwner } from '../../lib/derelict.mjs';

export default cx => {
  const { o, fail, machine } = cx;
  // remote-header S1 (PLAN section 1): reach.mjs folds the sample; it is taken here, kept in memory and sent on /api/strip as `reach` by
  // agentsSample's rule: a strip request that finds it older than 60 s starts one in the background and answers with the last, one at a
  // time - no page open, no strip request, no tailscale call. A sample = `status --json` and `serve status --json` side by side
  // (execFile, about 3 s) + one self-probe of the address when rows 2-8 pass. /api/remote?fresh=1 waits for one (8 s at most; one
  // younger than 5 s is reused). A test never runs this machine's tailscale: off under the test owner unless META_TAILSCALE names a
  // fake (o.reachProbe stands in for the probe there). Read-only: no command that changes anything.
  const reachEnv = o.env ?? process.env, reachOn = !!reachEnv.META_TAILSCALE || !testOwner(reachEnv);
  const reachProbe = o.reachProbe ?? (async url => { const t = performance.now(), ms = () => Math.round(performance.now() - t);
    try { const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(4000) }); return r.status === 200 ? { ok: true, ms: ms() } : { ok: false, ms: ms(), error: `${r.status} ${(await r.text()).slice(0, 80)}` }; }
    catch (e) { return { ok: false, ms: ms(), error: e?.cause?.code ?? (e?.name === 'TimeoutError' ? 'no answer in 4 s' : e?.cause?.message ?? e?.message ?? String(e)) }; } });
  let reachNow = null, reachAt = 0, reachBusy = null;
  const reachTake = () => reachBusy ??= (async () => {
    await new Promise(setImmediate);   // the strip answer goes first: finding the exe stats files
    const exe = findTailscale(reachEnv), ts = args => (exe ? tailscaleA(exe, args, { env: reachEnv, kids: cx.kids }) : null);
    const [s, v] = await Promise.all([ts(['status', '--json']), ts(['serve', 'status', '--json'])]), status = s?.status === 0 ? statusOf(s.out) : null;
    const f = { remote: cx.remoteRaw, port: machine.dash?.port ?? 8737, exe, status, serve: v?.status === 0 ? serveOf(v.out, status?.host ?? null) : null, paired: cx.pairing?.list().length ?? 0, pairedLogins: cx.remote ? cx.pairing.list().map(d => d.login) : [], at: Date.now() };
    const r = reachOf(f); reachNow = r.probe && !cx.closing ? reachOf({ ...f, probe: await reachProbe(r.probe) }) : r;
  })().catch(() => { /* reachOf folds every answer; a throw keeps the last sample, the next strip a minute on asks again */ }).finally(() => { reachAt = Date.now(); reachBusy = null; });
  const reachStrip = () => { if (reachOn && !cx.closing && !reachBusy && Date.now() - reachAt >= 60000) reachTake(); return reachNow && { state: reachNow.state, tone: reachNow.tone, words: reachNow.words, at: reachNow.at }; };
  const reachFresh = async () => { if (reachBusy || (reachOn && !cx.closing && Date.now() - reachAt >= 5000)) await Promise.race([reachBusy ?? reachTake(), new Promise(r => setTimeout(r, 8000).unref())]); return reachNow; };
  const remoteView = (who, { remote, pairing } = cx) => ({ on: true, trust: remote.trust, url: remote.url, hosts: remote.hosts, logins: remote.logins, devices: pairing.list(), pending: who.remote ? null : pairing.pending(), viewer: who.device?.id ?? null });
  // remote off: pair and revoke are no route (404), as before; both run outside the serial queue (they write the devices file alone)
  const on = () => { if (!cx.remote) throw fail(404, 'Not found'); };
  // remote-header S2 (PLAN 3.1 option 1, 3.2; owner Q1: on and off from the computer only - a paired phone that turned it off would lock
  // itself out until you are back at the PC). One switch at a time; remoteApply is the CLI's core too. Its write is applied at once
  // (setRemote) and the next fresh check samples anew. A failed step answers 200 with ok false: the page draws each step and its words.
  let switching = false;
  const turn = want => Object.assign(async ({ who }) => {
    if (who.remote) throw fail(403, 'Phone access is turned on and off on the computer only');
    if (!cx.machineFile) throw fail(409, 'No machine.json: run norn setup');
    if (switching) throw fail(409, 'Phone access is being switched: wait for it');
    switching = true;
    try { const r = await remoteApply({ on: want, machineFile: cx.machineFile, port: cx.listenPort(), env: reachEnv, kids: cx.kids }); if (r.remote) cx.setRemote(r.remote); reachAt = 0; return { ok: r.ok, on: !!cx.remote, steps: r.steps }; }
    finally { switching = false; }
  }, { free: true });
  return {
    routes: {
      'GET /api/remote': Object.assign(async ({ url, who }) => ({ ...(cx.remote ? remoteView(who) : { on: false }), reach: url.searchParams.get('fresh') === '1' ? await reachFresh() : reachNow }), { stateless: true }),   // answers off too
      'POST /api/remote/pair': Object.assign(({ who }) => { on(); if (who.remote) throw fail(403, 'A pairing code is made on the desktop only'); return cx.pairing.open(); }, { free: true }),
      'POST /api/remote/revoke': Object.assign(async ({ data }) => { on(); if (typeof data.id !== 'string' || !await cx.pairing.revoke(data.id)) throw fail(404, 'No such device'); return { ok: true }; }, { free: true }),
      'POST /api/remote/on': turn(true), 'POST /api/remote/off': turn(false),
    },
    share: { reachStrip },
  };
};
