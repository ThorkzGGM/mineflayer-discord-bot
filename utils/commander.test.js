const assert = require('node:assert/strict');
const test = require('node:test');
const commander = require('../commander.js');

test('removes say, guard, and silent from chat while retaining dashboard guard control', () => {
  const messages = [];
  const bot = {
    registry: require('minecraft-data')('1.20.4'),
    config: { prefix: '!', managers: [], is_busy: false },
    pathfinder: { setMovements() {}, isMoving: () => false, stop() {} },
    swordpvp: { stop() {} },
    chat: (message) => messages.push(message),
  };
  const commands = commander(bot);
  const dashboardCommands = commands.set();

  commands.run('Player', '!say hidden');
  commands.run('Player', '!silent true');
  commands.run('Player', '!guard on');

  assert.deepEqual(Object.keys(dashboardCommands), ['guard']);
  assert.deepEqual(messages, []);
});
