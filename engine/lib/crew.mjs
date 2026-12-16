// Crew (DWARVES.md 1.3, 1.5, 1.6): the machine-wide named workers ("dwarves") that take the worker runs, one run at a time. The store
// is <state_root>/crew/crew.jsonl: append-only dwarf events (hire, rename, look, pin, unpin, retire, recall, and the memory's lesson,
// memory-reset, memory-restore: lessons.mjs; each with by + at), folded by
// records.mjs fold under the store's own lock. A node's state root is its own, so a federated node serves its runs from its own crew.
// Assignment happens at the start of a worker run (runs.mjs), under this lock, so two launches never take one dwarf. A dwarf's name is
// generated (drawName: a given name + a surname, seeded by the home and a counter), unique among every dwarf this machine knows (its
// own crew and the other homes' dwarves in the fetched run copies) and carried by its hire / rename event; its id stays the key of its
// runs. Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fold, readEvents, readEventsAsync, parseEvents, withLock, withLockAsync, isoSec, homeOf, copyFile, crewFile, loadState } from './records.mjs';
import { wrote } from './livestate.mjs';
import { isMergeStage } from './usageguard.mjs';
import { EFFORT_ORDER } from './floor.mjs';
import { BUILT_IN, modelInfo, loadCatalogueA } from './models.mjs';
import { dwarfMemory, lessonRefusal, lessonPlan, resetPlan, restorePlan, forkCopies, memoryReverse, lessonAdd, lessonRef, whereOf, WHERE_SCOPES } from './lessons.mjs';

export class CrewError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

// ---------- the crew (DWARVES.md 1.3): a lane's worker run takes a dwarf; Norn's own steps and helpers take none ----------
export const takesDwarf = o => !['checkin', 'audit', 'interactive'].includes(o.kind) && o.role !== 'helper' && !isMergeStage(o.stage);

// ---------- the names (1.6): original, dwarvish in feel (Norse / Scots / Old English parts), never a character of a book or a game ----------
// a given name is a head + a tail ("Brak" + "dun"); a surname is mostly a clan compound (stone, iron, forge ... + -beard, -fist, -delve ...),
// else a patronymic ("Haldursson"), a Scots "Mac" form ("MacHaldur") or "son of Haldur". ~2,500 given names x ~2,400 clan surnames.
export const GIVEN_HEAD = ['Brak', 'Dun', 'Gor', 'Hal', 'Kar', 'Bram', 'Thrak', 'Dorn', 'Grim', 'Hrod', 'Ulf', 'Torg', 'Mag', 'Ruk', 'Skar', 'Brun',
  'Hag', 'Vond', 'Ord', 'Arn', 'Ast', 'Bjor', 'Eld', 'Gar', 'Har', 'Ing', 'Jor', 'Kol', 'Lod', 'Mor', 'Nor', 'Odd', 'Rag', 'Sig', 'Stig', 'Var',
  'Gund', 'Hjal', 'Kjar', 'Bor', 'Dag', 'Durn', 'Gunn', 'Hed', 'Rur', 'Aldr', 'Bodd', 'Crag', 'Fearg', 'Lach', 'Murd', 'Tav', 'Wulf', 'Leof',
  'Ead', 'Os', 'Cyn', 'Brod', 'Grum', 'Thurg', 'Vigg', 'Ketil', 'Ulm', 'Skeg', 'Hrafn'];
export const GIVEN_TAIL = ['ric', 'din', 'grim', 'dor', 'rik', 'ak', 'un', 'ur', 'gar', 'mund', 'nar', 'vald', 'stan', 'wulf', 'bek', 'dal', 'li',
  'ok', 'rak', 'bur', 'dur', 'gun', 'helm', 'kell', 'mir', 'vik', 'ald', 'brand', 'mod', 'red', 'wald', 'ir', 'eth', 'ek', 'orn', 'is', 'ar', 'olf'];
export const CLAN_HEAD = ['Stone', 'Iron', 'Copper', 'Coal', 'Granite', 'Flint', 'Slate', 'Anvil', 'Forge', 'Deep', 'Ember', 'Ash', 'Cinder', 'Tin',
  'Gold', 'Silver', 'Bronze', 'Steel', 'Bright', 'Grey', 'Black', 'Red', 'Broad', 'Rune', 'Gem', 'Ore', 'Shale', 'Basalt', 'Quartz', 'Oak', 'Frost',
  'Thunder', 'Storm', 'Hearth', 'Brew', 'Barrel', 'Axe', 'Pick', 'Chisel', 'Bellows', 'Lode', 'Vein', 'Cave', 'Moss', 'Root', 'Crag', 'Peak',
  'Gravel', 'Marble', 'Garnet', 'Amber', 'Jet', 'Lead', 'Pewter', 'Rock', 'Boulder', 'Cobble', 'Mead', 'Ale', 'Torch', 'Lantern', 'Rust', 'Brass', 'Nickel'];
export const CLAN_TAIL = ['son', 'beard', 'hand', 'fist', 'delve', 'hammer', 'forge', 'helm', 'shield', 'brow', 'back', 'foot', 'mantle', 'heart',
  'axe', 'mail', 'vein', 'cleft', 'mug', 'breaker', 'cutter', 'smith', 'wright', 'bender', 'mender', 'grip', 'arm', 'born', 'mane', 'brand',
  'tongs', 'shaper', 'hewer', 'digger', 'braid', 'keg', 'knuckle', 'delver'];
// the canon a draw could reproduce (Tolkien, the Eddas' list of dwarves, Warcraft, Warhammer, the Realms, Dragonlance, Discworld, the Witcher),
// as nameKey keys: a draw whose full name, given name or surname is one of them is drawn again
export const DENY = new Set(['thorin', 'balin', 'dwalin', 'fili', 'kili', 'dori', 'nori', 'ori', 'oin', 'gloin', 'bifur', 'bofur', 'bombur', 'durin',
  'thror', 'thrain', 'dain', 'nain', 'fundin', 'farin', 'borin', 'frerin', 'gror', 'groin', 'dis', 'gimli', 'floi', 'frar', 'loni', 'nar', 'telchar',
  'narvi', 'azaghal', 'mim', 'khim', 'ibun', 'oakenshield', 'ironfoot', 'stonehelm', 'longbeard', 'firebeard', 'broadbeam', 'stiffbeard',
  'blacklock', 'stonefoot', 'beorn', 'andvari', 'austri', 'vestri', 'nordri', 'sudri', 'brokk', 'brokkr', 'eitri', 'sindri', 'alvis', 'regin',
  'fafnir', 'fjalar', 'galar', 'dvalin', 'yngvi', 'frosti', 'hornbori', 'haugspori', 'vindalf', 'thekk', 'magni', 'muradin', 'brann', 'bronzebeard',
  'wildhammer', 'falstad', 'kurdran', 'thaurissan', 'mekkatorque', 'moira', 'dagran', 'ironforge', 'gotrek', 'gurnisson', 'thorgrim',
  'grudgebearer', 'ungrim', 'ironfist', 'belegar', 'ironhammer', 'ironbrow', 'thorek', 'grombrindal', 'grungni', 'grimnir', 'valaya', 'makaisson',
  'malakai', 'snorri', 'nosebiter', 'bugman', 'kazador', 'burlok', 'damminson', 'bruenor', 'battlehammer', 'pwent', 'fireforge', 'ironfoundersson',
  'littlebottom', 'zoltan', 'chivay', 'yarpen', 'zigrin', 'diggums']);
/** a name as its comparison key: no accents, lower case, letters and single spaces ("MacHaldur" -> "machaldur") */
export const nameKey = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
/** a name as a dwarf id: its key with hyphens ("Brakdun son of Haldur" -> "brakdun-son-of-haldur") */
export const slugOf = s => nameKey(s).replace(/ /g, '-');
/** what one dwarf takes from the draws: its id, its name key and its given name ('@' + key: two dwarves a page shows side by side never share a first name) */
export const takenKeys = (id, name) => [id, nameKey(name), '@' + nameKey(String(name ?? '').split(' ')[0])].filter(Boolean);
const three = s => s.replace(/([a-z])\1\1/g, '$1$1');   // a joint of three letters keeps two: "Odd" + "dal" = "Oddal", "Brass" + "son" = "Brasson"
const givenOf = (h, t) => three(GIVEN_HEAD[h % GIVEN_HEAD.length] + GIVEN_TAIL[t % GIVEN_TAIL.length]);
/** the name of one seed (pure): { given, surname, name, parts } from the seed's sha256; parts: the keys the deny list is checked on */
export function nameOf(seed) {
  const b = crypto.createHash('sha256').update(String(seed)).digest(), u = i => b.readUInt32BE(i * 4);
  const given = givenOf(u(1), u(2)), other = givenOf(u(5), u(6)), form = u(0) % 100;
  const [surname, part] = form < 80 ? [three(CLAN_HEAD[u(3) % CLAN_HEAD.length] + CLAN_TAIL[u(4) % CLAN_TAIL.length])]
    : form < 88 ? [`${other}${other.endsWith('s') ? 'on' : 'sson'}`, other] : form < 95 ? [`Mac${other}`, other] : [`son of ${other}`, other];
  const name = `${given} ${surname}`;
  return { given, surname, name, parts: [name, given, surname, ...(part ? [part] : [])].map(nameKey) };
}
// a clan compound of one word twice ("Forgeforge", "Axeaxe")
const twice = s => CLAN_HEAD.some(h => s === h + h.toLowerCase());
/**
 * The name of a hire or a rename (pure): the first draw of the seeds <home>/<n>/0, /1, ... that the deny list lets through and whose name
 * key, given name and id no dwarf in `taken` (takenKeys: name keys, '@' given-name keys, ids) holds. -> { id, name }
 */
export function drawName({ home, n, taken = new Set(), deny = DENY }) {
  for (let k = 0; k < 10000; k++) {
    const d = nameOf(`${home}/${n}/${k}`), id = slugOf(d.name);
    if (!d.parts.some(p => deny.has(p)) && !twice(d.surname) && !taken.has(nameKey(d.name)) && !taken.has('@' + nameKey(d.given)) && !taken.has(id)) return { id, name: d.name };
  }
  throw new CrewError(`no free dwarf name after 10000 draws (home ${home}, name ${n})`, 1);
}

/** a run's dwarf as a person reads it, from the run's data: its name (dwarf_name: the crew's current name, records.mjs loadState / copyItems), else its id; null for no dwarf */
export const dwarfDisplay = d => (d?.dwarf ? d.dwarf_name ?? d.dwarf : null);
/** a run's dwarf as a page row field: { id, name, look? } | null (a run with no dwarf: a check-in, a merge, a run from before the crew);
 * look: the stored look config (dwarf_look, records.mjs loadState) the page draws as the icon - none on another home's run, so no icon */
export const dwarfOf = r => (r?.data?.dwarf ? { id: r.data.dwarf, name: dwarfDisplay(r.data), ...(r.data.dwarf_look ? { look: r.data.dwarf_look } : {}) } : null);
/** the kind word a page shows for a run with no dwarf (3.3): Norn's own steps by their kind, a run from before the crew as 'worker' */
export const kindWord = d => (d?.kind === 'checkin' ? 'check-in' : d?.kind === 'audit' ? 'audit' : d?.kind === 'interactive' ? 'session' : d?.role === 'helper' ? 'helper'
  : String(d?.stage ?? '').toUpperCase() === 'MERGE' ? 'merge' : 'worker');
/** the page fields of a run's doer: { dwarf: { id, name } | null, kind_word: null | the kind word when it has no dwarf } */
export const doerOf = r => { const dwarf = dwarfOf(r); return { dwarf, kind_word: dwarf ? null : kindWord(r?.data) }; };

// ---------- the look (DWARVES 3.4): one configuration of option ids per dwarf, drawn by engine/dash/norn/dwarf.mjs as the icon and the figure ----------
// The model lives here, not beside the drawing: the hire rolls it at launch (runs.mjs), and engine/lib may not import engine/dash (K10).
// Option ids, never indexes: an option added later changes no stored face. Layer order is the roll order, so it never changes either.
export const LOOK_LAYERS = {
  skin: ['pale', 'fair', 'tan', 'brown', 'deep'], face: ['square', 'broad', 'narrow'], eyes: ['blue', 'green', 'brown', 'grey', 'amber'],
  hair: ['black', 'brown', 'auburn', 'ginger', 'blond', 'grey', 'white'], hairstyle: ['bald', 'crop', 'long', 'topknot', 'wild'],
  beard: ['short', 'full', 'forked', 'braided', 'spade', 'stubble'], moustache: ['none', 'walrus', 'handlebar', 'thin'],
  headwear: ['none', 'hood', 'helm', 'horned', 'cap', 'crown', 'headband'], extra: ['none', 'eyepatch', 'pipe', 'earring'],
  clothing: ['red', 'blue', 'green', 'brown', 'purple', 'teal', 'ochre'], armour: ['none', 'mail', 'plate', 'leather', 'apron'],
  belt: ['brown', 'black', 'red'], boots: ['brown', 'black', 'grey'], tool: ['axe', 'hammer', 'pick', 'lantern', 'none'],
};
// the layers a 16 px icon shows plainly (eyes are 1 px; clothing shows only under a hood or a cap): what the hire rule compares
const ICON_LAYERS = ['skin', 'face', 'hair', 'hairstyle', 'beard', 'moustache', 'headwear', 'extra'];
const fnv1a = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h; };
const mulberry32 = a => () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** the config of one roll (pure, the same on every machine): FNV-1a of `id#roll` seeds mulberry32, one draw per layer in LOOK_LAYERS order */
export function rollLook(id, roll) {
  const r = mulberry32(fnv1a(`${id}#${roll}`));
  return Object.fromEntries(Object.entries(LOOK_LAYERS).map(([l, o]) => [l, o[Math.floor(r() * o.length)]]));
}
// two faces tell apart at a glance: 3 icon layers differ, headwear or hair colour among them
const distinct = (a, b) => ICON_LAYERS.filter(l => a[l] !== b[l]).length >= 3 && (a.headwear !== b.headwear || a.hair !== b.hair);
/** the look a hire gets (pure): the first roll from 0 whose config is distinct from every config in `others` (the active dwarves'); { roll, config } */
export function hireLook(id, others = []) {
  for (let roll = 0; ; roll++) { const config = rollLook(id, roll); if (roll >= 200 || others.every(o => distinct(config, o))) return { roll, config }; }
}
// a look event's refusal: every layer one of its option ids, the roll a whole number
function checkLook({ roll, config }) {
  const l = Object.keys(LOOK_LAYERS).find(k => !LOOK_LAYERS[k].includes(config?.[k]));
  if (l) throw new CrewError(`a look needs every layer: ${l} is ${JSON.stringify(config?.[l] ?? null)} (${LOOK_LAYERS[l].join(' | ')})`);
  if (!Number.isInteger(roll) || roll < 0) throw new CrewError(`a look's roll is a whole number (got ${JSON.stringify(roll ?? null)})`);
}

// the dwarf state machine for records.mjs fold (no prefix, no counter: a dwarf's id is the slug of the name it was hired with)
export const CREW_KINDS = { dwarf: { events: {
  hire: { from: null, to: 'active' },
  rename: { from: ['active', 'retired'], to: null },
  pin: { from: ['active'], to: null },
  unpin: { from: ['active', 'retired'], to: null },
  retire: { from: ['active'], to: 'retired' },
  recall: { from: ['retired'], to: 'active' },
  look: { from: ['active', 'retired'], to: null },
  config: { from: ['active'], to: null },   // S4b (1.5 Config): the role limit, model / effort override and prompt additions, whole, with the one it replaced
  lesson: { from: ['active', 'retired'], to: null },   // S5: the memory (lessons.mjs); a retired dwarf's stays, ruled and restorable
  'memory-reset': { from: ['active', 'retired'], to: null },
  'memory-restore': { from: ['active', 'retired'], to: null },
} } };
export const CREW_EVENTS = Object.keys(CREW_KINDS.dwarf.events);

export const crewDir = state => path.dirname(crewFile(state));
/** the project of a state dir as a pin names it (<project>/<lane>): the state dir's own name */
export const projectOf = state => path.basename(path.resolve(state));

/** the store's events; an unreadable store throws a CrewError in words (DWARVES 4: a launch refuses, it never runs nameless) */
export function readCrew(state) {
  const f = crewFile(state);
  try { return readEvents(f); } catch (e) {
    throw new CrewError(`crew store ${f.replace(/\\/g, '/')} unreadable (${e.message}): no worker run starts without a dwarf - repair or move the file`, 1);
  }
}

/** events -> { dwarves: { id: { id, name, named, state, hired, order, pins, look, prev_look, config, prev_config, of, memory, retired?, why? } } } (pure; named: a hire / rename gave the
 * name, else it is the id; look / prev_look: the newest `look` event's { roll, config } and the one before it, Back's target; null before the first;
 * of: the dwarf a Fork made this one an apprentice of; memory: lessons.mjs dwarfMemory; config / prev_config: the newest `config` event's
 * config ({} = none) and the one it replaced, Restore's target (null: nothing to restore - no config yet, or a Fork's copy) */
export function crewState(events) {
  const { items } = fold(events.map(e => ({ ...e, ts: e.at })), CREW_KINDS);
  const dwarves = {};
  for (const it of Object.values(items)) {
    let pins = [], retired = null, why = null, name = null, look = null, prev = null, config = {}, prevConfig = null;
    for (const h of it.history) {
      if ((h.ev === 'hire' || h.ev === 'rename') && typeof h.data.name === 'string' && h.data.name.trim()) name = h.data.name;
      if (h.ev === 'pin' && !pins.includes(h.data.lane)) pins.push(h.data.lane);
      if (h.ev === 'unpin') pins = h.data.lane ? pins.filter(l => l !== h.data.lane) : [];
      if (h.ev === 'retire') { retired = { seq: h.seq, at: h.ts }; why = h.data.why ?? null; }
      if (h.ev === 'recall') { retired = null; why = null; }
      if (h.ev === 'look') { prev = look; look = { roll: h.data.roll, config: h.data.config }; }
      if (h.ev === 'config') { config = configPart(h.data); prevConfig = h.data.prev ?? null; }
    }
    dwarves[it.id] = { id: it.id, name: name ?? it.id, named: !!name, state: it.state, hired: it.created, order: it.history[0].seq, pins, look, prev_look: prev, config, prev_config: prevConfig,
      of: it.history[0].data?.of ?? null, memory: dwarfMemory(it.history),
      ...(retired ? { retired: retired.at, retired_seq: retired.seq, why } : {}) };
  }
  return { dwarves };
}

/**
 * Who takes a worker run (pure, 1.3 rules 1-3). run: { project, lane, role, harness, fixed } (role: the run's agent role; harness: its
 * executor's; fixed: the brief or a flag gave its model / effort); busy: { dwarf id: RUN id of its running run };
 * past: [{ dwarf, project, lane, at }] (every run a dwarf took, machine-wide); help: policy.crew.reserved_help, read by the caller
 * (policy.mjs reservedHelpOn). -> { dwarf } | { hire: true } | { wait: words }. Rule 2 picks only among dwarves whose config allows the
 * run (takesRun); a pin is the owner's own choice and wins over the dwarf's config (a fixed model then runs without the override).
 */
export function pickDwarf(state, run, busy = {}, past = [], { help = false } = {}) {
  const key = `${run.project}/${run.lane}`, active = Object.values(state.dwarves).filter(d => d.state === 'active');
  const pinned = active.find(d => d.pins.includes(key));
  if (pinned) return busy[pinned.id] ? { wait: `dwarf: ${pinned.name} is busy on ${busy[pinned.id]}` } : { dwarf: pinned.id };
  // owner Q-b-25 (softhelp): an unpinned dwarf first; with help on, an idle pinned one before a hire (this lane has no pin, so it is
  // unreserved; a reserved lane returned above). The same rule 2 order then picks within the pool.
  const notBusy = active.filter(d => !busy[d.id] && takesRun(d, run)), unpinned = notBusy.filter(d => !d.pins.length);
  const free = unpinned.length || !help ? unpinned : notBusy;
  if (!free.length) return { hire: true };
  const ids = new Set(free.map(d => d.id)), mine = past.filter(p => ids.has(p.dwarf));
  const last = mine.filter(p => p.project === run.project && p.lane === run.lane).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  if (last) return { dwarf: last.dwarf };
  const n = {}, lastAt = {};
  for (const p of mine) { if (p.project === run.project) n[p.dwarf] = (n[p.dwarf] || 0) + 1; if (String(p.at) > String(lastAt[p.dwarf] ?? '')) lastAt[p.dwarf] = p.at; }
  const idle = d => String(lastAt[d.id] ?? d.hired);
  const [best] = free.sort((a, b) => (n[b.id] || 0) - (n[a.id] || 0) || idle(a).localeCompare(idle(b)) || a.order - b.order);
  return { dwarf: best.id };
}

// ---------- the config (S4b, 1.3 / 1.5): a role limit, a model / effort override (an owner's experiment), prompt additions ----------
/** the agent roles a dwarf's role limit names (ctxlimit.mjs ctxRole, its _1m tier aside; a check-in takes no dwarf) */
export const DWARF_ROLES = ['implementer', 'planner', 'runner'];
export const PROMPT_MAX = 400;
const CONFIG_KEYS = ['roles', 'model', 'harness', 'effort', 'prompt'];
const configPart = x => Object.fromEntries(CONFIG_KEYS.filter(k => x?.[k] !== undefined).map(k => [k, x[k]]));
const overrides = c => !!(c.model || c.effort);
// a config event's refusal (every event: an act's, an Undo's, a Fork's copy), else null; harness: the model's, so a pick can match the run's
function configRefusal(c) {
  if (c.roles !== undefined && (!Array.isArray(c.roles) || !c.roles.length || c.roles.some(r => !DWARF_ROLES.includes(r)))) return `--roles wants ${DWARF_ROLES.join(' | ')}, comma-separated (got ${JSON.stringify(c.roles)})`;
  if (c.model !== undefined && (typeof c.model !== 'string' || !/^\S+$/.test(c.model) || typeof c.harness !== 'string')) return `a model override needs a model and its harness (got ${JSON.stringify(c.model)})`;
  if (c.harness !== undefined && c.model === undefined) return 'a harness without a model override';
  if (c.effort !== undefined && !EFFORT_ORDER.includes(c.effort)) return `--effort wants ${EFFORT_ORDER.join(' | ')} (got ${JSON.stringify(c.effort)})`;
  if (c.prompt !== undefined && (typeof c.prompt !== 'string' || !c.prompt.trim())) return 'prompt additions are text';
  if (c.prompt !== undefined && c.prompt.length > PROMPT_MAX) return `prompt additions are at most ${PROMPT_MAX} characters (got ${c.prompt.length})`;
  return null;
}
/** a config from the CLI's or the form's parts (pure; '', none or any clears a part; roles a list or comma-separated); the model's
 *  harness from the catalogue cat (an unknown model is refused) -> { roles?, model?, harness?, effort?, prompt? } */
export function configFrom(x = {}, cat = BUILT_IN) {
  const none = v => v === undefined || v === null || ['', 'none', 'any'].includes(String(v).trim()), out = {};
  if (!none(x.roles)) out.roles = [...new Set((Array.isArray(x.roles) ? x.roles : String(x.roles).split(',')).map(r => String(r).trim()).filter(Boolean))];
  if (!none(x.model)) {
    out.model = String(x.model).trim(); out.harness = modelInfo(cat, out.model).harness;
    if (!out.harness) throw new CrewError(`--model ${out.model} is not in the model list (norn models)`);
  }
  if (!none(x.effort)) out.effort = String(x.effort).trim();
  if (!none(x.prompt)) out.prompt = String(x.prompt).trim();
  const why = configRefusal(out);
  if (why) throw new CrewError(why);
  return out;
}
export const configWords = c => [c.roles && `roles ${c.roles.join(', ')}`, c.model && `model ${c.model}`, c.effort && `effort ${c.effort}`, c.prompt && `prompt ${JSON.stringify(c.prompt)}`].filter(Boolean).join(' · ')
  || 'no role limit, no override, no prompt additions';
/** the model / effort a dwarf's override gives run (pickDwarf's run), else null: none set, the run's model fixed by the brief or a flag
 *  (1.3: the owner's experiment never overrules an explicit choice), or a model of another harness than the run's executor */
export function dwarfOverride(d, run) {
  const c = d.config || {};
  if (!overrides(c) || run.fixed || (c.model && run.harness && c.harness !== run.harness)) return null;
  return { ...(c.model ? { model: c.model } : {}), ...(c.effort ? { effort: c.effort } : {}) };
}
// rule 2's filter: the role limit names the run's role, and an override applies to it
const takesRun = (d, run) => (!d.config?.roles || !run.role || d.config.roles.includes(run.role)) && (!overrides(d.config || {}) || !!dwarfOverride(d, run));

// ---------- the names a draw must avoid and the home its seed carries (machine-wide: every state dir under the crew's state root) ----------
const dirsOf = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort(); } catch { return []; } };
/** the other homes' dwarves this machine has seen: the takenKeys of every dwarf in the fetched run copies (<project>/homes/<h>/copy) */
export function seenNames(state) {
  const root = path.dirname(path.resolve(state)), out = new Set();
  for (const p of dirsOf(root)) for (const h of dirsOf(path.join(root, p, 'homes'))) {
    let evs; try { evs = readEvents(copyFile(path.join(root, p), h, 'run')); } catch { continue; }
    for (const e of evs) if (e.data?.dwarf) for (const k of takenKeys(e.data.dwarf, e.data.dwarf_name ?? e.data.dwarf)) out.add(k);
  }
  return out;
}
/** the home a name's seed carries: this machine's home id (the home.json of a synced project: the cut's copy of machine.json ledger.home_id), else the hostname */
export function homeSeed(state) {
  const root = path.dirname(path.resolve(state));
  for (const p of dirsOf(root)) { const h = homeOf(path.join(root, p)); if (h) return h.id; }
  return os.hostname();
}

// a new dwarf's name: the n of the seed counts the names given so far; taken: every own dwarf's name and id + the other homes' (others)
const freshName = (state, events, st, others, home) => drawName({ home: home ?? homeSeed(state), n: events.filter(e => e.ev === 'hire' || e.ev === 'rename').length + 1,
  taken: new Set([...others, ...Object.values(st.dwarves).flatMap(d => takenKeys(d.id, d.name))]) });

// ---------- the store's writes: one lock, the checked events appended (the caller's work may run inside the lock: withCrew) ----------
const LANE_RE = /^[^/\s]+\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
function checkEvent(st, { ev, id, data }) {
  const def = CREW_KINDS.dwarf.events[ev];
  if (!def) throw new CrewError(`unknown crew event ${JSON.stringify(ev)} (${CREW_EVENTS.join(' | ')})`);
  const d = st.dwarves[id];
  if (ev === 'hire' || ev === 'rename') {
    if (!nameKey(data.name)) throw new CrewError(`${ev} needs a name`);
    const twin = Object.values(st.dwarves).find(x => x.id !== id && nameKey(x.name) === nameKey(data.name));
    if (twin) throw new CrewError(`the name ${data.name} is ${twin.id}'s`);
  }
  if (def.from === null) { if (d) throw new CrewError(`${id} is already hired`); return; }
  if (!d) throw new CrewError(`no dwarf ${JSON.stringify(id)} in the crew (norn crew list)`);
  if (!def.from.includes(d.state)) throw new CrewError(`${d.name} is ${d.state}; ${ev} needs ${def.from.join(' | ')}`);
  if (ev === 'pin') {
    if (!LANE_RE.test(data.lane || '')) throw new CrewError(`--lane wants <project>/<lane> (got ${JSON.stringify(data.lane ?? '')})`);
    const other = Object.values(st.dwarves).find(x => x.state === 'active' && x.pins.includes(data.lane));
    if (other) throw new CrewError(`${data.lane} is already pinned to ${other.name}${other.id === id ? '' : ` - unpin ${other.id} first`}`);
  }
  if (ev === 'retire' && !String(data.why || '').trim()) throw new CrewError('retire needs --why');
  if (ev === 'look') checkLook(data);
  if (ev === 'config') { const c = configRefusal(data); if (c) throw new CrewError(c); }
  const mem = ev === 'lesson' || ev.startsWith('memory-') ? lessonRefusal(d, ev, data) : null;
  if (mem) throw new CrewError(mem);
}
/**
 * Run fn({ state, hire(by), check(ev, id, data), act(ev, id, by, data) }) under the crew lock (check: act's refusal, nothing written); its
 * writes are appended as it makes them, so the caller's own write (the run's start event) lands while the lock still holds. An unreadable
 * store throws before fn runs. hire draws a fresh name (drawName) and returns the new dwarf's id. o.home / o.seen: the seed's home and the
 * other homes' names (default homeSeed / seenNames).
 * A dwarf whose hire carries no name gets a drawn name here first, once: a rename event with { name } only; its id stays the key of its runs.
 * A hire rolls its look (hireLook against the active dwarves) into a `look` event; a dwarf from before the looks gets one here, once, the same way.
 */
export function withCrew(state, fn, { now = () => new Date(), home, seen } = {}) {
  const dir = crewDir(state), file = crewFile(state);
  fs.mkdirSync(dir, { recursive: true });
  return withLock(path.join(dir, 'crew.lock'), () => {
    const events = readCrew(state);
    let st = crewState(events), seq = events.reduce((m, e) => Math.max(m, e.seq), 0);
    const append = (ev, id, by, data = {}) => {
      checkEvent(st, { ev, id, data });
      const env = { v: 1, seq: ++seq, at: isoSec(now()), id, kind: 'dwarf', ev, by, data };
      const fd = fs.openSync(file, 'a');
      try { fs.writeSync(fd, JSON.stringify(env) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      events.push(env); st = crewState(events);
      return env;
    };
    let others = null;   // the other homes' names, read once, on the first draw
    const draw = () => freshName(state, events, st, others ??= seen ?? seenNames(state), home);
    for (const d of Object.values(st.dwarves).filter(x => !x.named).sort((a, b) => a.order - b.order)) append('rename', d.id, 'launcher', { name: draw().name });
    const roll = (id, by) => append('look', id, by, { ...hireLook(id, Object.values(st.dwarves).filter(x => x.id !== id && x.state === 'active' && x.look).map(x => x.look.config)), prev: null, act: 'hire' });
    for (const d of Object.values(st.dwarves).filter(x => !x.look).sort((a, b) => a.order - b.order)) roll(d.id, 'launcher');
    const ctx = {
      get state() { return st; },
      hire(by = 'launcher') { const { id, name } = draw(); append('hire', id, by, { name }); roll(id, by); return id; },
      draw,   // a fresh { id, name } (Fork's apprentice), nothing written
      check: (ev, id, data = {}) => checkEvent(st, { ev, id, data }),
      stage: (plan, by) => stagePlan(events, plan, by, now()),   // a whole plan checked in order (a fork's events land on a dwarf not hired yet)
      act: append,
    };
    return fn(ctx);
  });
}

// ---------- the owner's acts (1.5): one plan for `norn crew` and the Dwarves page; each act is its crew events + one DEC (the dwarf in its
// links, every event carrying the DEC's id), and Undo is the reverse events + a DEC that cites the first ----------
export const CREW_ACTS = ['pin', 'unpin', 'retire', 'recall', 'look', 'config', 'fork', 'reset', 'restore', 'lesson'];
export const lookWords = l => (l ? `roll ${l.roll}: ${Object.values(l.config).join(' ')}` : 'none yet');
/** the look act's next look from the dwarf's stored one (pure). how: { reroll } | { pick: '<layer>=<option>' } | { back } -> { roll, config, act, what } */
export function nextLook(d, how = {}) {
  const ways = ['reroll', 'pick', 'back'].filter(k => how[k] !== undefined && how[k] !== null && how[k] !== false);
  if (ways.length !== 1) throw new CrewError('look takes one of --reroll | --pick <layer>=<option> | --back');
  const cur = d.look;
  if (!cur) throw new CrewError(`${d.name} has no look yet`);
  if (ways[0] === 'back') { if (!d.prev_look) throw new CrewError(`${d.name} has no look before this one`); return { ...d.prev_look, act: 'back', what: `${d.name}'s look back to ${lookWords(d.prev_look)}` }; }
  if (ways[0] === 'reroll') { const roll = cur.roll + 1; return { roll, config: rollLook(d.id, roll), act: 'reroll', what: `re-roll ${d.name}'s look (roll ${roll})` }; }
  const [layer, option] = String(how.pick).split('=');
  if (!LOOK_LAYERS[layer]) throw new CrewError(`--pick wants <layer>=<option>, a layer of ${Object.keys(LOOK_LAYERS).join(' | ')} (got ${JSON.stringify(how.pick)})`);
  if (!LOOK_LAYERS[layer].includes(option)) throw new CrewError(`${layer} has ${LOOK_LAYERS[layer].join(' | ')} (got ${JSON.stringify(option ?? '')})`);
  return { roll: cur.roll, config: { ...cur.config, [layer]: option }, act: 'pick', what: `${d.name}'s ${layer}: ${option}` };
}
/**
 * The events of one act on dwarf `id` (pure): { id, evs: [[ev, data, id?]], what, name, fork?, question? } (an event's own id: a Fork's
 * apprentice). o: { lane (pin), why (retire), how (look: nextLook's), config (the whole new config's parts: configFrom) | restore (config),
 * cat (the model catalogue a config's model is checked in), fork: { id, name } (the apprentice's drawn name), lesson: { verb, n, why, doc }
 * (lessons.mjs lessonPlan) }. Retire drops the pins in the same act; an unpin names the lanes it drops, so its Undo can pin them
 * again. Fork (1.5) hires the apprentice with its own look, a copy of the config and of the memory, each lesson marked from this dwarf;
 * Reset / Restore and a lesson's ruling are lessons.mjs's plans.
 */
export function actPlan(st, id, act, o = {}) {
  if (!CREW_ACTS.includes(act)) throw new CrewError(`unknown crew act ${JSON.stringify(act)} (${CREW_ACTS.join(' | ')})`);
  const d = st.dwarves[id];
  if (!d) throw new CrewError(`no dwarf ${JSON.stringify(id)} in the crew (norn crew list)`);
  if (act === 'retire' && !String(o.why ?? '').trim()) throw new CrewError('retire needs --why');
  const evs = [], look = act === 'look' ? nextLook(d, o.how) : null;
  if (act === 'pin') evs.push(['pin', { lane: o.lane }]);
  if (act === 'unpin' || (act === 'retire' && d.pins.length)) evs.push(['unpin', { lanes: d.pins }]);
  if (act === 'retire') evs.push(['retire', { why: o.why }]);
  if (act === 'recall') evs.push(['recall', {}]);
  if (look) evs.push(['look', { roll: look.roll, config: look.config, prev: d.look, act: look.act }]);
  const cfg = act === 'config' ? nextConfig(d, o) : null;
  if (cfg) evs.push(['config', { ...cfg.config, prev: d.config }]);
  const mem = memoryAct(st, d, act, o);
  if (mem) return { id, name: d.name, ...mem };
  const what = look?.what ?? cfg?.what ?? { pin: `pin ${d.name} to ${o.lane}`, unpin: `unpin ${d.name} (${d.pins.join(', ') || 'no pins'})`,
    retire: `retire ${d.name}${d.pins.length ? ` and drop the pins ${d.pins.join(', ')}` : ''}`, recall: `recall ${d.name}` }[act];
  return { id, evs, what, name: d.name };
}
// the config act's next config: the given parts (the whole config), or --restore the one the newest config event replaced
function nextConfig(d, o) {
  if (o.restore) {
    if (!d.prev_config) throw new CrewError(`${d.name} has no config before this one`);
    return { config: d.prev_config, what: `restore ${d.name}'s config: ${configWords(d.prev_config)}` };
  }
  if (!o.config) throw new CrewError('config takes --roles, --model, --effort, --prompt or --restore');
  const config = configFrom(o.config, o.cat);
  return { config, what: `config ${d.name}: ${configWords(config)}` };
}
// Fork, Reset, Restore and a lesson ruling as a plan (lessons.mjs refusals said as a CrewError), else null
function memoryAct(st, d, act, o) {
  if (!['fork', 'reset', 'restore', 'lesson'].includes(act)) return null;
  try {
    if (act === 'reset') return resetPlan(d);
    if (act === 'restore') return restorePlan(d);
    if (act === 'lesson') return lessonPlan(d, o.lesson);
  } catch (e) { throw new CrewError(e.message); }
  const k = o.fork;
  if (!k?.id || !nameKey(k.name)) throw new CrewError("fork needs the apprentice's drawn name");
  const others = Object.values(st.dwarves).filter(x => x.state === 'active' && x.look).map(x => x.look.config), copies = forkCopies(d);
  // the config copied whole (the experiment's start: change the copy's effort and compare); prev null - the copy has nothing to restore
  const cfg = Object.keys(d.config).length ? [['config', { ...d.config, prev: null }, k.id]] : [];
  return { fork: k.id, evs: [['hire', { name: k.name, of: d.id }, k.id], ['look', { ...hireLook(k.id, others), prev: null, act: 'hire' }, k.id], ...cfg, ...copies.map(([ev, x]) => [ev, x, k.id])],
    what: `fork ${d.name}: hire ${k.name}, an apprentice of ${d.name} with ${copies.length} lesson${copies.length === 1 ? '' : 's'} copied${cfg.length ? ' and its config' : ''}` };
}
// the reverse of one act's event (Undo): a pin unpins its lane, an unpin pins the lanes it dropped, retire and recall swap, a look goes back
const REVERSE = { pin: x => [['unpin', { lane: x.lane }]], unpin: x => (x.lane ? [x.lane] : x.lanes || []).map(lane => ['pin', { lane }]),
  retire: () => [['recall', {}]], recall: (x, dec) => [['retire', { why: `undo of ${dec}` }]] };
/** the Undo of the act recorded as DEC `dec` (pure): its events, reversed and in reverse order -> actPlan's shape + undo: dec */
export function undoPlan(st, events, dec) {
  const mine = events.filter(e => e.data?.dec === dec);
  if (!mine.length) throw new CrewError(`${dec} is no crew act: nothing to undo`, 1);
  const hire = mine.find(e => e.ev === 'hire');   // a Fork: its undo retires the apprentice (its look and copies stay with it)
  if (hire) return { id: hire.id, evs: [['retire', { why: `undo of ${dec}` }]], what: `undo ${dec} (retire) for ${st.dwarves[hire.id].name}`, name: st.dwarves[hire.id].name, undo: dec };
  const id = mine[0].id, d = st.dwarves[id], evs = [];
  for (const e of [...mine].reverse()) {
    if (e.ev === 'lesson' || e.ev.startsWith('memory-')) { evs.push(...memoryReverse(e)); continue; }
    if (e.ev === 'config') { evs.push(['config', { ...(e.data.prev ?? {}), prev: d.config }]); continue; }
    if (e.ev !== 'look') { evs.push(...REVERSE[e.ev](e.data, dec)); continue; }
    if (!e.data.prev) throw new CrewError(`${dec} gave ${d.name} a first look: there is none before it`, 1);
    evs.push(['look', { roll: e.data.prev.roll, config: e.data.prev.config, prev: d.look, act: 'back' }]);
  }
  return { id, evs, what: `undo ${dec} (${evs.map(([ev, x]) => (x.lane ? `${ev} ${x.lane}` : x.act ? `${x.act} ${lessonRef(id, x.n)}` : ev)).join(', ')}) for ${d.name}`, name: d.name, undo: dec };
}
/** each event of a plan checked on the state the ones before it leave (an undo's recall comes before its pins); the envelopes, not written */
export function stagePlan(events, plan, by, now = new Date()) {
  const es = [...events], out = [];
  let st = crewState(es), seq = es.reduce((m, e) => Math.max(m, e.seq), 0);
  for (const [ev, data, eid = plan.id] of plan.evs) {
    checkEvent(st, { ev, id: eid, data });
    const env = { v: 1, seq: ++seq, at: isoSec(now), id: eid, kind: 'dwarf', ev, by, data };
    es.push(env); out.push(env); st = crewState(es);
  }
  return out;
}
/** the DEC of a plan (the decision kind's create data): the dwarf (and a Fork's apprentice) in its links, an undo citing its act */
export const planDecision = (plan, act, why) => ({ lane: 'crew', question: `crew: ${plan.undo ? 'undo' : act} ${plan.name}?`, choice: plan.what,
  why: why || (plan.undo ? `undo of ${plan.undo}` : `crew ${act}`), links: [`dwarf:${plan.id}`, ...(plan.fork ? [`dwarf:${plan.fork}`] : []), ...(plan.undo ? [`dec:${plan.undo}`] : [])] });
/**
 * One act (or the Undo of DEC req.undo) on fs.promises, for the dashboard: under the crew lock (the launch's own, withCrew's), the plan is
 * checked, rec(decision) writes the DEC (the caller's records writer), then the events land with its id. The store is read plainly under
 * the lock (the dashboard's state store may not have polled the last append yet) and marked written after (livestate wrote, as record()
 * does). -> { dec, what, id }. req: { act, id, by, lane, why, how, lesson, config, restore, undo } (a Fork draws its apprentice's name here)
 */
export async function crewActAsync(state, req, { rec, now = () => new Date() }) {
  const dir = crewDir(state), file = crewFile(state);
  await fs.promises.mkdir(dir, { recursive: true });
  return withLockAsync(path.join(dir, 'crew.lock'), async () => {
    const raw = await fs.promises.readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
    const events = parseEvents(file, raw), st = crewState(events);
    const fork = req.act === 'fork' && !req.undo ? { fork: freshName(state, events, st, seenNames(state)) } : {};
    const cat = req.act === 'config' && !req.undo ? { cat: await loadCatalogueA(path.dirname(crewDir(state))) } : {};   // the live model list beside the crew dir
    const plan = req.undo ? undoPlan(st, events, req.undo) : actPlan(st, req.id, req.act, { ...req, ...fork, ...cat });
    const envs = stagePlan(events, plan, req.by, now());   // refused before anything is written
    const dec = await rec({ kind: 'decision', ev: 'create', by: req.by, data: planDecision(plan, req.act, req.why) });
    try { await fs.promises.appendFile(file, envs.map(e => JSON.stringify({ ...e, data: { ...e.data, dec: dec.id } }) + '\n').join('')); } finally { wrote(file); }
    return { dec: dec.id, what: plan.what, id: plan.id };
  });
}

/** the dwarf of run `run` on this state dir: { id, lane } (a lane's worker run took one), else a CrewError in words */
export function runDwarf(state, run) {
  const r = run ? loadState(state).items[run] : null;
  if (!r || r.kind !== 'run') throw new CrewError(run ? `no run ${run} in ${String(state).replace(/\\/g, '/')}` : 'a lesson is proposed by a supervised run: META_RUN_ID is not set');
  if (!r.data?.dwarf) throw new CrewError(`${run} has no dwarf: only a lane's worker run proposes a lesson`);
  return { id: r.data.dwarf, lane: r.data.lane ?? null };
}
/**
 * A worker's lesson about its own work (1.4 Writing): stored pending on its run's dwarf, read by no run until a review accepts it.
 * scope: lane | project | any (on the run's project and lane). -> { ref, id, name, n, where }. `norn dwarf lesson` and the MCP tool.
 */
export function proposeLesson(state, { run, text, scope, by = 'worker' }) {
  if (!WHERE_SCOPES.includes(scope)) throw new CrewError(`--where wants ${WHERE_SCOPES.join(' | ')} (got ${JSON.stringify(scope ?? '')})`);
  const { id, lane } = runDwarf(state, run);
  return withCrew(state, c => {
    const d = c.state.dwarves[id];
    if (!d) throw new CrewError(`no dwarf ${id} in the crew (norn crew list)`, 1);
    const [ev, data] = lessonAdd(d, { text, where: whereOf(scope, projectOf(state), lane), from: run });
    c.act(ev, id, by, data);
    return { ref: lessonRef(id, data.n), id, name: d.name, n: data.n, where: data.where };
  });
}

/** the pins of one project: { lane: { id, name } } (the queue rows of a pinned lane say who takes them); an unreadable store = none */
export function lanePins(state) {
  try { return pinsOf(crewState(readCrew(state)), state); } catch { return {}; }
}
/** lanePins on fs.promises (the dash server's request paths never block the event loop on a read) */
export async function lanePinsAsync(state) {
  try { return pinsOf(crewState(await readEventsAsync(crewFile(state))), state); } catch { return {}; }
}
function pinsOf(st, state) {
  const out = {}, pre = projectOf(state) + '/';
  for (const d of Object.values(st.dwarves)) if (d.state === 'active') for (const l of d.pins) if (l.startsWith(pre)) out[l.slice(pre.length)] = { id: d.id, name: d.name };
  return out;
}
