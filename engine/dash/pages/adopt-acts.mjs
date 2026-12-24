// Setup decisions are posted from the card's project, even under All projects.
import { confirmAct } from '../confirm.mjs';
const answers = () => Object.fromEntries([...document.querySelectorAll('#main [data-answer]')].map(x => [x.dataset.answer, x.value.trim()]).filter(([, v]) => v));
async function scan(b, { S, $, post, render, err, draftDrop, openStream, adoptGo }) {
  const root = $('#main [data-adopt="root"]')?.value.trim();
  if (!root) { err('Type the folder of a git repository first.'); return; }
  b.disabled = true; b.textContent = 'Looking ...';
  try {
    const r = await post('/api/adopt/scan', { root });
    if (r.registered) { S.project = r.registered; adoptGo(); openStream(); }
    else adoptGo({ scan: { project: null, root, facts: r.facts, interview: r.interview, consent: r.consent, proposal: null, read: null } });
    draftDrop('adopt'); err(''); await render();
  } catch (e) { err(e.message); b.disabled = false; b.textContent = 'Look at it'; }
}
function draft(b, { S, act, post, loadProjects, openStream, draftDrop }, read) {
  const a = answers();
  b.disabled = true; b.textContent = read ? 'Starting the read ...' : 'Drafting ...';
  return act(async () => {
    let project = S.project;
    if (S.adoptScan) {   // not a project yet: register it first (project.json beside the others, outside the repository)
      const r = await post('/api/project/new', { root: S.adoptScan.root });
      project = S.project = r.project; await loadProjects(); openStream();
    }
    await post('/api/adopt/draft', { project, read, answers: a });
    S.adoptScan = null; S.adoptAsk = null; S.adoptAdd = false; draftDrop('adopt');
    history.replaceState(null, '', `?project=${encodeURIComponent(S.project)}&tab=adopt`);
  });
}
export const acts = {
  'first-task': ({ dataset: d }, { $, act, post, draftDrop }) => { const t = $('#first-task-text').value.trim(); if (t) act(async () => { await post('/api/first-task', { project: d.project, text: t }); draftDrop(null, '#first-task-text'); }); },
  'adopt-open': ({ dataset: d }, { S, adoptGo, render }) => { if (d.project) S.project = d.project; adoptGo({ ask: d.ask || null }); render(); },
  'adopt-review': ({ dataset: d }, { S, adoptGo, openStream, render }) => { if (d.project && d.project !== S.project) { S.project = d.project; openStream(); } adoptGo(); render(); },
  'adopt-goto': ({ dataset: d }, { S, adoptGo, openStream, render }) => { S.project = d.project; adoptGo(); openStream(); render(); },
  'adopt-again': (b, { adoptGo, render }) => { adoptGo({ ask: 'scan' }); render(); },
  'adopt-later': async (b, { S, tabUrl, render, err }) => { S.tab = 'lanes'; history.replaceState(null, '', tabUrl()); await render(); err('Saved: every decision is recorded as you make it. "Review the draft setup" waits in Needs you.'); },
  'adopt-use': (b, c) => { const box = c.$('#main [data-adopt="root"]'); if (box) box.value = b.dataset.root; return scan(b, c); },
  'adopt-scan': scan,
  'adopt-read': (b, c) => draft(b, c, true),
  'adopt-facts': (b, c) => draft(b, c, false),
  'adopt-edit': ({ dataset: d }, { S, paintMain }) => {
    const t = prompt('Edit this line (one line; the draft keeps the original):', d.text); if (t === null || !t.trim()) return;
    (S.adoptEdits[d.part] ||= {})[d.line] = t.trim(); paintMain(S.last);
  },
  'adopt-decide': async (b, { S, post, draftDrop, err, paintMain, render }) => {
    const d = b.dataset;
    const card = b.closest('section[data-part]'), part = card.dataset.part, body = { project: d.project || S.project, part, verdict: d.verdict, sha: card.dataset.sha };
    const radio = card.querySelector('input[type=radio]:checked');
    if (card.querySelector('input[type=radio]')) { if (d.verdict === 'approve') { if (!radio) { err('Pick one line first: it is never decided for you.'); return; } body.pick = radio.dataset.line; } }
    else {
      const boxes = [...card.querySelectorAll('input[type=checkbox][data-line]:not([disabled])')];
      body.off = boxes.filter(x => !x.checked).map(x => x.dataset.line);
      body.on = boxes.filter(x => x.checked && x.dataset.unverified).map(x => x.dataset.line);
    }
    if (S.adoptEdits[part] && Object.keys(S.adoptEdits[part]).length) body.edits = S.adoptEdits[part];
    try { const r = await post('/api/adopt/decide', body); delete S.adoptEdits[part]; draftDrop('adopt'); err(''); S.last = { ...S.last, proposal: r.proposal }; paintMain(S.last); document.getElementById('part-' + part)?.scrollIntoView({ block: 'nearest' }); }
    catch (e) { err(/changed since/.test(e.message) ? e.message + ' (the page reloads the draft)' : e.message); if (/changed since/.test(e.message)) render(); }
  },
  'adopt-apply': (b, { S, act, post }) => {
    const n = (S.last?.proposal?.parts || []).filter(x => x.status === 'approved' && !x.applied).length;
    if (!confirmAct({ does: `Apply ${n} approved part(s): Norn writes the records and the files beside project.json. No file of your repository changes; a first task gets a branch and a worktree of its own.` })) return;
    b.disabled = true; return act(async () => { await post('/api/adopt/apply', { project: b.dataset.project || S.project }); S.adoptAsk = null; });
  },
  'adopt-notnow': ({ dataset: d }, { S, act, post }) => { const why = prompt('Not now: why? (recorded; the draft is offered again only when you ask)', 'not now'); if (why === null) return; act(() => post('/api/adopt/close', { project: d.project || S.project, why: why.trim() || 'not now' })); },
  'adopt-rule': ({ dataset: d }, { S, act, post }) => { const t = prompt('One rule every worker reads (written to rules/RULES.md beside project.json):'); if (t && t.trim()) act(() => post('/api/adopt/rule', { project: d.project || S.project, text: t.trim() })); },
  'adopt-caps-keep': ({ dataset: d }, { S, act, post }) => { if (confirmAct({ does: 'Keep the starter caps: Norn records your choice, and the scheduler stays off.', undo: 'change the caps in Settings' })) act(() => post('/api/adopt/caps', { project: d.project || S.project })); },
  'setup-gate': ({ dataset: d }, { S, act, post }) => act(() => post('/api/adopt/gate', { project: d.project || S.project, cmd: d.cmd, version: d.version })),
  'adopt-start': ({ dataset: d }, { S, act, post }) => act(() => post('/api/checkin', { project: d.project || S.project }), true),
  'adopt-rehearse': ({ dataset: d }, { S, act, post }) => act(() => post('/api/adopt/rehearse', { project: d.project || S.project, lane: d.lane })),
};
