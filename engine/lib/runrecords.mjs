// Run log reads and race-aware writes shared by the launcher, lost sweep, relaunch and stop.
import { record, readEvents, fold, recordsFile, RecordError } from './records.mjs';

export const runsOf = state => Object.values(fold(readEvents(recordsFile(state, 'run'))).items);
// a state race (RecordError code 2: the run moved on meanwhile) is the sweep's / fill's to skip; a log that does not read or a busy
// lock (code 1) throws - skipping it would leave the run to be handled again on the next pass
export const raced = e => e instanceof RecordError && e.code === 2;
export const tryRecord = (state, ev) => { try { record(state, ev); return true; } catch (e) { if (!raced(e)) throw e; return false; } };
export const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
