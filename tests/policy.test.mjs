// Port of meta/dash/tests/policy.test.mjs onto the engine policy (machine budget vs project policy, design D11).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { POLICY_DEFAULTS, SETTINGS, settingsView, applySettings, floorChanges, onlyChanged, writeBudget, generatedLines, rewriteMarked, merged, split, scopeOf, sectionOf, reservedHelpOn, crewMemoryOn, getPath } from '../engine/lib/policy.mjs';
import { world } from '../engine/lib/roadmap.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const budget=()=>({max_claude_workers:8,max_codex:5,max_astra:5,max_sol:5,usage_rate_cap_pct_per_h:0.43,reset:'2026-11-04T08:00 local',
  calib_time_utc:'2026-10-30T19:45:00Z',calib_pct:64,usd_per_pct:8.18,checkin_model:'claude-opus-5-5',checkin_effort:'medium',
  claude_model:'claude-opus-5-5',claude_effort:'medium',codex_astra_effort:'xhigh',codex_sol_effort:'medium',weekly_stop_pct:95});
const policy=()=>({lanes:{x:{note:'kept'}}});

test('every setting has one home, help text, recommended value and cost line; scope = machine | project',()=>{
  const keys=new Set();
  for(const s of SETTINGS) {
    assert.ok(!keys.has(s.key),'duplicate '+s.key);keys.add(s.key);
    for(const f of ['label','help','recommended','cost','group'])assert.ok(s[f]!==undefined&&s[f]!=='',s.key+' '+f);
    assert.ok(Array.isArray(s.readers)&&s.readers.length,s.key+' readers');
  }
  for(const g of ['agents','executors','context','iteration','budget','cadence'])assert.ok(SETTINGS.some(s=>s.group===g),g);
  const v=settingsView(merged(budget(),policy()));
  assert.equal(v.find(s=>s.key==='policy.context.implementer.handoff_k').value,300,'defaults fill a missing policy block');
  assert.equal(v.find(s=>s.key==='weekly_stop_pct').value,95);
  assert.equal(v.find(s=>s.key==='chat_hold_min').value,30,'machine default');
  assert.equal(v.find(s=>s.key==='policy.cadence.trigger_on_exit').home,'project.json policy.cadence.trigger_on_exit');
  assert.equal(v.find(s=>s.key==='max_codex').home,'machine budget.json max_codex');
  // D11: account-wide limits are machine scope, rules are project scope
  for(const k of ['max_claude_workers','max_codex','weekly_stop_pct','calib_pct','checkin_model','usage_rate_cap_pct_per_h'])assert.equal(scopeOf(k),'machine',k);
  for(const k of ['policy.critical_lanes','policy.context.runner.handoff_k','policy.pr.stuck_h'])assert.equal(scopeOf(k),'project',k);
});

test('applySettings validates (400) and changes only the named keys; split returns the two files',()=>{
  const b=merged(budget(),policy());
  const out=applySettings(b,{'policy.context.implementer.handoff_k':310,'max_sol':4,'policy.pr.auto_merge':false,'policy.executors.review.executor':'kestrel-implementer'},{agents:['kestrel-implementer','kestrel-planner','kestrel-runner']});   // a project's own agents (META-OOTB F-2: extra.agents)
  assert.equal(out.policy.context.implementer.handoff_k,310);assert.equal(out.max_sol,4);assert.equal(out.policy.pr.auto_merge,false);
  assert.equal(out.policy.executors.review.executor,'kestrel-implementer');assert.equal(out.policy.lanes.x.note,'kept','untouched keys survive');
  assert.equal(b.max_sol,5,'input not mutated');
  const s=split(out);assert.equal(s.budget.max_sol,4);assert.equal(s.budget.policy,undefined);assert.equal(s.policy.pr.auto_merge,false);
  const bad=[{'nope':1},{'max_codex':99},{'policy.context.implementer.handoff_k':95,'policy.context.implementer.no_new_step_k':100},
    {'policy.pr.auto_merge':'yes'},{'policy.executors.review.effort':'max'},{'policy.agents.max_lane_writers':2},
    {'policy.checkin.debounce_min':61},{'policy.critical_lanes':'gen'},{'max_astra':6},{'calib_pct':101}];
  for(const c of bad)assert.throws(()=>applySettings(b,c),e=>e.status===400,JSON.stringify(c));
});

// settings that did nothing went with their rows (owner Q-b-20: reserve_pct_for_doors; Q-b-58: old_days, dispatch_window.max; then the ones only
// the generated policy lines named; then the check-in interval, which no scheduler read); a file of before that still holds one
const GONE={reserve_pct_for_doors:5,'policy.done_lanes.old_days':2,'policy.dispatch_window.max':8,desired_burn_pct_per_h:0.7,'policy.critical_effort':'low',
  'policy.fallbacks.claude_over_guard':'wait','policy.fallbacks.codex_down':'agy','policy.iteration.round_estimate_default':7,'policy.iteration.escalation_multiplier':4,
  'policy.iteration.escalation_action':'re-scope','policy.iteration.escalation_effort':'low','policy.speed_mode.A':false,'policy.speed_mode.B':false,'policy.speed_mode.C':false,'policy.speed_mode.D':false,
  'policy.cadence.checkin_interval_min':60};
test('a budget or project file that still holds a setting that went loads and saves: no row and no generated line shows it, setting it is refused, the save keeps the rest',()=>{
  const b=merged(budget(),policy()),shown=()=>[settingsView(b),generatedLines(b)],was=shown();
  for(const [k,v] of Object.entries(GONE)){const ps=k.split('.');let o=b;for(const p of ps.slice(0,-1))o=(o[p]??={});o[ps.at(-1)]=v;}
  assert.deepEqual(shown(),was,'the rows and the generated lines are those of a file without them');
  const changes={max_sol:4,'policy.iteration.wall_time_multiplier':3},next=onlyChanged(b,changes,applySettings(b,changes)),file=path.join(mkTmp('meta-pol-'),'budget.json');
  assert.equal(writeBudget(file,split(b).budget,next),true);
  const out=merged(JSON.parse(fs.readFileSync(file,'utf8')),split(next).policy);   // the two files after the save
  for(const [k,v] of Object.entries(GONE)){assert.ok(!SETTINGS.some(s=>s.key===k),k);assert.equal(getPath(out,k),v,k+' stays in its file');
    assert.throws(()=>applySettings(b,{[k]:v}),e=>e.status===400&&/Unknown setting/.test(e.message),k);}
  assert.equal(out.max_sol,4);assert.equal(out.weekly_stop_pct,95);assert.equal(out.policy.iteration.wall_time_multiplier,3);
  // a raised worker minimum raises the settings below it: were an effort that went among them, the save would be refused
  const min=floorChanges(b,{worker_min_effort:'high'});
  assert.ok(min.raised.some(r=>r.key==='claude_effort'));assert.equal(applySettings(b,min.changes).worker_min_effort,'high');
});

test('generated prompt lines come from the policy and rewrite only marked lines',()=>{
  const p=merged(budget(),structuredClone(POLICY_DEFAULTS));p.policy.context.implementer.handoff_k=310;p.policy.iteration.wall_time_multiplier=3;
  const lines=generatedLines(p);
  assert.match(lines['context.implementer'],/past ~270k; at ~310k/);assert.match(lines['checkin'],/a run past 3x its time budget/);
  assert.match(lines['checkin'],/weekly guard 95 %, rate cap 0.43 %\/h/,'machine keys feed the check-in line');
  const doc='keep 1\nHANDOFF: old ~90k ~110k <!-- policy:context.implementer -->\nkeep 2 <!-- policy:unknown -->\n';
  const r=rewriteMarked(doc,lines);
  assert.equal(r.text.split('\n')[0],'keep 1');assert.match(r.text.split('\n')[1],/~310k.*<!-- policy:context\.implementer -->$/);
  assert.deepEqual(r.changed,['context.implementer']);assert.deepEqual(r.unknown,['unknown']);
  assert.equal(rewriteMarked('a\r\nb <!-- policy:checkin -->\r\n',lines).text.split('\r\n').length,3,'CRLF kept');
  for(const [end,last] of [['\r\n','\n'],['\n','\r\n']])assert.equal(rewriteMarked(`a\nb\nold <!-- policy:checkin -->${end}c${last}`,lines).text,`a\nb\n${lines.checkin} <!-- policy:checkin -->${end}c${last}`,'mixed line ends: the marked line is written, the lines before it stay');
  assert.deepEqual(rewriteMarked('see <!-- policy:checkin --> above',lines),{text:'see <!-- policy:checkin --> above',changed:[],unknown:[]},'a marker inside a line marks nothing');
});

test('NORN-CTX-1M: a _1m context row takes up to 1000k, a plain row keeps its 400k cap',()=>{
  const b=merged(budget(),policy());
  assert.equal(applySettings(b,{'policy.context.implementer_1m.hard_max_k':950}).policy.context.implementer_1m.hard_max_k,950);
  assert.throws(()=>applySettings(b,{'policy.context.implementer.hard_max_k':450}),e=>e.status===400);
  assert.throws(()=>applySettings(b,{'policy.context.planner_1m.hard_max_k':1001}),e=>e.status===400);
});

test('lane-collide S1b: policy.collide ships the SPEC 4.3 defaults; collide.mjs judges with them and a project overrides one kind',async()=>{
  const c=POLICY_DEFAULTS.collide;
  assert.equal(c.enabled,true);
  assert.deepEqual(c.kinds,{item:'warn',lead:'warn',goal:'shadow',territory:'warn',exclusive:'hold',resource:'hold',order:'hold',order_named:'warn',stale:'warn'});
  assert.deepEqual(c.commons,['tests/**','docs/**']);
  assert.equal(c.narrow_files,25); assert.equal(c.recent_days,3);
  assert.deepEqual(c.auto,{hold_exclusive:true,land_early:true,order_after:true,stale_fix:true,tell_worker:true,land_wait_min:45,remedies:[]});
  assert.deepEqual(c.demote,{undone:2,of:10});
  const { collidePolicy }=await import('../engine/lib/collide.mjs');
  assert.deepEqual(collidePolicy({collide:{kinds:{exclusive:'warn'}}}).kinds,{...c.kinds,exclusive:'warn'});
  assert.deepEqual(collidePolicy({collide:{auto:{land_early:false}}}).auto,{...c.auto,land_early:false});
  assert.deepEqual(collidePolicy(undefined),c);
});

test('RM-b-69 S2: policy.pr.stuck_h - default 72 h, 0 = off; one Settings row beside the merge settings (workers/claude)',()=>{
  assert.equal(POLICY_DEFAULTS.pr.stuck_h,72);
  const s=SETTINGS.find(x=>x.key==='policy.pr.stuck_h');
  assert.ok(s,'the Settings row'); assert.equal(s.recommended,'72'); assert.deepEqual(sectionOf(s),['workers','claude']);
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.pr.stuck_h').value,72,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.pr.stuck_h':0}).policy.pr.stuck_h,0,'0 = off');
  assert.throws(()=>applySettings(b,{'policy.pr.stuck_h':-1}),e=>e.status===400);
});

test('policy.roadmap idle thresholds: defaults 7 and 3, two Settings rows, and a project value changes D4 idle',()=>{
  assert.deepEqual(POLICY_DEFAULTS.roadmap,{idle_days:7,idle_now_days:3});
  const rows=['policy.roadmap.idle_days','policy.roadmap.idle_now_days'].map(k=>SETTINGS.find(x=>x.key===k));
  for(const s of rows){assert.ok(s,'the Settings row'); assert.equal(s.type,'int'); assert.deepEqual([s.min,s.max],[1,90]); assert.equal(scopeOf(s.key),'project'); assert.ok(s.help&&s.cost);
    assert.deepEqual(sectionOf(s),sectionOf(SETTINGS.find(x=>x.key==='policy.stuck.days_without_merge')),'beside the Stuck rows');}
  assert.deepEqual(rows.map(s=>s.recommended),['7','3']);
  assert.equal(SETTINGS.indexOf(rows[0]),SETTINGS.findIndex(x=>x.key==='policy.stuck.days_without_merge')+1,'right after the Stuck rows');
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.roadmap.idle_days').value,7,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.roadmap.idle_now_days':1}).policy.roadmap.idle_now_days,1);
  assert.throws(()=>applySettings(b,{'policy.roadmap.idle_days':0}),e=>e.status===400);
  const s=mkTmp('meta-pol-');
  assert.deepEqual(world({stateDir:s,project:{}}).idle,{days:7,now:3});
  assert.deepEqual(world({stateDir:s,project:{policy:{roadmap:{idle_days:1,idle_now_days:2}}}}).idle,{days:1,now:2},'a project value changes D4 idle');
});

test('pr-ask S4 (DEC-a-706): policy.pr.auto_merge - default on; a yes / no Settings row beside policy.pr.stuck_h (workers/claude)',()=>{
  assert.equal(POLICY_DEFAULTS.pr.auto_merge,true);
  const s=SETTINGS.find(x=>x.key==='policy.pr.auto_merge');
  assert.ok(s,'the Settings row'); assert.equal(s.type,'bool'); assert.equal(s.recommended,'on'); assert.deepEqual(sectionOf(s),['workers','claude']);
  assert.equal(SETTINGS.indexOf(s),SETTINGS.findIndex(x=>x.key==='policy.pr.stuck_h')+1,'right after stuck_h');
  assert.match(s.help,/as soon as its checks pass/); assert.match(s.help,/Off = the owner merges it by hand/);
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.pr.auto_merge').value,true,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.pr.auto_merge':false}).policy.pr.auto_merge,false);
});

test('dwarves S1b (owner Q-b-25): policy.crew.reserved_help - default on; a yes / no Settings row (workers/claude); reservedHelpOn reads it',()=>{
  assert.equal(POLICY_DEFAULTS.crew.reserved_help,true);
  const s=SETTINGS.find(x=>x.key==='policy.crew.reserved_help');
  assert.ok(s,'the Settings row'); assert.equal(s.type,'bool'); assert.equal(s.recommended,'on'); assert.deepEqual(sectionOf(s),['workers','claude']);
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.crew.reserved_help').value,true,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.crew.reserved_help':false}).policy.crew.reserved_help,false);
  assert.equal(reservedHelpOn({}),true,'missing = the default'); assert.equal(reservedHelpOn({crew:{reserved_help:false}}),false);
});

// dwarves S5b (DWARVES 1.4: "default off until S5 has run a week"): policy.crew.memory - a run of a dwarf loads its accepted lessons only when on
test('dwarves S5b: policy.crew.memory - default off; a yes / no Settings row right after reserved_help (workers/claude); crewMemoryOn reads it',()=>{
  assert.equal(POLICY_DEFAULTS.crew.memory,false);
  const s=SETTINGS.find(x=>x.key==='policy.crew.memory');
  assert.ok(s,'the Settings row'); assert.equal(s.type,'bool'); assert.equal(s.recommended,'off'); assert.deepEqual(sectionOf(s),['workers','claude']);
  assert.equal(SETTINGS.indexOf(s),SETTINGS.findIndex(x=>x.key==='policy.crew.reserved_help')+1,'right after reserved_help');
  assert.match(s.help,/Proposing and reviewing/); assert.deepEqual(s.readers,['norn run (runs.mjs withDwarf)']);
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.crew.memory').value,false,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.crew.memory':true}).policy.crew.memory,true);
  assert.equal(crewMemoryOn({}),false,'missing = the default (off)'); assert.equal(crewMemoryOn({crew:{memory:true}}),true); assert.equal(crewMemoryOn({crew:{memory:'yes'}}),false,'only true turns it on');
});

// RM-b-33 S1 (owner DIR-b-5): the header mood - three edges (% of the growth limit) and the colour switch, one Settings sub (voice/mood)
test('the mood settings save and read back: the three edges and policy.voice.mood_colour; edges not strictly rising, or at 0, are refused; the settings of the old open-findings count are gone',()=>{
  const keys=['policy.voice.mood_colour','policy.voice.mood_uneasy','policy.voice.mood_angry','policy.voice.mood_furious'];
  for(const k of keys){const s=SETTINGS.find(x=>x.key===k);assert.ok(s,k);assert.deepEqual(sectionOf(s),['voice','mood']);assert.equal(scopeOf(k),'project');assert.match(s.readers[0],/^dashboard header /,k+' names its reader');}
  const b=merged(budget(),policy()),view=settingsView(b);
  assert.deepEqual(keys.map(k=>view.find(x=>x.key===k).value),[true,50,75,100],'the defaults fill a missing policy block');
  const r=applySettings(b,{'policy.voice.mood_uneasy':10,'policy.voice.mood_angry':30,'policy.voice.mood_furious':120,'policy.voice.mood_colour':false});
  assert.deepEqual(r.policy.voice,{popups:'off',mood_colour:false,mood_face:true,mood_frenzy:true,mood_uneasy:10,mood_angry:30,mood_furious:120},'an edge may be past the limit');
  assert.throws(()=>applySettings(b,{'policy.voice.mood_angry':50}),e=>e.status===400&&/rise/.test(e.message),'an edge equal to the one below');
  assert.throws(()=>applySettings(b,{'policy.voice.mood_uneasy':80}),e=>e.status===400,'an edge above the next');
  assert.throws(()=>applySettings(b,{'policy.voice.mood_uneasy':0}),e=>e.status===400);
  const old=merged(budget(),{...policy(),voice:{mood_furious:60}});   // set in the old unit, a count of open findings: under the orange edge's default now
  assert.equal(applySettings(old,{'policy.voice.mood_colour':false}).policy.voice.mood_colour,false,'a save that sets no edge is not refused for the edges that stand');
  assert.throws(()=>applySettings(old,{'policy.voice.mood_uneasy':40}),e=>/rise/.test(e.message));
  for(const k of ['policy.voice.mood_top','policy.voice.daily_cap','policy.fixer.batch'])assert.ok(!SETTINGS.some(x=>x.key===k),k);
});

// RM-b-33 S2: his header face follows the band - one switch beside the colour, in the same sub, read by the dashboard header
test('policy.voice.mood_face saves and reads back, default on',()=>{
  const s=SETTINGS.find(x=>x.key==='policy.voice.mood_face');assert.ok(s);assert.equal(s.type,'bool');assert.deepEqual(sectionOf(s),['voice','mood']);assert.equal(scopeOf(s.key),'project');assert.match(s.readers[0],/^dashboard header /);
  assert.equal(POLICY_DEFAULTS.voice.mood_face,true);
  const b=merged(budget(),policy());assert.equal(settingsView(b).find(x=>x.key===s.key).value,true,'the default fills a missing policy block');
  const off=applySettings(b,{'policy.voice.mood_face':false});assert.equal(off.policy.voice.mood_face,false);
  assert.equal(settingsView(off).find(x=>x.key===s.key).value,false,'reads back');
  assert.equal(applySettings(off,{'policy.voice.mood_face':true}).policy.voice.mood_face,true);
});
// RM-b-33 S3: at the furious band his face yells in a short burst - one switch beside the face, in the same sub, read by the dashboard header
test('policy.voice.mood_frenzy saves and reads back, default on',()=>{
  const s=SETTINGS.find(x=>x.key==='policy.voice.mood_frenzy');assert.ok(s);assert.equal(s.type,'bool');assert.deepEqual(sectionOf(s),['voice','mood']);assert.equal(scopeOf(s.key),'project');assert.match(s.readers[0],/^dashboard header /);
  assert.equal(POLICY_DEFAULTS.voice.mood_frenzy,true);
  const b=merged(budget(),policy());assert.equal(settingsView(b).find(x=>x.key===s.key).value,true,'the default fills a missing policy block');
  const off=applySettings(b,{'policy.voice.mood_frenzy':false});assert.equal(off.policy.voice.mood_frenzy,false);
  assert.equal(settingsView(off).find(x=>x.key===s.key).value,false,'reads back');
  assert.equal(applySettings(off,{'policy.voice.mood_frenzy':true}).policy.voice.mood_frenzy,true);
});
// settings-models S2: the routing model rows take the catalogue's names; every model row carries its words; a blank one what it resolves to
test('routing model rows offer and accept every catalogue alias and id; labels and the blank\'s resolves come from models.mjs',async()=>{
  const pm=await import('../engine/lib/policy.mjs');
  assert.equal(pm.POLICY_MODELS,undefined,'the hand list is gone');
  const b=merged(budget(),{...policy(),executors:{planning:{executor:'planner',model:'fable'},review:{executor:'codex-sol',model:'gpt-old-1'},chores:{executor:'auto',model:''},images:{executor:'grok',model:''}}});
  for(const v of ['opus','claude-fable-5-2','fable','claude-sonnet-4-6','gpt-6.1-terra','gpt-5.6-luna',''])
    assert.equal(applySettings(b,{'policy.executors.docs.model':v}).policy.executors.docs.model,v,v);
  assert.throws(()=>applySettings(b,{'policy.executors.docs.model':'gpt-reserve'}),e=>e.status===400,'a hidden Codex model is not offered');
  const project={executors:{grok:{type:'cli',model:'grok-4.7'}}};
  const rows=Object.fromEntries(settingsView(b,{providers:['grok'],project}).map(s=>[s.key,s]));
  const pl=rows['policy.executors.planning.model'];
  assert.equal(pl.labels.fable,'Fable 5.2 · follows the newest Fable'); assert.equal(pl.labels['claude-opus-5-5'],'Opus 5.5 · pinned');
  assert.deepEqual(pl.resolves,{model:'claude-opus-5-5',label:'Opus 5.5',from:'the Claude worker model (claude_model)'});
  const rv=rows['policy.executors.review.model'];
  assert.ok(rv.options.includes('gpt-old-1'),'a value in force the catalogue does not know stays selectable');
  assert.equal(rv.labels['gpt-old-1'],'gpt-old-1 · not in the model list');
  assert.deepEqual(rv.resolves,{model:'gpt-6.1-sol',label:'GPT-6.1-Sol',from:'the codex-sol executor'});
  assert.match(rows['policy.executors.chores.model'].resolves.from,/check-in picks a Claude worker/);
  assert.deepEqual(rows['policy.executors.images.model'].resolves,{model:'grok-4.7',label:'grok-4.7',from:'the grok executor (project.json)'});
  for(const k of ['policy.checkin.merge_model','checkin_model','checkin_minor_model','chat_model','claude_model','worker_min_model']){
    const s=rows[k];assert.ok(s.labels,k);for(const o of s.options.filter(Boolean))assert.match(s.labels[o],/ · (pinned|follows)/,`${k} ${o}`);}
  assert.equal(rows.chat_model.labels[''],'the check-in model');
});

// model-limits S2a (PLAN-S2 4.1): one model_calib pair per catalogue family, in Usage calibration, saved to the machine budget
test('model_calib.<family>.pct / .time_utc: a Settings row per catalogue family, machine scope, split into the budget',()=>{
  for(const f of ['haiku','sonnet','opus','fable'])for(const k of [`model_calib.${f}.pct`,`model_calib.${f}.time_utc`]){
    const s=SETTINGS.find(x=>x.key===k);assert.ok(s,k);assert.deepEqual(sectionOf(s),['workers','calibration'],k);assert.equal(scopeOf(k),'machine',k);}
  const out=applySettings(merged(budget(),policy()),{'model_calib.fable.pct':83,'model_calib.fable.time_utc':'2026-12-01T00:15Z'});
  const s=split(out);assert.deepEqual(s.budget.model_calib,{fable:{pct:83,time_utc:'2026-12-01T00:15Z'}});assert.equal(s.policy.model_calib,undefined);
  for(const c of [{'model_calib.fable.pct':101},{'model_calib.fable.time_utc':'12-01 00:15'},{'model_calib.codex.pct':5}])
    assert.throws(()=>applySettings(merged(budget(),policy()),c),e=>e.status===400,JSON.stringify(c));
});

test('Q-a-112: the check-in, minor check-in and chat rows offer Fable 5.2 and say what it costs against Opus, from the price table', async () => {
  const { PRICES } = await import('../engine/lib/livecost.mjs');
  const f = PRICES.models['claude-fable-5-2'], o = PRICES.models['claude-opus-5-5'], x = +(f.output / o.output).toFixed(2);
  for (const k of ['checkin_model', 'checkin_minor_model', 'chat_model']) {
    const s = SETTINGS.find(r => r.key === k);
    assert.ok(s.options.includes('claude-fable-5-2'), k);
    for (const t of [s.help, s.cost]) assert.match(t, new RegExp(`Fable 5\.2 costs ${x}x Opus 5\.5 per input and output token`), k);
  }
});

// the ratio is typed (once, in policy.mjs): a new price list turns this red, so the texts follow it
test('every text that sets Opus against Sonnet names the ratio of the price list, for each kind of token', async () => {
  const { PRICES } = await import('../engine/lib/livecost.mjs'), [o, s] = ['opus', 'sonnet'].map(a => PRICES.models[PRICES.aliases[a]]);
  const said = SETTINGS.flatMap(r => [r.help, r.cost].filter(t => /Opus[^.]*Sonnet/.test(t)).map(t => [r.key, t]));
  assert.ok(said.length >= 15, `the nine routing rows and six more: ${said.length}`);
  for (const k of ['input', 'output', 'cache_read']) for (const [key, t] of said) assert.ok(t.includes(`Opus costs about ${+(o[k] / s[k]).toFixed(1)}x Sonnet per token`), `${key}, ${k}: ${t}`);
});

test('the cost line of a setting names what the code does: how many runs are counted, the model of a check-in with nothing new', async () => {
  const { USE } = await import('../engine/lib/codeuse.mjs'), { wakeClass } = await import('../engine/lib/gate.mjs'), cost = k => SETTINGS.find(s => s.key === k).cost;
  for (const [kind, who] of [['cli', 'a command'], ['hook', 'a hook call'], ['tick', 'a tick']]) assert.ok(cost('policy.code.use').includes(`${who} 1 in ${USE.kinds[kind].every}`), `${who}: ${cost('policy.code.use')}`);
  assert.equal(wakeClass({ forced: true, changes: [] }), 'minor', 'a forced check-in with nothing new');
  assert.match(cost('checkin_max_quiet_min'), /Minor check-in model/); assert.doesNotMatch(cost('checkin_max_quiet_min'), /Opus/);
});

test('usage-context S5 (DEC-a-886): policy.sizing.split_turns - default 60 turns; a Settings row beside the sizing verdict; applySettings writes it',()=>{
  assert.equal(POLICY_DEFAULTS.sizing.split_turns,60);
  const s=SETTINGS.find(x=>x.key==='policy.sizing.split_turns');
  assert.ok(s,'the Settings row'); assert.deepEqual(sectionOf(s),['agents','context','sizing']); assert.ok(s.readers.includes('norn run'),'norn run reads it');
  const b=merged(budget(),policy());
  assert.equal(settingsView(b).find(x=>x.key==='policy.sizing.split_turns').value,60,'the default fills a missing policy block');
  assert.equal(applySettings(b,{'policy.sizing.split_turns':80}).policy.sizing.split_turns,80);
});
