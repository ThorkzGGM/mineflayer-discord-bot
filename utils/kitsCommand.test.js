const assert = require('node:assert/strict');
const test = require('node:test');
const kitsCommand = require('../modules/kits.js');

test('privately messages the available kits to the requester', () => {
  const messages = [];
  const bot = {
    config: { prefix: '!' },
    chat: (message) => messages.push(message),
  };

  kitsCommand().execute(bot, 'Player');

  assert.deepEqual(messages, ['/msg Player Kits: Default. Request one with !kit <name>.']);
});
