// The Settings page (META-UX-R1): categories -> sub-categories from the schema (policy.mjs SECTIONS, served in /api/settings), left
// nav + search, one-line help per row, the modified-from-default marker + reset, the danger zone. Controls keep data-key = the key.
// UI redesign 2026-11-20: the header's cog opens it over the page (index.html #setview), and Look and Theme (this browser's, once
// header buttons) head it.
import { esc, chip, fmtTime, guardOn, guardChip, homeName } from '../cells.mjs';
import { capStrip } from '../widgets.mjs';
import { doneLine, undoOf, confirmAct } from '../confirm.mjs';

const showVal = v => Array.isArray(v) ? v.join(', ') || '(none)' : typeof v === 'boolean' ? (v ? 'on' : 'off') : v === '' ? '(default)' : v;
const ctlVal = v => Array.isArray(v) ? v.join(', ') : v ?? '';
/** Search text of one setting row (label, key, help, value, recommended) - the browser filters on the same string. */
export const searchText = s => [s.label, s.key, s.help, showVal(s.value), s.recommended].join(' ').toLowerCase();
/** All words of q in the text; the token @modified also requires the modified flag. Empty q matches everything. */
export function matchText(text, q, modified) {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return words.every(w => w === '@modified' ? !!modified : text.includes(w));
}
// settings-models S2: a model row's option reads its words (policy.mjs labels: name, version, follows or pinned); its blank what the
// launch resolves (resolves) or means; the option's value stays the saved string
const optText = (s, o) => o ? s.labels?.[o] ?? o : s.resolves ? `default: ${s.resolves.label}, ${s.resolves.from}` : s.labels?.[''] ?? '(default)';
function input(s) {
  const id = esc(s.key), dis = s.readonly ? ' disabled' : '', orig = esc(JSON.stringify(s.value ?? null));
  const attrs = `id="in-${id}" data-key="${id}" data-type="${esc(s.type)}" data-orig="${orig}"${dis}`;
  if (s.type === 'bool') return `<select ${attrs}><option value="true"${s.value ? ' selected' : ''}>on</option><option value="false"${s.value ? '' : ' selected'}>off</option></select>`;
  // an unset enum (no value, no blank option) shows "(unset)": the browser must not read the first option as a change
  const unset = s.type === 'enum' && (s.value === undefined || s.value === null) && !(s.options || []).includes('');
  if (s.type === 'enum') return `<select ${attrs}>${unset ? '<option value="" selected>(unset)</option>' : ''}${(s.options || []).map(o => `<option value="${esc(o)}"${o === s.value ? ' selected' : ''}>${esc(optText(s, o))}</option>`).join('')}</select>`;
  if (s.type === 'classes') return `<input type="text" ${attrs} value="${esc(ctlVal(s.value))}" placeholder="none" title="${esc((s.options || []).join(', '))}" class="wide">`;
  if (s.type === 'int' || s.type === 'num') return `<input type="number" ${attrs} value="${esc(s.value)}" placeholder="unset" min="${esc(s.min)}" max="${esc(s.max)}" step="${s.type === 'int' ? 1 : 0.01}" class="num">`;
  return `<input type="text" ${attrs} value="${esc(ctlVal(s.value))}" placeholder="unset" class="text">`;
}
// settings-models S5: a model row's one chip slot (policy.mjs s.chip: "not offered to this account" warn, "newer: <label>" plain); a
// cell without a chip keeps its slot empty, and the cell wraps at 390 px (css .mchip)
const modelSlot = s => (s.chip !== undefined ? `<span class="mchip">${s.chip ? chip(s.chip.kind === 'warn' ? 'warn' : 'idle', s.chip.text) : ''}</span>` : '');
// S5: one line per harness under the Executors & models head - the list the chips stand on, its date, a warning after 48 h without a
// good refresh - and Refresh now (a POST: index.html models-refresh; a GET spawns nothing)
function listsLine(d) {
  const ls = d.model_lists || [];
  if (!ls.length) return '';
  const li = l => `<li data-harness="${esc(l.harness)}">${esc(l.text)}${l.stale ? ` ${chip('warn', 'no good refresh in 48 h')}` : ''}</li>`;
  return `<div class="srow" id="set-model-lists" data-basic="1" data-search="model list offered refresh available ${esc(ls.map(l => l.text).join(' ').toLowerCase())}" data-mod="0"><div class="sl"><b>Model lists</b><span class="help">What each harness offers this account; the chips on the model rows stand on these lists.</span><ul class="small model-lists">${ls.map(li).join('')}</ul></div>
    <div class="sc"><button class="ghost" data-act="models-refresh">Refresh now</button><span class="small mute" id="models-refresh-out" role="status"></span></div></div>`;
}
const modChip = s => s.modified ? ` <span class="mod" title="default ${esc(showVal(s.default))}">modified</span>` : '';
const resetBtn = s => s.default !== undefined && !s.readonly
  ? `<button class="ghost reset" data-act="set-reset" data-for="${esc(s.key)}" data-default="${esc(JSON.stringify(s.default))}" title="Reset to the default ${esc(showVal(s.default))}"${s.modified ? '' : ' hidden'}>&#8634;</button>` : '';
const tip = s => esc(`${s.key} (${s.scope === 'machine' ? 'machine, all projects' : 'project policy'})\nRecommended: ${s.recommended}\nCost: ${s.cost}\nRead by: ${(s.readers || []).join('; ')}`);
// settings-models S1: the tag names the project a project row belongs to; a machine row says it is every project's
const scopeTag = (s, p) => `<span class="tag" title="${esc(s.home ?? '')}">${s.scope === 'machine' ? 'machine · all projects' : `project ${esc(p)}`}</span>`;
function row(s, p) {
  return `<div class="srow${s.modified ? ' modrow' : ''}" id="set-${esc(s.key)}"${s.basic ? ' data-basic="1"' : ''} data-search="${esc(searchText(s))}" data-mod="${s.modified ? 1 : 0}"><div class="sl"><label for="in-${esc(s.key)}" title="${tip(s)}"><b>${esc(s.label)}</b></label>${modChip(s)} ${scopeTag(s, p)}<span class="key">${esc(s.key)}</span><span class="help">${esc(s.help)}${s.recommended ? ` <span class="rec">Recommended: ${esc(s.recommended)}.</span>` : ''}</span></div><div class="sc">${input(s)}${resetBtn(s)}${modelSlot(s)}</div></div>`;
}
function inlineGroup(cat, sub, x, items, extra, p, under = '') {
  const short = s => String(s.label).replace(/^[^:]+:\s*/, ''), mod = items.some(s => s.modified);
  const cells = items.map(s => `<span class="mini" id="set-${esc(s.key)}" title="${tip(s)}"><span><label for="in-${esc(s.key)}">${esc(short(s))}</label>${modChip(s)}</span><span>${input(s)}${resetBtn(s)}${modelSlot(s)}</span></span>`).join('');
  return `<div class="srow inline${mod ? ' modrow' : ''}" id="grp-${esc([cat.id, sub.id, x.id].join('-'))}" data-search="${esc([x.label, ...items.map(searchText)].join(' ').toLowerCase())}" data-mod="${mod ? 1 : 0}"><div class="sl"><b>${esc(x.label)}</b>${extra} ${scopeTag(items[0], p)}<span class="help">${esc(items[0].help)}</span>${under}</div><div class="sc">${cells}</div></div>`;
}
// settings-models S6 + S8: a launch with the class takes the routing row, an explicit --model wins (and a run without --class never
// reads it), so each class row says what its last runs ran on (server.mjs routingRuns)
// and a warn chip when the most used model is not the row's; the line wraps under the row's name at 390 px (css .ranline)
function ranLine(d, cls) {
  const r = d.routing_runs?.[cls];
  if (!r) return '';
  const words = r.n ? `last ${r.n} run${r.n === 1 ? '' : 's'}: ${r.runs.map(g => `${g.n} on ${esc(g.label)}`).join(', ')}` : 'no runs yet';
  return `<span class="ranline small mute" data-ran="${esc(cls)}">${words}${r.differs ? ` ${chip('warn', 'differs from this row')}` : ''}</span>`;
}
// S6: the routing head names its project (routing is saved per project) and the others that have their own
const others = ns => (ns.length === 1 ? `${esc(ns[0])} has its own` : `${ns.slice(0, -1).map(esc).join(', ')} and ${esc(ns.at(-1))} have their own`);
const routingHead = (x, d) => { const ns = (d.routing_peers || []).map(q => q.name);
  return `<h3 id="routing-head">${esc(x.label)} of ${esc(d.project)}.${ns.length ? ` ${others(ns)}.` : ''}${x.help ? ` <span class="help">${esc(x.help)}</span>` : ''}</h3>`; };
/**
 * S6 "Copy model and effort from": the form changes that take another project's routing (`peer` of server.mjs routingPeers) into
 * this one's nine rows -> { changes, partial }. Model and effort are copied when this project's cell offers the value, the executor
 * only when this project offers that executor; partial names each row not copied whole. Nothing is saved (Review + Save stay the human step).
 */
export function copyFrom(d, peer) {
  const opts = k => d.settings.find(s => s.key === k)?.options ?? [], changes = {}, partial = [];
  for (const [c, r] of Object.entries(peer.rows)) {
    const miss = [];
    for (const f of ['executor', 'model', 'effort']) {
      const k = `policy.executors.${c}.${f}`;
      if (opts(k).includes(r[f])) changes[k] = r[f]; else miss.push(`${f} ${r[f] || '(blank)'}`);
    }
    if (miss.length) partial.push(`${r.label}: ${miss.join(', ')} not offered here`);
  }
  return { changes, partial };
}
// S6: one line per other registered project (same as here / N rows differ; its name switches the project) and the copy control
function peersPane(d) {
  const ps = d.routing_peers || [];
  if (!ps.length) return '';
  const li = q => `<li data-peer="${esc(q.name)}"><button class="peerlink" data-act="set-project" data-project="${esc(q.name)}">${esc(q.name)}</button>: ${q.differs ? `${q.differs} row${q.differs === 1 ? '' : 's'} differ${q.differs === 1 ? 's' : ''}` : 'same as here'}</li>`;
  const fill = JSON.stringify(Object.fromEntries(ps.map(q => [q.name, copyFrom(d, q)])));
  return `<div class="srow" id="set-routing-peers" data-basic="1" data-search="routing other projects compare copy model effort ${esc(ps.map(q => q.name).join(' '))}" data-mod="0"><div class="sl"><b>Other projects</b><span class="help">Each project keeps its own routing.</span><ul class="small routing-peers">${ps.map(li).join('')}</ul></div>
    <div class="sc"><label>Copy model and effort from <select data-set-copy data-copy="${esc(fill)}">${ps.map(q => `<option value="${esc(q.name)}">${esc(q.name)}</option>`).join('')}</select></label><button class="ghost" data-act="set-copy">Fill in</button><span class="small mute" id="set-copy-note" role="status"></span></div></div>`;
}
// the tick's interval is no setting: one for all projects of this PC, in machine.json scheduler. The number is there without a tick too (setup
// without the scheduler, norn sched remove), and only the OS knows whether one is installed: the row claims the number, not a tick that runs
/** the interval in the row's words. The page's version is that of the settings files, not of machine.json: index.html writes these again at each read of an open page */
export const tickWords = d => (d.tick_min ? `interval <b>${esc(d.tick_min)} min</b>` : 'interval not known');
const tickRow = d => `<div class="srow" id="set-tick" data-basic="1" data-search="scheduled tick task scheduler check-in interval minutes how often norn sched install every" data-mod="0"><div class="sl"><b>Scheduled tick</b> <span class="tag">machine · all projects</span> <span id="set-tick-min">${tickWords(d)}</span>
      <span class="help">Once it is installed (norn sched show says whether it is), each tick looks at every project and starts a check-in when one is due. Another interval: norn sched install --every &lt;min&gt;</span></div></div>`;
function filesPane(d) {
  const tg = d.targets.map(t => `<div class="item">${t.exists ? chip('ok', `${t.markers.length} markers`) : chip('bad', 'missing')}<span class="mono small">${esc(t.file)}</span>${t.markers.length ? `<span class="small mute">${esc(t.markers.join(', '))}</span>` : ''}</div>`).join('');
  return `<div class="ssub" id="sub-files-sources"><h3>Source files <span class="help">every key keeps one home; the tag on each row says which file</span></h3>
    <div class="kv"><span class="tag">machine · all projects</span><span class="mono small" id="settings-machine">${esc(d.files.machine)}</span>
    <span class="tag">project ${esc(d.project)}</span><span class="mono small" id="settings-project">${esc(d.files.project)} <span class="mute">policy</span></span></div></div>
   <div class="ssub" id="sub-files-targets"><h3>Policy targets <span class="help">generated lines (&lt;!-- policy:key --&gt;) rewritten on Save</span></h3>${tg || '<span class="mute">none</span>'}</div>`;
}
// META-NOTIFY-SETUP R1: the Notifications row (machine.json notify; changed with norn setup --notify) + "send a test"
// what is sent, by its senders: a merge and the PR of a merge run (class merge), the tick's alerts (bin/cmd/ops.mjs; the ones about another PC are sync.mjs syncAlerts and mail.mjs arrivalNotices, which the mail poll sends too) and its own PRs (landing.mjs, class fyi),
// a chat approval that ran out (class ask), the first clean-up (bin/cmd/clean.mjs). No code sends one for a question, a red main or a run that failed
const PING_EVENTS = [['Merged work, a PR that a merge run opened', 'at once'],
  ['A login needed, a vendor outage, all queued work held, a run that does not pause, lost runs, a stuck item, a damaged record file', 'at once, high'],
  ['Another PC gone quiet, urgent mail from it, mail to it with no answer', 'at once, high'], ['A chat approval you did not answer in time, the first clean-up of old files (the day before)', 'at once']];
function notifyPane(d) {
  const n = d.notify || { backend: 'none' }, on = n.backend && n.backend !== 'none';
  const what = { ntfy: 'ntfy (phone app)', toast: 'desktop toast (Windows)', desktop: 'desktop notification', pushover: 'Pushover' }[n.backend] || 'off';
  const where = n.backend === 'ntfy' ? ` <span class="small mute">${esc(n.server)} · topic ${n.topic_set ? 'set (private)' : 'MISSING'}</span>` : '';
  const usage = d.settings.some(s => s.key === 'policy.guard.push' && s.value) ? [['Usage alarms', 'at once']] : [];
  const ev = [...PING_EVENTS, ...usage, [usage.length ? 'A PR that the tick opened' : 'Usage alarms, a PR that the tick opened', `batched: one digest every ${n.batch_h ?? 3} h`]].map(([e, w]) => `<li>${esc(e)} <span class="mute">- ${esc(w)}</span></li>`).join('');
  return `<div class="ssub" id="sub-notify-ping"><h3>Phone / desktop ping <span class="help">machine.json notify, all projects - change it with norn setup --notify ntfy|toast|desktop|pushover|none</span></h3>
    <div class="srow" id="set-notify" data-basic="1" data-search="notifications notify ping phone desktop ntfy toast pushover ${esc(n.backend)}" data-mod="0"><div class="sl"><b>Notifications</b> <span class="tag">machine · all projects</span> ${on ? chip('ok', what) : chip('warn', 'off')}${where}
      <span class="help">${on ? 'Norn sends a ping for these. A question to you sends none: it waits in the Inbox.' : 'Off: nothing is sent. Turn on with <span class="mono">norn setup --notify ntfy</span> (the free ntfy phone app) or <span class="mono">--notify toast</span> (this computer).'}</span>
      ${on ? `<ul class="small ping-events">${ev}</ul>` : ''}</div>
     <div class="sc">${on ? '<button class="ghost" data-act="notify-test">Send a test</button>' : ''}<span class="small mute" id="notify-test-out" role="status"></span></div></div></div>`;
}
// META-CONTROLLER C6 (SPEC sec. 5): reach Norn from your phone. r = /api/remote ({ on, devices, viewer, reach }; null before it answered).
// remote-header S2: the pane is the header panel itself (reachPanel, so the two cannot drift), plus Revoke for each paired device.
function remotePane(r) {
  const head = '<h3>Reach Norn from your phone <span class="help">machine.json dash.remote, all projects - your own private network (Tailscale Serve); the dashboard stays on 127.0.0.1</span></h3>';
  return `<div class="ssub" id="sub-notify-phone">${head}<div class="srow" id="set-remote" data-basic="1" data-search="remote phone tailscale pair device turn on off" data-mod="0"><div class="sl">${reachPanel(r?.reach ?? null, { remote: r ?? {}, revoke: true })}</div></div></div>`;
}
// remote-header S1 + S2 (PLAN sections 2-3, DEC-a-922): the phone-access panel the header's #reach opens and the Settings pane draws (shell.mjs
// renderReachPop imports it from here: the other way round made a ui -> settings -> shell -> ui cycle). r = reach.mjs reachOf (null: not
// sampled yet); o: { remote (/api/remote: on, viewer, devices), switched (the last Turn on / off answer: { on, ok, steps }), revoke (Settings:
// the paired devices with Revoke) }. Top to bottom: the state and one sentence, the address; the chain, a tick or a cross per link and the fix
// on a cross; the devices with the offline hint; Check again, Pair a device, Turn on / Turn off; the steps of the last switch and its done line.
// Owner Q1: on and off from the computer only - a paired phone sees both greyed. Turn on waits for the steps Norn cannot do (PLAN table
// rows 3-5: install, start, sign in); Funnel gets no Turn on, only the command that turns it off.
const RK = { true: ['ok', '✓', 'ok'], false: ['bad', '✗', 'fails'], null: ['idle', '·', 'not checked'] };
const SETUP_STEPS = ['installed', 'signed-in', 'host'], WORKING = ['funnel', 'no-device', 'device-offline', 'no-answer', 'ok'];
const rlink = c => { const [cls, mark, said] = RK[c.ok]; return `<li class="rlink"><span class="rk ${cls}" role="img" aria-label="${said}">${mark}</span> <span>${esc(c.label)}${c.fix ? `<span class="rfix small">${esc(c.fix)}</span>` : ''}</span></li>`; };
const rdev = d => `<li><b>${esc(d.name)}</b> <span class="mute">${esc(d.os)}</span> ${chip(d.online ? 'ok' : 'warn', d.seen)}${d.paired ? ` ${chip('ok', 'paired')}` : ''}${d.expired ? ` ${chip('bad', 'key expired')}` : ''}${d.online ? '' : '<span class="rfix small">open the Tailscale app on it and switch it on</span>'}</li>`;
const linkP = url => `<p class="small"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p>`;
/** Turn on / Turn off and the line that says why one is greyed (r = reachOf or null; grey = the phone's disabled attribute, '' on the desktop) */
function switchButtons(r, grey) {
  if (r?.trust !== 'tailscale') return { buttons: '', why: '' };
  const block = r.chain.find(c => SETUP_STEPS.includes(c.id) && c.ok === false), proxy = r.state === 'serve-elsewhere' ? r.proxy ?? '' : '';
  const on = WORKING.includes(r.state) ? '' : `<button class="strong" data-act="remote-on" data-host="${esc(r.host ?? '')}" data-login="${esc(r.login ?? '')}" data-proxy="${esc(proxy)}"${block ? ' disabled' : grey}>Turn on</button>`;
  const off = r.state === 'off' ? '' : `<button class="ghost" data-act="remote-off"${grey}>Turn off</button>`;
  const why = [block && on ? `<p class="small mute">Turn on needs this first: ${esc(block.fix)}</p>` : '', grey && (on || off) ? '<p class="small mute">Turn on / Turn off: on the computer only.</p>' : '',
    r.state === 'funnel' ? '<p class="small">Turn Funnel off yourself, on this computer: <code class="mono">tailscale funnel --https=443 off</code></p>' : ''].join('');
  return { buttons: on + off, why };
}
/** the last Turn on / off answer ({ ok, on, steps }): each step with its tick or cross, then the done line (Undo after on only) or what failed */
const switchedSteps = sw => (!sw ? '' : `<ul class="small rchain rsteps">${sw.steps.map(s => rlink({ ok: s.ok, label: `${s.what}${s.cmd ? `: ${s.cmd}` : ''}`, fix: s.said })).join('')}</ul>
    <p class="small" role="status">${sw.ok ? doneLine(`phone access turned ${sw.on ? 'on' : 'off'}`, sw.on ? undoOf({ act: 'remote-on' }) : null) : `<span>not done: ${esc(sw.steps.find(s => !s.ok)?.said ?? 'a step failed')}</span>`}</p>`);
/** Settings: the devices paired with Norn, each with Revoke (rm = /api/remote) */
const pairedList = rm => `<h4>Paired with Norn</h4><ul class="small rdevs">${rm.devices?.length ? rm.devices.map(d => `<li><b>${esc(d.name)}</b>${d.id === rm.viewer ? ' <span class="tag">this device</span>' : ''} <span class="mute">${esc(d.login)} · paired ${esc(fmtTime(d.created))} · seen ${esc(fmtTime(d.last_seen))}</span>
    <button class="ghost" data-act="remote-revoke" data-id="${esc(d.id)}" data-name="${esc(d.name)}">Revoke</button></li>`).join('') : '<li class="mute">No paired device yet.</li>'}</ul>`;
export function reachPanel(r, o = {}) {
  const rm = o.remote ?? {}, desk = !rm.viewer, sw = switchButtons(r, desk ? '' : ' disabled title="on the computer only"'), paired = o.revoke && rm.on ? pairedList(rm) : '';
  const acts = `<div class="acts"><button class="ghost" data-act="reach-check">Check again</button>${rm.on && desk ? '<button class="strong" data-act="remote-pair">Pair a device</button>' : ''}${sw.buttons}</div>${sw.why}<div class="remote-code" role="status"></div>${switchedSteps(o.switched)}`;
  if (!r) return `<div class="rpanel"><p class="small mute">Phone access: not checked yet - the dashboard checks Tailscale at most once a minute while a page is open; Check again shows its state and Turn on. (The command line does the same: norn remote setup.)</p>${rm.on && rm.url ? linkP(rm.url) : ''}${acts}${paired}</div>`;
  const tone = { none: 'idle', ok: 'ok', warn: 'warn', bad: 'bad' }[r.tone] ?? 'warn';
  const devs = r.trust === 'tailscale' && r.state !== 'off' ? `<h4>Your devices</h4><ul class="small rdevs">${r.devices.length ? r.devices.map(rdev).join('') : '<li class="mute">No device of yours on this tailnet: install Tailscale on your phone and sign in with the same account.</li>'}</ul>` : '';
  return `<div class="rpanel"><p>${chip(tone, r.words.replace(/^Phone access: /, ''))} <span class="small">${esc(r.sentence)}</span></p>
    ${r.url && r.state !== 'off' ? linkP(r.url) : ''}
    <ul class="small rchain">${r.chain.map(rlink).join('')}</ul>${devs}${acts}${paired}
    <p class="small mute">checked ${esc(new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))}${o.revoke ? '' : ' · <a href="?tab=settings&amp;setcat=notify" data-act="reach-settings">Settings &gt; Notifications</a> keeps Revoke'}</p></div>`;
}
// NORN-UI-SYNC: Settings > Sync's pane subs (policy.mjs SECTIONS sync, pane:true) from the server's sync block (server.mjs syncInfo).
// machine = the state + the ledger form (the topic is write-only: the page only knows on / off); setup = the guided cut --bare / join
// (Check = the dry run, Apply = pause, cut, publish + fetch, resume); duplicates = Find duplicates (dry) / Write the cards. The buttons
// post /api/sync/* (index.html); the answers land in the role=status <pre> below each.
const span = s => (s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);
// a time and no age: the answer carries no clock field of its own, so it stays 304 and an open page is not painted again
const lastRec = (h, now) => (h.newest_at ? `last record ${esc(fmtTime(h.newest_at, now))}` : 'no record yet');
// NORN-DASH-1123 item 6: the Computers block (a home's sync pane): one row per home - id, a name input (cells.mjs homeName: the strip's
// names), joined, last fetch / publish; this computer marked. Save posts /api/sync/name per changed name (acts below; SHELL wires them)
function computers(s, ctx) {
  const rows = [{ home: s.home, me: true, joined_at: s.joined_at }, ...(s.homes || []).filter(h => h.home !== s.home)];
  const when = h => (h.me ? `${s.head ? `published ${esc(String(s.head).slice(0, 8))}` : 'nothing published yet'} · ${s.fetched_at ? `fetched ${esc(fmtTime(s.fetched_at, ctx.now))}` : 'not fetched yet'}`
    : lastRec(h, ctx.now));
  const row = h => { const n = homeName(h.home), v = n === h.home ? '' : n;
    return `<div class="home-row" data-home-row="${esc(h.home)}"><b class="mono">${esc(h.home)}</b>${h.me ? ' <span class="tag">this computer</span>' : ''}
      <input type="text" data-home-name="${esc(h.home)}" data-orig="${esc(v)}" value="${esc(v)}" placeholder="no name: shows ${esc(h.home)}" maxlength="24" pattern="[A-Za-z0-9 _\-]{1,24}" autocomplete="off" spellcheck="false" aria-label="name of home ${esc(h.home)}">
      <span class="small mute">${h.joined_at ? `joined ${esc(fmtTime(h.joined_at, ctx.now))} · ` : ''}${when(h)}</span></div>`; };
  return `<div class="home-names" id="sync-homes"><b>Computers</b> <span class="help">the names travel with the ledger; the id stays the key (branch, records, run ids)</span>
    ${rows.map(row).join('')}<span><button class="ghost" data-act="home-names-save" data-project="${esc(ctx.project)}">Save names</button></span><pre class="small sync-out" id="sync-names-out" role="status">${esc(ctx.syncOut?.names ?? '')}</pre></div>`;
}
// Only this sheet's controls: the thread and the Inbox under it use data-key too.
export const SETK = '#setview-body [data-key]';
export function valueOf(el) {
  const ty = el.dataset.type;
  return ty === 'int' || ty === 'num' ? (el.value === '' ? null : Number(el.value)) : ty === 'bool' ? el.value === 'true'
    : ty === 'list' || ty === 'classes' ? el.value.split(',').map(x => x.trim()).filter(Boolean).filter(x => x !== '(none)') : el.value;
}
// An untouched unset key (orig null, control '') is no change: Save would send '' and be refused.
export const changed = el => { const v = valueOf(el), o = JSON.parse(el.dataset.orig); return v !== null && !(o === null && v === '') && JSON.stringify(v) !== JSON.stringify(o); };
export function invalidateReview(S, $) {
  S.setReview = null;
  const box = $('#settings-diff'); if (box) box.innerHTML = '';
}
const draftOf = S => {
  const changes = {};
  for (const el of document.querySelectorAll(`${SETK}:not([disabled])`)) if (changed(el)) changes[el.dataset.key] = valueOf(el);
  return JSON.stringify({ project: S.project, version: S.setVersion, changes, ...(S.setProfile ? { profile: S.setProfile } : {}) });
};
// A fresh identity even when A is changed to B and back to A. The serialized draft is the exact body of both requests.
async function review(b, { S, $, post, act, err }) {
  if (S.tab !== 'settings' || b.dataset.project !== S.project || b.dataset.version !== S.setVersion) return;
  invalidateReview(S, $);
  const box = $('#settings-diff'), draft = draftOf(S), { changes, profile } = JSON.parse(draft);
  if (!Object.keys(changes).length) { box.innerHTML = '<p class="small mute">No changes.</p>'; return; }
  const token = S.setReview = {}, current = () => S.setReview === token && S.tab === 'settings' && $('#settings-diff') === box && draftOf(S) === draft;
  let r;
  try { r = await post('/api/settings/review', JSON.parse(draft)); }
  catch (e) {
    if (!current()) return;
    box.innerHTML = `<p class="small lane-refused" id="settings-refused" role="alert">Not saved: ${esc(e.message)}</p>`; err(e.message); return;
  }
  if (!current()) return;
  const flagged = r.lines.filter(l => l.flags.length).length;
  box.innerHTML = `<div class="card" id="settings-review" style="margin-top:10px">${profile ? `<p class="small">From the profile <b>${esc(profile.name)}</b> (${esc(profile.cost)}); Save records the pick.</p>` : ''}<ul class="small">${r.lines.map(l => `<li>${l.flags.length ? '<span class="chip warn">check</span> ' : ''}${esc(l.text)}${l.flags.map(x => `<div class="mute">${esc(x)}</div>`).join('')}</li>`).join('')}</ul>${r.not_offered ? `<p class="small" id="settings-not-offered"><span class="chip warn">check</span> ${esc(r.not_offered)}</p>` : ''}${flagged ? `<p class="small"><b>${flagged} change${flagged === 1 ? '' : 's'} to check</b> before you Save.</p>` : ''}</div><button class="primary" id="settings-save" style="margin-top:8px">Save</button>`;
  $('#settings-save').onclick = () => {
    if (!current() || token.sent) return;
    token.sent = true; box.innerHTML = '';
    return act(async () => {
      await post('/api/settings', JSON.parse(draft));
      if (current()) { S.setDirty = 0; S.setVersion = null; S.setProfile = null; S.setReview = null; }
    });
  };
}
// The Sync panes keep each answer across a forced repaint, including the result of Apply.
function syncPost({ S, $, post, render }, pane, status, url, body, again) {
  const o = $(`#sync-${pane}-out`); o.textContent = status;
  return post(url, body).then(r => { o.textContent = S.syncOut[pane] = syncLines(r).join('\n'); if (again?.(r)) render(true); }, e => { o.textContent = e.message; });
}
const field = ($, id) => $(id)?.value.trim() ?? '';
function setup(c, apply) {
  const v = id => field(c.$, id), box = id => !!c.$(id)?.checked;
  const body = { project: c.S.project, home: v('#sync-home'), remote: v('#sync-setup-remote'), topic: v('#sync-setup-topic'), bare: box('#sync-bare'), checked: box('#sync-checked') };
  if (apply && !confirmAct({ does: `Make this machine home ${body.home}: Norn pauses the project, hands it over to this machine, publishes it and resumes it.`, undo: 'make the old machine home again, the same way, from that machine' })) return;
  return syncPost(c, 'setup', apply ? 'Applying: pause, cut, publish, fetch, resume ...' : 'Checking ...', apply ? '/api/sync/apply' : '/api/sync/plan', body, r => apply && r.ok);
}
// Presets fill editable rows only. Review changes and Save stay separate human steps.
function fillRows(ch, profile = false) {
  let n = 0;
  for (const [k, v] of Object.entries(ch)) {
    const el = document.querySelector(`${SETK}[data-key="${CSS.escape(k)}"]:not([disabled])`); if (!el) continue;
    el.value = profile && Array.isArray(v) ? v.join(', ') : String(v ?? ''); n++;
  }
  return n;
}
export const acts = {
  'open-setting': (b, c) => c.settingsOpen(b.dataset.setting),
  'settings-close': (b, c) => c.settingsClose(),
  'settings-discard': (b, c) => { c.discardSettings(); c.render(true); },
  look: (b, c) => c.toggleLook(),
  theme: (b, c) => c.nextTheme(),
  'set-category': ({ dataset: d }, { S, $, setFilter }) => { S.setCat = d.setcat; S.setQ = ''; $('#set-search').value = ''; setFilter();
    const to = d.setsub && document.getElementById(d.setsub); if (to) to.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0); },
  'set-level': (b, { S, setFilter }) => { S.setLevel = b.dataset.setLevel; try { localStorage.setItem('meta-setlevel', S.setLevel); } catch { /* Storage unavailable: keep the level for this page. */ }
    for (const x of document.querySelectorAll('#set-levelbar [data-set-level]')) { const on = x.dataset.setLevel === S.setLevel; x.className = on ? 'strong' : 'ghost'; x.setAttribute('aria-pressed', on); }   // the bar's two; the nav's "more sections" line switches too
    setFilter(); },
  'set-billing': (b, { $, dirty }) => {
    const sel = $('[data-set-billing]'), ch = JSON.parse(sel.dataset.billing)[sel.value], n = fillRows(ch);
    dirty(); $('#set-billing-note').textContent = `Filled ${n} setting(s) for ${sel.selectedOptions[0].textContent}. Nothing is saved yet: Review changes, then Save.`; },
  'set-profile': (b, { S, $, dirty }) => {
    const sel = $('[data-set-profile]'), cost = $('[data-set-cost]').value, ch = JSON.parse(sel.dataset.profiles)[sel.value][cost], n = fillRows(ch, true);
    S.setProfile = { name: sel.value, cost };   // META-PROFILE-BUG R1: Save records the pick (the caps profile decision)
    dirty(); $('#set-profile-note').textContent = `Filled ${n} settings from ${sel.value} (${cost}). Nothing is saved yet: Review changes, then Save.`; },
  'set-copy': (b, { $, dirty }) => {
    const sel = $('[data-set-copy]'), c = JSON.parse(sel.dataset.copy)[sel.value], n = fillRows(c.changes);
    dirty(); $('#set-copy-note').textContent = `Filled ${n} settings from ${sel.value}.${c.partial.length ? ` Not copied whole: ${c.partial.join('; ')}.` : ''} Nothing is saved yet: Review changes, then Save.`; },
  'set-project': (b, c) => c.choose(b.dataset.project),
  'set-reset': ({ dataset: d }, { dirty }) => { const el = document.querySelector(`${SETK}[data-key="${CSS.escape(d.for)}"]`), v = JSON.parse(d.default);
    if (el) { el.value = Array.isArray(v) ? v.join(', ') : String(v ?? ''); dirty(); el.focus(); } },
  'models-refresh': ({ dataset: d }, { $, act, post }) => { $('#models-refresh-out').textContent = 'Asking the CLIs ...'; act(() => post('/api/models/refresh', { project: d.project })); },
  'notify-test': ({ dataset: d }, { $, post }) => { const o = $('#notify-test-out'); o.textContent = 'Sending...';
    return post('/api/notify-test', { project: d.project }).then(r => { o.textContent = r.sent ? `Sent via ${r.backend}: check your phone / desktop.` : 'Not sent.'; }, e => { o.textContent = e.message; }); },
  'sync-ledger': (b, c) => { const { $, S } = c, d = b.dataset, v = id => field($, id);
    const body = { project: S.project, version: d.version, remote: v('#sync-remote') || undefined }, t = v('#sync-topic'); if (t) body.topic = t;
    if ($('#sync-remote')?.disabled) delete body.remote;
    return syncPost(c, 'ledger', 'Saving ...', '/api/sync/ledger', body, r => r.changed); },
  'sync-reconcile': (b, c) => { const dry = b.dataset.dry === '1'; if (!dry && !confirmAct({ does: 'Write one card into the Inbox for each pair of records that look like duplicates. Nothing else changes until you answer a card.' })) return;
    return syncPost(c, 'reconcile', dry ? 'Looking ...' : 'Writing ...', '/api/sync/reconcile', { project: c.S.project, dry }); },
  'sync-plan': (b, c) => setup(c, false),
  'sync-apply': (b, c) => setup(c, true),
  'reach-check': (b, c) => c.reachCheck(),
  'reach-settings': (b, c, e) => { e.preventDefault(); c.reachShow(false); c.S.setCat = 'notify'; c.settingsOpen(); },
  'remote-pair': (b, c) => c.remotePair(b),
  'remote-on': (b, c) => c.remoteTurn(true, b.dataset),
  'remote-off': (b, c) => c.remoteTurn(false),
  'remote-revoke': ({ dataset: d }, { post, render, err }) => { if (confirmAct({ does: `Revoke ${d.name}: that device can no longer open Norn.`, undo: 'pair the device again with a new code' })) return post('/api/remote/revoke', { id: d.id }).then(() => render(true), e => err(e.message)); },
  'cap-undo': ({ dataset: d }, { act, post }) => act(() => post('/api/settings/capacity-undo', { project: d.project, id: d.id })),
  'settings-review': review,
  // Save names: each changed name -> POST /api/sync/name. A failed post shows its error line.
  'home-names-save': async (b, { S, post, render }) => {
    const project = b.dataset.project, o = document.getElementById('sync-names-out');
    if (b.disabled || project !== S.project) return;
    const ch = [...document.querySelectorAll('[data-home-name]')].map(i => [i, i.value.trim()]).filter(([i, name]) => name !== i.dataset.orig);
    if (!ch.length) { o.textContent = 'No change.'; return; }
    b.disabled = true; o.textContent = 'Saving ...';
    try {
      for (const [i, name] of ch) { await post('/api/sync/name', { project, home: i.dataset.homeName, name }); i.dataset.orig = name; }
      if (S.project !== project) return;
      o.textContent = S.syncOut.names = 'Saved; the other home sees it at its next fetch (doorbell: at once).'; render();
    } catch (e) { o.textContent = e.message; } finally { b.disabled = false; }
  },
};
function syncPane(x, d, ctx = {}) {
  const said = ctx.syncOut || {};
  const s = d.sync || {}, id = `sub-sync-${x.id}`, out = k => `<pre class="small sync-out" id="sync-${k}-out" role="status">${esc(said[k] ?? '')}</pre>`;
  const head = `<h3>${esc(x.label)}${x.help ? ` <span class="help">${esc(x.help)}</span>` : ''}</h3>`, wrap = (body, search) => `<div class="ssub" id="${id}">${head}<div class="srow" data-basic="1" data-search="${esc(search)}" data-mod="0">${body}</div></div>`;
  if (x.id === 'machine') {
    const st = s.home ? chip('ok', `home ${s.home}`) : chip('idle', 'solo');
    const pub = s.stopped ? chip('bad', `stopped: ${s.stopped}`) : s.head ? `published ${esc(String(s.head).slice(0, 8))}${s.pushed ? ' · pushed' : ' · not pushed yet'}` : 'nothing published yet';
    const fetched = s.fetch_error ? chip('bad', `fetch failed: ${s.fetch_error}`) : s.fetched_at ? `fetched ${esc(fmtTime(s.fetched_at))}` : 'not fetched yet';
    const others = (s.homes || []).map(h => `<li>home <b>${esc(h.home)}</b> <span class="mute">${lastRec(h, ctx.now)}${h.ahead_s ? ` · its clock is ${esc(span(h.ahead_s))} ahead` : ''}</span></li>`).join('');
    return wrap(`<div class="sl"><b>This machine</b> <span class="tag">machine</span> ${st} ${s.doorbell ? chip('ok', 'doorbell on') : chip('idle', 'doorbell off')}
      <span class="help">${s.home ? `${pub} · ${fetched}` : 'Solo: this project is built on this machine only. Set up / join below makes it a home.'}</span>
      ${others ? `<ul class="small">${others}</ul>` : ''}${s.home ? computers(s, { ...ctx, project: d.project }) : ''}</div>
     <div class="sc sync-form"><label>Ledger remote <input type="text" id="sync-remote" value="${esc(s.remote ?? '')}" placeholder="URL of your private ledger repo" autocomplete="off" spellcheck="false"${s.home_id ? ' disabled title="one ledger repo: move it by hand (docs/MULTI-HOME.md)"' : ''}></label>
      <label>Doorbell topic <input type="password" id="sync-topic" placeholder="${s.doorbell ? 'set (hidden)' : 'not set'}" autocomplete="off"></label>
      <button class="ghost" data-act="sync-ledger" data-version="${esc(s.version ?? '')}">Save</button>${out('ledger')}</div>`, 'sync home ledger remote doorbell topic publish fetch lag solo');
  }
  if (x.id === 'setup') {
    if (s.home) return wrap(`<div class="sl"><b>Set up</b> ${chip('ok', `home ${s.home}`)}<span class="help">This project is home ${esc(s.home)} of its ledger. Another machine joins with its own home id (docs/MULTI-HOME.md).</span></div>`, 'sync set up join home');
    return wrap(`<div class="sl"><b>Set up or join</b> <span class="tag">machine</span> ${chip('idle', 'solo')}
      <span class="help">Check runs the dry run: access, that the ledger repo is PRIVATE, the home id, the renames. Apply pauses the project, cuts, publishes + fetches, then resumes it.</span></div>
     <div class="sc sync-form"><label>Home id <input type="text" id="sync-home" placeholder="a, b, laptop" maxlength="8" autocomplete="off" spellcheck="false"></label>
      <label>Ledger remote <input type="text" id="sync-setup-remote" value="${esc(s.remote ?? '')}" placeholder="URL of your private ledger repo" autocomplete="off" spellcheck="false"></label>
      <label>Doorbell topic <input type="password" id="sync-setup-topic" placeholder="optional" autocomplete="off"></label>
      <label><input type="checkbox" id="sync-bare"> The first home (this project starts the ledger)</label>
      <label><input type="checkbox" id="sync-checked"> I checked the ledger repo is private</label>
      <span><button class="ghost" data-act="sync-plan">Check</button> <button class="strong" data-act="sync-apply">Apply</button></span>${out('setup')}</div>`, 'sync set up join first home cut bare private');
  }
  return wrap(`<div class="sl"><b>Duplicates across homes</b> <span class="help">${s.home ? 'Find shows the likely pairs; Write puts one owner card per pair in the Inbox.' : 'Solo: nothing to reconcile.'}</span></div>
   <div class="sc">${s.home ? '<button class="ghost" data-act="sync-reconcile" data-dry="1">Find duplicates</button> <button class="ghost" data-act="sync-reconcile" data-dry="0">Write the cards</button>' : ''}${out('reconcile')}</div>`, 'sync reconcile duplicates pairs cards');
}
/** the answer of a /api/sync/* post as lines (index.html shows them in the pane's <pre>) */
export function syncLines(r) {
  if (r.pairs) return [`${r.pairs.length} likely duplicate pair(s)${r.carded ? `, ${r.carded} carded before` : ''}${r.written?.length ? `: ${r.written.length} card(s) written to the Inbox` : ''}`, ...r.pairs.map(p => `${p.kind} ${p.a} ~ ${p.b}: ${p.why}`)];
  if (r.off) return ['Solo: nothing to reconcile.'];
  if (r.changed !== undefined) return [r.changed ? `Saved. Doorbell ${r.doorbell ? 'on' : 'off'}.` : 'No change.'];
  return [...(r.lines || []), ...(r.refused || []).map(x => `REFUSED: ${x}`), r.noop ? 'Nothing to do: already a home.' : r.refused?.length ? '' : r.dry ? 'Dry run: nothing written. Apply to do it.' : 'Done.'].filter(Boolean);
}
// META-OOTB-POLISH F-6: start from a profile (fills the form only: Review + Save stay the human step) and a basic / all split
// (basic = the rows flagged by policy.mjs BASIC_KEYS; the browser hides the rest, setFilter)
// META-PROFILE-BUG R1: the profile in force in words (Overview line + the top of Settings), from the latest caps profile decision
export function profileWords(n, now = Date.now()) {
  if (!n || n.kind === 'none') return 'your own settings (no profile)';
  if (n.kind === 'kept') return `${n.label}, ${fmtTime(n.at, now)}`;
  const name = `${n.label}${n.cost && n.cost !== 'balanced' ? ` · ${n.cost}` : ''}`;
  return n.own ? `${name} + ${n.own} of your own changes` : `${name}, saved ${fmtTime(n.at, now)}`;
}
// billing modes (lib/billing.mjs): how the Claude account is paid for - a plan's weekly limit or API billing. The pick fills the
// billing key and the caps that fit it, like a profile; Review changes + Save stay the human step
function billingBar(d) {
  const bs = d.billing || [];
  if (!bs.length) return '';
  const cur = bs.find(b => b.name === d.billing_now), pick = cur ?? bs.find(b => b.default) ?? bs[0];
  const opt = b => `<option value="${esc(b.name)}" title="${esc(b.summary)}"${b === pick ? ' selected' : ''}>${esc(b.label)}</option>`;
  return `<div class="sbilling" id="set-billing" style="flex-basis:100%;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
    <label>Billing <select data-set-billing data-billing="${esc(JSON.stringify(Object.fromEntries(bs.map(b => [b.name, b.changes]))))}">${bs.map(opt).join('')}</select></label>
    <button class="ghost" data-act="set-billing">Fill in</button>
    <span class="small mute" id="set-billing-note">${cur ? `In force: <b>${esc(cur.label)}</b>. ` : 'Not set: Norn treats the account as a plan with a weekly limit. '}${esc(pick.summary)}</span></div>`;
}
/** what the profile picked fills in at the cost level picked: index.html writes it again at each pick */
export const profileNote = $ => JSON.parse($('[data-set-profile]').dataset.says)[$('[data-set-profile]').value][$('[data-set-cost]').value];
function profileBar(d) {
  const now = `<p class="small" id="set-profile-now" style="margin:0 0 6px;flex-basis:100%">In force: <b>${esc(profileWords(d.profile_now))}</b></p>`;
  const ps = d.profiles || [], per = k => esc(JSON.stringify(Object.fromEntries(ps.map(p => [p.name, p[k]])))), opt = p => `<option value="${esc(p.name)}">${esc(p.label)}${p.default ? ' (default)' : ''}</option>`;
  return `<div class="sprofile card" id="set-profile">${now}${ps.length ? `<label>Start from a profile <select data-set-profile data-says="${per('says')}" data-profiles="${per('changes')}">${ps.map(opt).join('')}</select></label>
    <label>cost <select data-set-cost><option value="cheap">cheap</option><option value="balanced" selected>balanced</option><option value="quality">quality</option></select></label>
    <button class="ghost" data-act="set-profile">Fill in</button>` : ''}<span class="small mute" id="set-profile-note">${ps.length ? esc(ps[0].says.balanced) : ''}</span>
    ${billingBar(d)}</div>`;
}
// settings-models S1: the one Basic rule - a row is Basic when the server marks it; a section is when it is marked or holds a Basic row.
// The nav's data-basic (index.html setFilter hides by it) and the level bar's counts both come from here.
const basicSection = (c, settings) => !!c.basic || settings.some(s => s.section?.[0] === c.id && s.basic);
export function levelCounts(d) {
  const all = d.settings.length, basic = d.settings.filter(s => s.basic).length;
  return { all, basic, hidden: all - basic, sections: (d.sections || []).filter(c => !basicSection(c, d.settings)).length };
}
// the Basic / All bar heads the page (the owner could not tell which one he saw); index.html setFilter keeps its line current
function levelBar(d, level) {
  const n = levelCounts(d), lv = (v, t, k) => `<button class="${v === level ? 'strong' : 'ghost'}" data-act="set-level" data-set-level="${v}" aria-pressed="${v === level}">${t} · ${k} settings</button>`;
  const hides = `Basic hides ${n.hidden} settings in ${n.sections} sections.`;
  return `<div class="slevel" id="set-levelbar" role="group" aria-label="Settings shown"><b>Showing</b>${lv('basic', 'Basic', n.basic)}${lv('all', 'All', n.all)}<span class="small mute" id="set-level-line" data-hides="${esc(hides)}">${level === 'basic' ? esc(hides) : 'All settings shown.'}</span></div>`;
}
/** the Settings drawer's heading (index.html #setview-title): the project's name, its title under it when it has its own */
export const setHead = d => `Settings · ${esc(d.project)}${d.title && d.title !== d.project ? `<span class="small mute" id="setview-ptitle">${esc(d.title)}</span>` : ''}`;
// fair-slots item 8: Settings > Capacity - the pool as it is now (every project, widgets.mjs capStrip) above the reserve + ceiling rows
// of every project, and the Undo of the last capacity change while its values are still in force (server.mjs capUndoOf)
const capPane = d => `${d.capacity?.rows?.length ? `<div class="srow" id="set-capstrip-row" data-search="capacity pool reserve ceiling ${esc(d.capacity.rows.map(r => r.project).join(' '))}" data-mod="0" data-basic="1"><div class="sl">${capStrip(d.capacity, { id: 'set-capstrip', mine: d.project })}</div></div>` : ''}${d.capacity_undo ? `<div class="banner" id="cap-undo">Last capacity change <span class="id">${esc(d.capacity_undo.id)}</span>: ${esc(d.capacity_undo.choice)}. <button data-act="cap-undo" data-project="${esc(d.project)}" data-id="${esc(d.capacity_undo.id)}">Undo</button></div>` : ''}`;
// RM-26 the mark "below floor" as the notice shows it (the Records rows carry it per decision: pages/ledger.mjs decMark)
const BELOW_FLOOR = '<span class="chip warn below-floor">below floor</span>';
// RM-26: while the check-in model / effort in force is below the check-in floor (policy checkinBelowFloor) a notice heads Settings;
// a warning, nothing is refused. The decisions such a check-in records carry the mark (pages/ledger.mjs decMark).
function checkinNotice(rows) {
  if (!rows?.length) return '';
  return `<div class="banner" id="checkin-floor-notice"><b>Check-in below the floor.</b> ${rows.map(r => `${r.kind === 'model' ? 'Model' : 'Effort'} ${esc(r.value)} (floor ${esc(r.to)})`).join(' · ')}: ${esc(rows[0].text)}. Its decisions are marked ${BELOW_FLOOR}.</div>`;
}
// RM-b-106 S12 (Q-b-184 a): while a member of Controller executors would run its check-in on a model nobody judged (policy checkinNotJudged)
// a notice heads Settings, naming each member and its model; a warning, nothing is refused. Its decisions carry the mark (ledger.mjs decMark).
function unjudgedNotice(rows) {
  if (!rows?.length) return '';
  return `<div class="banner" id="checkin-unjudged-notice"><b>Check-in not judged.</b> ${rows.map((r, i) => `${esc(r.executor)}${i ? '' : ' runs a check-in'} on ${esc(r.model)}`).join(' · ')}: no replay score, and the check-in floor ranks Claude models only. Nothing is refused. The decisions of such a check-in are marked <span class="chip warn not-judged">not judged</span> until a replay score exists (norn eval checkin; the scores are on Spend › Check-ins).</div>`;
}
/** Look (norn / classic) and Theme (system / light / dark): this browser's, kept in localStorage, applied at once (index.html) */
const lookBar = ctx => `<div class="slook" id="set-look" role="group" aria-label="This browser"><span class="small mute">This browser</span>
  <button class="ghost" data-act="look" title="Norn look / classic look">Look: ${esc(ctx.look ?? 'norn')}</button><button class="ghost" data-act="theme" title="System / light / dark">Theme: ${esc(ctx.theme ?? 'system')}</button></div>`;
export function settings(d, ctx) {
  const sections = d.sections || [], at = s => (s.section || []).join('/'), sel = sections.some(c => c.id === ctx.setCat) ? ctx.setCat : sections[0]?.id;
  const nav = sections.map(c => {
    const rows = d.settings.filter(s => s.section?.[0] === c.id), mods = rows.filter(s => s.modified).length, basicIn = x => !!c.basic || !!x.basic || rows.some(s => s.basic && s.section[1] === x.id);
    return `<button data-act="set-category" class="navcat${c.id === sel ? ' on' : ''}" id="nav-${esc(c.id)}" data-setcat="${esc(c.id)}" data-basic="${basicSection(c, d.settings) ? 1 : 0}" aria-pressed="${c.id === sel}">${esc(c.label)}${mods ? `<span class="mcount" title="${mods} modified from default">${mods}</span>` : ''}</button>`
      + `<div class="navsubs">${c.subs.map(x => `<button data-act="set-category" class="navsub" data-setcat="${esc(c.id)}" data-basic="${basicIn(x) ? 1 : 0}" data-setsub="sub-${esc(c.id)}-${esc(x.id)}">${esc(x.label)}</button>`).join('')}</div>`;
  }).join('');
  const panes = sections.map(c => {
    const subs = c.info ? (c.id === 'notify' ? notifyPane(d) + remotePane(d.remote) : filesPane(d)) : c.subs.map(x => {
      if (x.pane) return syncPane(x, d, ctx);
      const items = d.settings.filter(s => at(s) === `${c.id}/${x.id}` || at(s).startsWith(`${c.id}/${x.id}/`));
      const body = x.subs ? x.subs.map(y => { const g = items.filter(s => s.section[2] === y.id); return g.length ? (x.inline ? inlineGroup(c, x, y, g, x.id === 'routing' ? guardChip(guardOn(d.guard, r => r.type === 'models' && r.cls === y.id), { tab: 'spend', sub: 'advice' }) : '', d.project, x.id === 'routing' ? ranLine(d, y.id) : '') : g.map(s => row(s, d.project)).join('')) : ''; }).join('') : items.map(s => row(s, d.project)).join('');
      const head = x.id === 'routing' ? routingHead(x, d) : `<h3>${esc(x.label)}${x.help ? ` <span class="help">${esc(x.help)}</span>` : ''}</h3>`;
      return `<div class="ssub${x.danger ? ' danger' : ''}" id="sub-${esc(c.id)}-${esc(x.id)}">${head}${x.id === 'capacity' ? capPane(d) : x.id === 'schedule' ? tickRow(d) : ''}${body}${x.id === 'routing' ? peersPane(d) : ''}</div>`;
    }).join('');
    return `<section class="scat" id="cat-${esc(c.id)}" data-cat="${esc(c.id)}"${c.id === sel ? '' : ' hidden'}><h2>${esc(c.label)}</h2><p class="small mute">${esc(c.help)}</p>${c.id === 'executors' ? listsLine(d) : ''}${subs}</section>`;
  }).join('');
  const level = ctx.setLevel ?? 'basic', more = levelCounts(d).sections;
  const navMore = more ? `<button data-act="set-level" class="navmore" id="set-navmore" data-set-level="all"${level === 'basic' ? '' : ' hidden'}>${more} more sections in All</button>` : '';
  return `${levelBar(d, level)}${lookBar(ctx)}${checkinNotice(d.checkin_below)}${unjudgedNotice(d.checkin_unjudged)}${profileBar(d)}<div class="settings"><aside class="snav"><input type="search" id="set-search" data-set-search placeholder="Search settings  ·  @modified" aria-label="Search settings">${nav}${navMore}</aside>
   <div class="spane"><p class="small mute" id="set-nohit" hidden>No setting matches.</p>${panes}</div></div>
   <div class="savebar"><span class="small" id="dirty-count">No unsaved changes</span><button class="strong" data-act="settings-review" data-project="${esc(d.project)}" data-version="${esc(d.version)}">Review changes</button><button class="ghost" data-act="settings-discard">Discard</button>
   <span class="small mute">Review shows a diff; Save writes atomically and refuses a stale version (409).</span><div id="settings-diff"></div></div>`;
}
