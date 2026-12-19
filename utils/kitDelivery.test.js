const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const attachKitDelivery = require('./kitDelivery.js');

function createBot() {
  const bot = new EventEmitter();
  bot.config = { is_busy: true };
  bot.chatMessages = [];
  bot.chat = (message) => bot.chatMessages.push(message);
  bot.entity = {
    position: {
      distanceTo: (position) => Math.hypot(position.x, position.y, position.z),
    },
  };
  bot.entities = {};
  return bot;
}

test('cancels the delivery and kills the bot when teleport request expires', async () => {
  const bot = createBot();
  attachKitDelivery(bot, 'Player', { requestTimeoutMs: 10 });

  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(bot.config.is_busy, false);
  assert.deepEqual(bot.chatMessages, [
    '/msg Player Your teleport request was not accepted within 40 seconds. Kit delivery cancelled.',
    '/kill',
  ]);
});

test('kills the bot after teleport when a nearby player is detected', async () => {
  const bot = createBot();
  attachKitDelivery(bot, 'Player', {
    requestTimeoutMs: 1_000,
    playerDetectionIntervalMs: 5,
    playerDetectionTimeoutMs: 100,
  });

  bot.emit('forcedMove');
  bot.entities.player = {
    type: 'player',
    position: { x: 2, y: 0, z: 0 },
  };

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(bot.chatMessages, ['/kill']);
  bot.emit('death');
  assert.equal(bot.config.is_busy, false);
});
