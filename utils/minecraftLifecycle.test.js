const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const createMinecraftLifecycle = require('./minecraftLifecycle.js');

function createConnectionHarness() {
  const bots = [];
  const lifecycle = createMinecraftLifecycle({
    connect: () => {
      const bot = new EventEmitter();
      bot.quitCalls = [];
      bot.quit = (reason) => {
        bot.quitCalls.push(reason);
        bot.emit('end', reason);
      };
      bots.push(bot);
      return bot;
    },
    reconnectDelay: () => 10,
  });
  return { bots, lifecycle };
}

test('disabling quits the current bot and prevents automatic reconnect', async () => {
  const { bots, lifecycle } = createConnectionHarness();
  lifecycle.start();
  lifecycle.setEnabled(false);

  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(lifecycle.isEnabled(), false);
  assert.equal(lifecycle.getBot(), null);
  assert.equal(bots.length, 1);
  assert.deepEqual(bots[0].quitCalls, ['Kitbot disabled from dashboard']);
});

test('re-enabling creates a new connection and ignores stale end events', async () => {
  const { bots, lifecycle } = createConnectionHarness();
  const firstBot = lifecycle.start();
  lifecycle.setEnabled(false);
  lifecycle.setEnabled(true);

  assert.equal(bots.length, 2);
  assert.equal(lifecycle.getBot(), bots[1]);

  firstBot.emit('end', 'late end');
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(bots.length, 2);
  assert.equal(lifecycle.getBot(), bots[1]);
});

test('reconnects after unexpected disconnect only while enabled', async () => {
  const { bots, lifecycle } = createConnectionHarness();
  const firstBot = lifecycle.start();

  firstBot.emit('end', 'unexpected');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(bots.length, 2);

  bots[1].emit('end', 'unexpected');
  lifecycle.setEnabled(false);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(bots.length, 2);
});

test('disabling during a pending reconnect cancels the timer', async () => {
  const { bots, lifecycle } = createConnectionHarness();
  const firstBot = lifecycle.start();

  firstBot.emit('end', 'unexpected');
  lifecycle.setEnabled(false);
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(bots.length, 1);
  assert.equal(lifecycle.isEnabled(), false);
});
