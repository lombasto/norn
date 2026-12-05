import test from 'node:test';
import { PARTS } from '../lib/loader.mjs';
test('uses the loader', () => { if (!PARTS) throw new Error('no parts'); });
