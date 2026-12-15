// State stream greeting, including the byte boundary between catch-up and reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { createStreams } from '../engine/dash/stream.mjs';
import { decodeCursor } from '../engine/dash/feed.mjs';

test('initial, replay, exact limit and reset each greet once; the greeting resumes at the next record', async () => {
  const dir = mkTmp('dash-greet-'), file = path.join(dir, 'records.jsonl'), key = 'p/records', limit = 1 << 20;
  const src = [{ project: 'p', files: { records: file }, flags: () => ({}), hbDir: dir }];
  const join = async cursor => {
    const stream = createStreams({ boot: 'boot' }), events = [];
    const res = { writeHead() {}, on() {}, end() {}, write(t) {
      const event = /event: (\w+)/.exec(t)?.[1];
      if (event) events.push({ event, data: JSON.parse(/data: (.*)/.exec(t)[1]), id: /id: (.*)/.exec(t)?.[1] });
    } };
    try { await stream.join('p', src, res, cursor); } finally { await stream.close(); }
    return events;
  };
  const line = '{"n":1}\n';
  for (const bytes of [null, line.length, limit, limit + 1]) {
    const n = bytes ?? line.length;
    fs.writeFileSync(file, line.padStart(n));
    const events = await join(bytes === null ? null : { [key]: 0 });
    assert.deepEqual(events.map(x => x.event), ['state', ...(bytes === null ? [] : [n > limit ? 'reset' : 'rec']), 'hello'], `behind: ${bytes}`);
    if (bytes !== null && n <= limit) assert.deepEqual(events[1].data.records, [{ n: 1 }]);
    const hello = events.at(-1), cursor = decodeCursor(hello.id);
    assert.equal(hello.data.boot, 'boot'); assert.deepEqual(cursor, { [key]: n });
    fs.appendFileSync(file, '{"n":2}\n');
    const next = await join(cursor);
    assert.deepEqual(next.map(x => x.event), ['state', 'rec', 'hello']);
    assert.deepEqual(next[1].data.records, [{ n: 2 }]);
  }
});
