// pictures-view S5 (RM-b-112): `norn rec add question` and `norn rec reply` write as before (stdout: the id, exit 0), then say on stderr
// each picture their text names that the dashboard will not draw, by file name and why - scripts read the id from stdout unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

test('S5 (e) rec add question --body and rec reply --text naming an outside png: stdout as before, the line on stderr, exit 0', () => {
  const st = mkTmp('s5e-'), far = path.join(mkTmp('s5e-out-'), 'far.png'); fs.writeFileSync(far, Buffer.from('89504e47', 'hex'));
  const cli = (...a) => { const out = [], err = []; const c = main(['rec', ...a, '--state', st, '--as', 'controller'], {}, x => out.push(x), x => err.push(x)); return { c, out: out.join('\n'), err: err.join('\n') }; };
  const q = cli('add', 'question', '--lane', 'gen', '--title', 'Which?', '--body', `see ${far}`, '--option', 'a|carve|', '--option', 'b|fill|', '--recommend', 'a|w');
  assert.deepEqual([q.c, q.out], [0, 'Q-1']); assert.match(q.err, /^far\.png will not be drawn: outside .*\nPut the picture under the project root/m); assert.ok(!q.err.includes(path.dirname(far)));
  const r = cli('reply', 'Q-1', '--text', `now ${far}`);
  assert.deepEqual([r.c, r.out], [0, 'Q-1 open']); assert.match(r.err, /^far\.png will not be drawn: outside /m);
  assert.equal(cli('reply', 'Q-1', '--text', 'no picture').err, '', 'a text with no picture: nothing on stderr');
});
