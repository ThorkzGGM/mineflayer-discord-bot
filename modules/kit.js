const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { GoalGetToBlock } = require('mineflayer-pathfinder').goals;
const path = require('path');
const { readStorageKits } = require('../utils/storageKits.js');

async function openChest(bot, pos) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
    await bot.waitForTicks(20);

    const block = bot.blockAt(pos);
    if (!block || !block.name.endsWith('chest')) {
      throw new Error(`Expected a chest, found ${block?.name}`);
    }
    await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true);

    const eyes = bot.entity.position.offset(0, 1.62, 0);
    console.log('Bot:', bot.entity.position, 'Distance:', eyes.distanceTo(pos.offset(0.5, 0.5, 0.5)));

    try {
      return await bot.openContainer(block);
    } catch (err) {
      console.warn(`Open attempt ${attempt} failed: ${err.message}`);
      if (attempt === 3) throw err;
    }
  }
}

/**
 * @param {mineflayer.Bot} bot
 */
module.exports = function (bot) {
  let shopClosed = false;

  return {
    name: 'kit',
    busy: true,
    cooldown: 20,
    async execute(bot, sender, args) {
      if (shopClosed) {
        bot.chat('The shop is currently closed. Please try again later.');
        return;
      }

      let kits;
      try {
        kits = readStorageKits(path.resolve(__dirname, '../data/storage.json'));
      } catch (err) {
        console.error('Unable to read kits from storage.json:', err);
        bot.chat(`/msg ${sender} I could not load the kit list. Please contact a manager.`);
        return;
      }

      const kitName = args.join(' ').trim();
      const selectedKit = kitName
        ? kits.find((kit) => kit.name.toLowerCase() === kitName.toLowerCase())
        : kits.length === 1 ? kits[0] : null;

      if (!selectedKit) {
        const prefix = bot.config.prefix || '$';
        bot.chat(
          `/msg ${sender} ${kitName ? `Unknown kit "${kitName}". ` : ''}Use ${prefix}kits to view options and ${prefix}kit <name> to request one.`,
        );
        return;
      }

      bot.config.is_busy = true;
      let waitingForDeath = false;

      const { coordinates } = selectedKit;
      const { x, y, z } = coordinates[Math.floor(Math.random() * coordinates.length)];
      const chestPos = new Vec3(x, y, z);

      try {
        await bot.pathfinder.goto(new GoalGetToBlock(x, y, z));
        const chest = await openChest(bot, chestPos);

        try {
          const shulker = chest.containerItems().find((item) => item.name.endsWith('shulker_box'));

          if (!shulker) {
            bot.chat('I am out of stock please wait for a refill.');
            shopClosed = true;
            console.log('The shop has been closed.');
            return;
          }

          await chest.withdraw(shulker.type, null, 1);
        } finally {
          chest.close();
        }

        const onMove = () => bot.chat('/kill');
        const onDeath = () => {
          clearTimeout(timeout);
          bot.removeListener('forcedMove', onMove);
          bot.config.is_busy = false;
        };
        const timeout = setTimeout(() => {
          bot.removeListener('death', onDeath);
          bot.removeListener('forcedMove', onMove);
          bot.config.is_busy = false;
        }, 60000);

        bot.once('forcedMove', onMove);
        bot.once('death', onDeath);
        waitingForDeath = true;
        bot.chat(`/tpa ${sender}`);
      } catch (err) {
        console.error(`Error reaching or interacting with chest at ${chestPos}:`, err);
        bot.chat('I could not reach or access the storage area. Please try again later.');
      } finally {
        if (!waitingForDeath) bot.config.is_busy = false;
      }
    },
  };
};
