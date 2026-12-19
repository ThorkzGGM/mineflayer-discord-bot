const assert = require('node:assert/strict');
const test = require('node:test');
const attachAutoWake = require('./autoWake.js');

function createBot({ busy = false, guarding = false, moving = false } = {}) {
  const controls = [];
  return {
    config: { is_busy: busy, guarding },
    pathfinder: { isMoving: () => moving },
    setControlState: (control, value) => controls.push([control, value]),
    controls,
  };
}

test('briefly jumps while idle and stops when cleared', async () => {
  const bot = createBot();
  const clearAutoWake = attachAutoWake(bot, { intervalMs: 10, jumpDurationMs: 100 });

  await new Promise((resolve) => setTimeout(resolve, 30));
  clearAutoWake();

  assert.deepEqual(bot.controls, [
    ['jump', true],
    ['jump', false],
  ]);
});

test('stops a jump pulse immediately when disconnected', async () => {
  const bot = createBot();
  const clearAutoWake = attachAutoWake(bot, { intervalMs: 10, jumpDurationMs: 100 });

  await new Promise((resolve) => setTimeout(resolve, 30));
  clearAutoWake();

  assert.deepEqual(bot.controls, [
    ['jump', true],
    ['jump', false],
  ]);
});

test('does not jump while busy, guarding, or pathfinding', async () => {
  for (const bot of [
    createBot({ busy: true }),
    createBot({ guarding: true }),
    createBot({ moving: true }),
  ]) {
    const clearAutoWake = attachAutoWake(bot, { intervalMs: 10, jumpDurationMs: 100 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    clearAutoWake();
    assert.deepEqual(bot.controls, []);
  }
});
