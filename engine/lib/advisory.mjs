// META-TEND P1: the ONE advisory record - every finding of every TEND phase (instruction files, memory, usage, tests, rules) has this
// shape, and every fix is an approval card (REPORT s.3.7, s.5.0-5.1): nothing edits a steering file, memory, test or hook by itself.
//
// { id 'A-<sha10>' (stable: the same finding keeps its id), phase, check (the REPORT 3.2 number, or a phase's own key), key (a short
//   machine name), severity high | medium | low | count, surface (what it is about: "memory index", "CLAUDE.local.md", ...),
//   places [{ file (absolute, forward slashes), line (first line, null = the whole file), end?, note? } | { record: 'DIR-43', note? }]
//   (every place the finding is about, the one the fix goes to first; [] = about no file), why (ONE plain-English line), source (where
//   the rule comes from), items? [{ text }] (quoted texts only: the corrections of a repeat card), fix { tier, action, patch? }, row? (the
//   id of the row it sits on in its tab) }. The id hashes phase, key, the first place (its file, or records:<id>) and
//   subject - or the first place's line when there is no subject (a finding with a subject keeps its id when lines move above it).
// fix.tier: tap = an exact mechanical patch (one tap applies it); card = a hunk to read (judgment); flag = flag only (risky: a
// prohibition, a user-level file, anything outside the project). first_seen / new: crossings() - only a NEW crossing warns.
// Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWrite } from './atomic.mjs';

export const SEVERITIES = ['high', 'medium', 'low', 'count'];
export const TIERS = ['tap', 'card', 'flag'];
const NEW_MS = 24 * 3600000;

const MIGRATE = 'norn migrate --places';
const isLine = n => Number.isInteger(n) && n > 0;
/** a place from a path the producers carry (a ledger home "records:DIR-43" is a record place) and its lines; end = the last line */
export function placeOf(file, line = null, end = null, note) {
  const n = note ? { note } : {};
  if (String(file).startsWith('records:')) return { record: String(file).slice(8), ...n };
  return { file: String(file), line: isLine(line) ? line : null, ...(isLine(line) && isLine(end) && end > line ? { end } : {}), ...n };
}
/** throws unless every place is { file, line|null, end? } or { record } - a check bug, or a stored finding of the old form */
export function checkPlaces(places, where) {
  if (!Array.isArray(places)) throw new Error(`${where}: no places (a stored finding of the old form: run ${MIGRATE})`);
  for (const p of places) {
    if (p?.record) continue;
    if (!p?.file || typeof p.file !== 'string' || !(p.line === null || isLine(p.line)) || (p.end != null && !(isLine(p.end) && p.end >= p.line))) throw new Error(`${where}: bad place ${JSON.stringify(p)}`);
  }
}
/** a stored list of findings -> the list; throws, naming the migration, on a finding of the old form (path / line / other, no places) */
export function storedFindings(list, where) { for (const a of list || []) checkPlaces(a?.places, `${where} ${a?.id ?? ''}`.trim()); return list || []; }
/** the files a finding has a place in, lower-cased (the readers' "is it about this file") */
export const placeFiles = a => [...new Set((a.places || []).filter(p => p.file).map(p => p.file.toLowerCase()))];
/** one place as text: path:line or path:line-end, a record by its id */
export const placeText = p => (p.record ? p.record : `${p.file}${p.line ? `:${p.line}${p.end ? `-${p.end}` : ''}` : ''}`);

/** one advisory record (validated; throws on a bad shape - a check bug, never data) */
export function advisory({ phase = 'P1', check, key, severity, surface, places = [], why, source, items, fix, subject = '', row }) {
  if (!key || !/^[a-z][a-z0-9-]*$/.test(key)) throw new Error(`advisory: key ${JSON.stringify(key)} is not a short machine name`);
  if (!SEVERITIES.includes(severity)) throw new Error(`advisory ${key}: severity ${JSON.stringify(severity)} (${SEVERITIES.join(' | ')})`);
  if (!why || /\n/.test(why) || why.length > 300) throw new Error(`advisory ${key}: why must be one line of at most 300 characters`);
  if (!source) throw new Error(`advisory ${key}: no source`);
  if (!fix || !TIERS.includes(fix.tier) || !fix.action) throw new Error(`advisory ${key}: fix needs a tier (${TIERS.join(' | ')}) and an action`);
  if (fix.tier === 'tap' && !fix.patch) throw new Error(`advisory ${key}: a one-tap fix carries its exact patch`);
  checkPlaces(places, `advisory ${key}`);
  if (items?.some(x => x.path || x.line)) throw new Error(`advisory ${key}: items carry quoted texts only; a file or line is a place`);
  // a correction a repeat card quotes is its evidence, not where its fix goes: the id hashes the first other place (none = no file)
  const p0 = places.find(p => p.note !== 'correction'), file = p0 ? (p0.record ? `records:${p0.record}` : p0.file) : '';
  const id = 'A-' + createHash('sha1').update([phase, key, file.toLowerCase(), subject ? '' : p0?.line ?? '', subject].join('|')).digest('hex').slice(0, 10);
  return { id, phase, check: check ?? null, key, severity, surface, places, why, source, ...(items?.length ? { items } : {}),
    fix: { tier: fix.tier, action: fix.action, ...(fix.patch ? { patch: fix.patch } : {}) }, ...(row ? { row } : {}) };
}

/**
 * first_seen per advisory id (<state>/advisory/seen.json) -> the list with first_seen and new (first seen in the last 24 h): only a
 * new crossing warns. Without a state nothing is stored and nothing is new.
 */
export function crossings(state, list, now = Date.now()) {
  if (!state) return list.map(a => ({ ...a, first_seen: null, new: false }));
  const f = path.join(state, 'advisory', 'seen.json'), iso = new Date(now).toISOString();
  // a missing store is empty; a corrupt one throws: read as {} it would make every finding new and be written over its history
  let t = '{}', dirty = false; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const seen = JSON.parse(t);
  const out = list.map(a => { if (!seen[a.id]) { seen[a.id] = iso; dirty = true; } return { ...a, first_seen: seen[a.id], new: now - Date.parse(seen[a.id]) < NEW_MS }; });
  if (dirty) atomicWrite(f, JSON.stringify(seen), { dir: true });
  return out;
}
