const assert = require('node:assert/strict');
const test = require('node:test');
const createDashboardMovement = require('./dashboardMovement.js');

function createBot(overrides = {}) {
  const controls = [];
  return {
    config: { is_busy: false, guarding: false },
    entity: {},
    pathfinder: { isMoving: () => false },
    setControlState: (control, value) => controls.push([control, value]),
    controls,
    ...overrides,
  };
}

test('pulses a valid direction and resets it after one second', async () => {
  const bot = createBot();
  const movement = createDashboardMovement(() => bot, { pulseMs: 10 });

  movement.move('forward');
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.deepEqual(bot.controls, [
    ['forward', true],
    ['forward', false],
  ]);
});

test('stop cancels the active pulse and busy states reject movement', () => {
  const bot = createBot();
  const movement = createDashboardMovement(() => bot, { pulseMs: 1000 });

  movement.move('left');
  movement.stop();
  assert.deepEqual(bot.controls, [
    ['left', true],
    ['left', false],
  ]);

  bot.config.is_busy = true;
  assert.throws(() => movement.move('right'), { statusCode: 409 });
});
