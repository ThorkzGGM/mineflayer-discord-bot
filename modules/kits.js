const path = require('node:path');
const { readStorageKits } = require('../utils/storageKits.js');

module.exports = function () {
  return {
    name: 'kits',
    busy: false,
    cooldown: 5,
    /**
     * @param {import('mineflayer').Bot} bot
     * @param {string} sender
     */
    execute(bot, sender) {
      const storagePath = path.resolve(__dirname, '../data/storage.json');
      let kits;

      try {
        kits = readStorageKits(storagePath);
      } catch (error) {
        console.error('Unable to read kits from storage.json:', error);
        bot.chat(`/msg ${sender} I could not load the kit list. Please contact a manager.`);
        return;
      }

      const prefix = bot.config.prefix || '$';
      const kitNames = kits.map((kit) => kit.name);
      const suffix = `. Request one with ${prefix}kit <name>.`;
      const maxNamesLength = 256 - `/msg ${sender} `.length - 'Kits: '.length - suffix.length;
      let names = [];
      for (const kitName of kitNames) {
        const nextNames = [...names, kitName];
        if (names.length && nextNames.join(', ').length > maxNamesLength) {
          bot.chat(`/msg ${sender} Kits: ${names.join(', ')}${suffix}`);
          names = [kitName];
        } else {
          names = nextNames;
        }
      }

      bot.chat(`/msg ${sender} Kits: ${names.join(', ')}${suffix}`);
    },
  };
};
