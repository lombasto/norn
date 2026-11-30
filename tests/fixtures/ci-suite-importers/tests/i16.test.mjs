import test from 'node:test';
import { hub } from '../engine/lib/hub.mjs';
test('i16', () => { if (hub !== 1) throw new Error('hub'); });
