// inbox-hang S2: worker-held.test.mjs's Worker. It says it is reading, then blocks in a sync read of the process's stdin (the runner's
// pipe, never written or closed): a native call the exit's terminate cannot interrupt, so node's exit waits on it to join this thread.
import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';

parentPort.postMessage('reading');
fs.readSync(0, Buffer.alloc(1));
