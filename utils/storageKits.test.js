const assert = require('node:assert/strict');
const test = require('node:test');
const { parseStorageKits } = require('./storageKits.js');

test('parses multiple named kits and their coordinates', () => {
  const kits = parseStorageKits({
    Starter: [{ x: 1, y: 2, z: 3 }],
    PvP: [
      { x: 4, y: 5, z: 6 },
      { x: 7, y: 8, z: 9 },
    ],
  });

  assert.deepEqual(kits, [
    { name: 'Starter', coordinates: [{ x: 1, y: 2, z: 3 }] },
    {
      name: 'PvP',
      coordinates: [
        { x: 4, y: 5, z: 6 },
        { x: 7, y: 8, z: 9 },
      ],
    },
  ]);
});

test('rejects empty kits and invalid coordinates', () => {
  assert.throws(() => parseStorageKits({ Starter: [] }), /at least one coordinate/);
  assert.throws(() => parseStorageKits({ Starter: [{ x: 1, y: 2 }] }), /invalid coordinate/);
});
