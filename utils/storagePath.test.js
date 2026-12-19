const assert = require('node:assert/strict');
const test = require('node:test');
const isWithinWalkRange = require('./storagePath.js');

test('allows pathfinding to storage up to 255 blocks away', () => {
  assert.equal(isWithinWalkRange({ x: 0, y: 0, z: 0 }, { x: 255, y: 0, z: 0 }), true);
  assert.equal(isWithinWalkRange({ x: 0, y: 0, z: 0 }, { x: 256, y: 0, z: 0 }), false);
  assert.equal(isWithinWalkRange({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), true);
});
