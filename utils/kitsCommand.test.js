const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const kitsCommand = require('../modules/kits.js');
const { readStorageKits } = require('./storageKits.js');

test('privately messages the available kits to the requester', () => {
  const messages = [];
  const bot = {
    config: { prefix: '!' },
    chat: (message) => messages.push(message),
  };

  kitsCommand().execute(bot, 'Player');

  const expectedKits = readStorageKits(path.resolve(__dirname, '../data/storage.json'))
    .map((kit) => kit.name)
    .join(', ');
  assert.deepEqual(messages, [`/msg Player Kits: ${expectedKits}. Request one with !kit <name>.`]);
});
