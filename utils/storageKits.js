const fs = require('node:fs');

function parseStorageKits(storageData) {
  if (!storageData || typeof storageData !== 'object' || Array.isArray(storageData)) {
    throw new Error('storage.json must contain an object of kit names and coordinate arrays.');
  }

  const kits = Object.entries(storageData);
  if (kits.length === 0) {
    throw new Error('storage.json does not contain any kits.');
  }

  return kits.map(([name, coordinates]) => {
    if (!name.trim() || !Array.isArray(coordinates) || coordinates.length === 0) {
      throw new Error(`Kit "${name}" must contain at least one coordinate.`);
    }

    for (const coordinate of coordinates) {
      if (
        !coordinate ||
        !Number.isFinite(coordinate.x) ||
        !Number.isFinite(coordinate.y) ||
        !Number.isFinite(coordinate.z)
      ) {
        throw new Error(`Kit "${name}" contains an invalid coordinate.`);
      }
    }

    return { name, coordinates };
  });
}

function readStorageKits(storagePath) {
  const storageData = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
  return parseStorageKits(storageData);
}

module.exports = { parseStorageKits, readStorageKits };
