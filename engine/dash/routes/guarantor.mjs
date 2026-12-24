// Docs > Guarantors' switch (doc-findings-view H4b, H6; W9D10 moved it off server.mjs): POST /api/guarantor switches one hook
// guarantor or slop rule (slop-rules-ui S2: Slop > Rules sends it too), installs or discards a proposed one, or applies the register draft - each a decision first, then the one file it names.
// It waits in the serial queue as every POST that writes. The Settings save is cx.use('settings').saveSettings; the stored scan is asked
// again through cx.use('context').ins, so the Guarantors view shows the new state on its next read.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteAsync as atomicA } from '../../lib/atomic.mjs';
import { readJsonS } from '../../lib/fsnap.mjs';
import { guarantorSwitch } from '../../lib/rules.mjs';
import { guarantorProposal, installGuarantor, dropProposal, registerDraftFile, draftNow, applyRegisterDraft } from '../../lib/fixer.mjs';
import { beforeTexts, noteWritten } from '../../lib/slop/rulestore.mjs';

export default cx => {
  const { fail } = cx;
  const rescan = p => { const c = cx.use('context').ins.get(p.name); if (c) c.at = 0; };
  // slop-rules-ui S2: a slop rule rides the same switch ({ id, from, to, was (the level shown), level, exclude, why }): rules.mjs routes it
  // to check.mjs overridePlan, the decision is lane slop-rules with data.slop_rule (before and after: the whole overrides.json text)
  // H4b (PLAN-HOMES s.4 "The switch", DEC-b-228): one hook guarantor switched by the owner (this page's token; records.mjs refuses a
  // decision that switches one off from any other role). { id, from (the state the page showed: stale = 409), to, why }. The decision
  // first (the rule, from, to, the why), then ONE file: a PH- rule's own (its mode), or project.json through the Settings save (a
  // built-in id's policy key, read from the file now: the loaded project's policy is the one of its load).
  async function switchGuarantor(p, data) {
    const id = String(data.id ?? ''), why = typeof data.why === 'string' ? data.why.trim() : '';
    if (data.from === 'proposed') return proposalAct(p, id, data.to, why);
    if (data.from === 'drafted' && id === 'register') return registerApply(p, data.to, why);
    if (!id || !['on', 'watch', 'off'].includes(data.to)) throw fail(400, 'id and to (on | watch | off) are required');
    if (!why) throw fail(400, `why is required: the decision that switches ${id} keeps your reason`);
    let s; try { s = guarantorSwitch({ ...p, policy: cx.settingsState(p).proj.policy ?? {} }, id, data.to, { from: data.from, was: data.was, level: data.level, exclude: data.exclude }); } catch (e) { throw fail(e.stale ? 409 : 400, e.message); }
    const d = await cx.rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: s.slop ? { lane: 'slop-rules', question: `slop rule ${id}`, choice: s.choice, why: why.slice(0, 600), slop_rule: s.slop }
      : { lane: 'guarantors', question: `guarantor ${id}`, choice: `${s.from} -> ${s.to}`, why: why.slice(0, 600), guarantor: { id, from: s.from, to: s.to } } });
    let written;
    if (s.file) { await fs.promises.mkdir(path.dirname(s.file), { recursive: true }); await atomicA(s.file, s.text); written = [s.file.split(path.sep).join('/')]; }
    else written = (await cx.use('settings').saveSettings(p, { [s.key]: s.value }, cx.settingsState(p).version)).written.map(x => x.split(path.sep).join('/'));
    if (s.copy) { await atomicA(s.copy.file, s.copy.after); written.push(s.copy.file); }   // slop-rules-ui S4: the published copy overridePlan made beside the patch
    rescan(p);
    return { ok: true, id, decision: d.id, state: s.to, written };
  }
  // H6 (PLAN-HOMES s.4 "How a guarantor is proposed"): a proposal card's buttons on the same switch (from: proposed): Install off (to
  // watch), Install on (only where the proposal allows it, Q1 = A), Discard. The STORED proposal is checked again by code
  // (installGuarantor: schema + fixture, the register row; never the page's copy), then the decision, then the rule file and the row's
  // link in the project folder - nothing in the project's repo. The card ends either way.
  async function proposalAct(p, id, to, why) {
    const a = guarantorProposal(p.state, id);
    if (!a) throw fail(404, `no proposal ${id}: reload the Guarantors view`);
    if (!['watch', 'on', 'discard'].includes(to)) throw fail(400, 'a proposal goes to watch (Install off), on (Install on) or discard');
    if (!why) throw fail(400, `why is required: the decision on ${id} keeps your reason`);
    if (to !== 'discard') try { installGuarantor(p.project_dir, a, { mode: to, dry: true }); } catch (e) { throw fail(400, e.message); }
    // slop-rules-ui S3: a slop rule's Install keeps the texts it replaces in its decision (a second proposal with the same id replaces the
    // P- file whole), and its writes are Norn's in the store (lib/slop/rulestore.mjs): no hand-edit notice
    const was = to !== 'discard' && a.kind === 'slop' ? await beforeTexts(p.project_dir, [`${id}.json`, 'overrides.json']) : null;
    const d = await cx.rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'guarantors', question: `proposed guarantor ${id} for ${a.row.id}`, choice: to === 'discard' ? 'discard' : `install ${to}`, why: why.slice(0, 600), proposal: { id, row: a.row.id, to }, ...(was ? { rule_files: was } : {}) } });
    const written = to === 'discard' ? [] : installGuarantor(p.project_dir, a, { mode: to }).written;
    if (was) await noteWritten(p.state, p.project_dir, Object.keys(was), d.id);
    dropProposal(p.state, a.row.id);
    rescan(p);
    return { ok: true, id, decision: d.id, state: to, written };
  }
  // H6: the register draft's ONE card, Apply: its rows and prose that still stand in their file (draftNow) added to <project
  // folder>/rules/slop/register.json (applyRegisterDraft: rows only added, loaded before it stands), the decision first; Discard drops the
  // draft. Nothing in the project's repo. It rides on the switch route (id register, from drafted): the register is the guarantors' index, and
  // the page's switch act sends it with the owner's why
  async function registerApply(p, to, why) {
    const kept = readJsonS(registerDraftFile(p.state));
    if (!kept?.rows) throw fail(404, 'no register draft: reload the Rules view');
    if (!['apply', 'discard'].includes(to)) throw fail(400, 'a register draft goes to apply or discard');
    if (!why) throw fail(400, 'why is required: the decision on the register draft keeps your reason');
    const d = to === 'apply' ? draftNow(p, kept) : kept;
    if (to === 'apply') try { applyRegisterDraft(p.project_dir, d, { dry: true }); } catch (e) { throw fail(409, e.message); }
    const dec = await cx.rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'register', question: `register draft of ${d.at}`, choice: to, why: why.slice(0, 600), rows: d.rows.map(w => w.id).slice(0, 200) } });
    let out = null; if (to === 'apply') try { out = applyRegisterDraft(p.project_dir, d); } catch (e) { throw fail(400, e.message); }
    await fs.promises.rm(registerDraftFile(p.state), { force: true });
    rescan(p);
    return { ok: true, decision: dec.id, ...(out ?? { added: 0 }) };
  }
  return { routes: { 'POST /api/guarantor': ({ data }) => switchGuarantor(cx.projectOf(data), data) } };
};
