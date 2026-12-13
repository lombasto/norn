// pictures-view S5 (RM-b-112): every prompt that writes to the owner names the one way to show a picture - its absolute path in the text -
// and no second way (no markdown image); the two tool arguments that carry such a text say it too.
// reads: engine/prompts/CHAT.md, engine/prompts/CHECKIN.md, engine/prompts/CONTROLLER.md, engine/prompts/RECORDS.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../engine/lib/mcp.mjs';

const PROMPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'prompts');

test('S5 (i) the four prompts each name the absolute path in one line about pictures, none a markdown image; body and reply say it', () => {
  for (const f of ['CHAT.md', 'CHECKIN.md', 'CONTROLLER.md', 'RECORDS.md']) {
    const t = fs.readFileSync(path.join(PROMPTS, f), 'utf8');
    assert.equal(t.split('\n').filter(l => l.includes('absolute path') && /picture/i.test(l)).length, 1, f); assert.ok(!t.includes('!['), `${f}: no markdown image`);
  }
  const arg = (tool, k) => TOOLS.find(x => x.name === tool).schema.properties[k].description;
  assert.match(arg('norn_question_add', 'body'), /absolute path/); assert.match(arg('norn_decision_add', 'reply'), /absolute path/);
});
