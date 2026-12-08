// RM-a-92 code-use S6 (PLAN-code-use 5.4, SPEC 6.5): a picked file, pure. pickModel: who reaches it (breadth first over the direct
// importers, `dep`: depth 1 imports it, 2 and more through others), what it imports, the dependents counted per area and, per band of the
// view, how many of its imports end at the picked file. pickUse: the panel's words for the file's use, never a bare zero (SPEC 6.2: a
// step of use, data only, browser code, not measured with its reason, a test; a file the page's own counts step: theirs, then the server's). Everything comes from the MapData (codemapdata.mjs) and the
// clock it is given. Bundled into the frame by codemappage.mjs: named top-level exports, names unique across lib/codemap/, no import.

/** D (MapData), the picked file's id, a View ({ rows, bands }) -> { depth: Map<id, n>, imports: Set<id>, perArea: Map<area, { direct,
 *  through }>, own: Map<'from to', n> } (own: a band of the view that ends in the picked file's area -> its imports that end at the file) */
export function pickModel(D, id, view) {
  const depth = new Map([[id, 0]]), q = [id];
  for (let k = 0; k < q.length; k++) for (const j of D.dep[q[k]]) if (!depth.has(j)) { depth.set(j, depth.get(q[k]) + 1); q.push(j); }
  const imports = new Set(); D.dep.forEach((d, j) => { if (j !== id && d.includes(id)) imports.add(j); });
  const perArea = new Map();
  for (const [j, d] of depth) { if (!d) continue; const a = D.area[j]; if (!perArea.has(a)) perArea.set(a, { direct: 0, through: 0 }); perArea.get(a)[d === 1 ? 'direct' : 'through']++; }
  const own = new Map();
  for (const b of view.bands) { if (b.to !== D.area[id]) continue; const n = D.dep[id].filter(j => D.area[j] === b.from).length; if (n) own.set(`${b.from} ${b.to}`, n); }
  return { depth, imports, perArea, own };
}

const pkN = n => Number(n).toLocaleString('en-US'), pkDay = ms => new Date(ms).toISOString().slice(0, 10);
const pkPct = (a, m) => (!m ? '' : a * 100 / m < 1 ? 'under 1 %' : `${Math.round(a * 100 / m)} %`);
/** a moment `ms` said from `now` in local time: "today 6:02", "yesterday 21:40", "N days ago" */
export function pickWhen(ms, now) {
  const a = new Date(ms), b = new Date(now), day = x => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86400e3, n = day(b) - day(a);
  const hm = `${a.getHours()}:${String(a.getMinutes()).padStart(2, '0')}`;
  return n <= 0 ? `today ${hm}` : n === 1 ? `yesterday ${hm}` : `${n} days ago`;
}

// RM-a-95 S3: what the source browser cannot see (docs/code-use.md "The browser"): a "not called" there is no "never ran"
export const PK_PAGE = 'the page counts its pages\' renders and its actions, not what they call';
/** D, a use's 8th entry [called_in, loaded_in, source index] (the other source that ran a browser file) -> its counts in words */
const pkAlso = (D, [c, l, k]) => { const S = D.sources[k]; return `${S.name}: ${c > 0 ? `ran in ${pkN(c)} of ${pkN(S.runs)} runs, ${pkPct(c, S.runs)}` : l ? `loaded in ${pkN(l)} of ${pkN(S.runs)} runs, no function called` : 'loaded, no function called'}`; };

/** D, a file id of step -1 -> why it is not measured
 *  RM-a-95 S5: Norn's Rust parts are counted by their cov variants (source rust); a Rust file it lacks is in no export yet (its part was
 *  not drawn, or the file has no function), and with no source rust at all the counter is a build away */
function pkWhyNot(D, i) {
  const js = /\.[cm]?[jt]sx?$/.test(D.files[i]), rs = /\.rs$/.test(D.files[i]), has = n => D.sources.some(x => x.name === n);
  return !D.window.as_of ? 'no counts yet' : js && has('node') ? 'browser code: not counted there'
    : rs && has('rust') ? 'in no rust export yet: its part ran no counted process, or it has no function'
      : rs ? 'counted only by its part\'s coverage build: norn code use rust build <part>' : 'no counter for this language yet';
}

/** D, a file id, now (ms) -> the panel's use in words and numbers: { line, notes: [text] } (never a bare zero) */
export function pickUse(D, i, now) {
  const s = D.step[i], u = D.use[i], days = D.window.days, notes = [];
  if (s === -2) return { line: 'a test: left out on purpose', notes };
  if (s === -1) return { line: 'not measured', notes: [pkWhyNot(D, i)] };
  const runs = u ? D.sources[u[5]]?.runs ?? 0 : D.sources.find(x => x.name === 'node')?.runs ?? 0, flags = u ? u[6] : 0, web = flags & 4 ? 'in the browser: ' : '';
  if (web && u[7]) notes.push(pkAlso(D, u[7]));   // stepped by the page's counts: the server's are the second line
  if (Object.keys(D.window.homes).length) notes.push(`counted on ${D.window.where}`);   // another home's days joined: the runs are both computers'
  if (s === 0 && web) return { line: `loaded, not called in the browser in the last ${days} days`, notes: [...notes, PK_PAGE] };
  if (s === 0) {
    const since = [D.window.since, u && u[4] !== null ? pkDay(u[4]) : null].filter(Boolean).sort().pop();
    if (since) notes.push(`counted since ${since}`);
    if (u && u[3] !== null) notes.push(`last ran ${pickWhen(u[3], now)}`);
    return { line: `never ran in the last ${days} days`, notes };
  }
  const last = u[3] !== null ? `, last ran ${pickWhen(u[3], now)}` : '';
  const line = web + (flags & 1 ? `data only: no function to call; loaded in ${pkN(u[1] ?? 0)} of ${pkN(runs)} runs, ${pkPct(u[1] ?? 0, runs)}` : `ran in ${pkN(u[0])} of ${pkN(runs)} runs, ${pkPct(u[0], runs)}${last}`);
  if (flags & 2) notes.push('also runs in the browser, not counted there');
  return { line, notes };
}
