// Run step I/O for queue, stop and re-queue. The launcher shares the atomic file writer and collide hold updates.
import fs from 'node:fs';
import path from 'node:path';
import { record, recordAsync } from './records.mjs';
import { killTree, killTreeAsync } from './killtree.mjs';
import { releaseLock, releaseLockAsync } from './wtlock.mjs';
import { renameRetry, renameRetryAsync } from './policy.mjs';
import { readJson } from './runfacts.mjs';

export const writeAtomic = (f, obj) => { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(obj)); renameRetry(t, f); };
// the dash server's writeAtomic (dash-speed S7): the same tmp + rename, its Windows rename retries on a timer
async function writeAtomicAsync(f, obj) { const t = `${f}.${process.pid}.tmp`; await fs.promises.writeFile(t, JSON.stringify(obj)); await renameRetryAsync(t, f); }

/** <state>/collide-holds.json: { RUN-n (the queued run held): { cols, holders: [lanes], since, why } } - mergeq.mjs's waiters, tick.mjs's P0 */
export const collideHoldsFile = state => path.join(state, 'collide-holds.json');
export const readCollideHolds = state => readJson(collideHoldsFile(state)) || {};
export const writeHolds = (state, fn) => writeAtomic(collideHoldsFile(state), fn(readCollideHolds(state)));
const writeHoldsAsync = (state, fn) => writeAtomicAsync(collideHoldsFile(state), fn(readCollideHolds(state)));

// write: a queue spec (its dir made); holds: collide-holds.json through fn (dash-speed S7: the re-queue's effects)
export const SYNC_IO = { record: (s, ev, o) => record(s, ev, o), kill: killTree, unlink: f => { try { fs.unlinkSync(f); } catch { /* already gone: the stop goes on to the lock */ } }, release: releaseLock,
  write: (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }, holds: writeHolds };
export const ASYNC_IO = { record: (s, ev, o) => recordAsync(s, ev, o), kill: killTreeAsync, unlink: async f => { try { await fs.promises.unlink(f); } catch { /* already gone: the stop goes on to the lock */ } }, release: releaseLockAsync,
  write: async (f, text) => { await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(f, text); }, holds: writeHoldsAsync };
