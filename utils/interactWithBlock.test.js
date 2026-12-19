const assert = require('node:assert/strict');
const test = require('node:test');
const interactWithBlock = require('./interactWithBlock.js');

test('activates the visible block within four blocks', async () => {
  const block = { name: 'chest' };
  const distances = [];
  const activated = [];
  const bot = {
    entity: {},
    config: { is_busy: false, guarding: false },
    pathfinder: { isMoving: () => false },
    blockAtCursor: (distance) => {
      distances.push(distance);
      return block;
    },
    activateBlock: async (target) => activated.push(target),
  };

  await interactWithBlock(bot);
  assert.deepEqual(distances, [4]);
  assert.deepEqual(activated, [block]);
});

test('rejects interaction when no visible block is nearby', async () => {
  const bot = {
    entity: {},
    config: { is_busy: false, guarding: false },
    pathfinder: { isMoving: () => false },
    blockAtCursor: () => null,
  };

  await assert.rejects(interactWithBlock(bot), { statusCode: 404 });
});
