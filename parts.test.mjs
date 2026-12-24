// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupParts } from './parts.js';

test('everything fits in one file', () => assert.deepEqual(groupParts([5, 5, 10], 20), [[0, 1, 2]]));
test('splits in order when over the limit', () => assert.deepEqual(groupParts([12, 9, 9, 5], 20), [[0], [1, 2], [3]]));
test('a chunk that is too big still gets its own file', () => assert.deepEqual(groupParts([5, 30, 5], 20), [[0], [1], [2]]));
