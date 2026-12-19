const assert = require('node:assert/strict');
const test = require('node:test');
const createChatHistory = require('./chatHistory.js');

test('keeps only the latest 200 chat entries in order', () => {
  const history = createChatHistory();
  for (let index = 0; index < 205; index += 1) {
    history.add('Player', `message ${index}`, 'incoming');
  }

  const entries = history.getAll();
  assert.equal(entries.length, 200);
  assert.equal(entries[0].message, 'message 5');
  assert.equal(entries.at(-1).message, 'message 204');
});
