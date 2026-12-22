const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');
const { GoalNear } = require('mineflayer-pathfinder').goals;
const path = require('path');
const { readStorageKits } = require('../utils/storageKits.js');

const TPA_TIMEOUT_MS = 30_000;

/**
 * @param {mineflayer.Bot} bot
 */
module.exports = function (bot) {
  let SHOP_CLOSED = false;

  return {
    name: 'kit',
    busy: true,
    cooldown: 20,
    /**
     * @param {mineflayer.Bot} bot
     * @param {string} sender
     * @param {string[]} args
     */
    async execute(bot, sender, args) {
      if (SHOP_CLOSED) {
        bot.chat('The shop is currently closed. Please try again later.');
        return;
      }

      const storagePath = path.resolve(__dirname, '../data/storage.json');
      let kits;
      try {
        kits = readStorageKits(storagePath);
      } catch (err) {
        console.error('Unable to read kits from storage.json:', err);
        bot.chat(`/msg ${sender} I could not load the kit list. Please contact a manager.`);
        return;
      }

      const kitName = args.join(' ').trim();
      const selectedKit = kitName
        ? kits.find((kit) => kit.name.toLowerCase() === kitName.toLowerCase())
        : kits.length === 1
          ? kits[0]
          : null;

      if (!selectedKit) {
        const prefix = bot.config.prefix || '$';
        bot.chat(
          `/msg ${sender} ${kitName ? `Unknown kit "${kitName}". ` : ''}Use ${prefix}kits to view options and ${prefix}kit <name> to request one.`,
        );
        return;
      }

      bot.config.is_busy = true;
      let waitingForTpa = false;

      const randomIndex = Math.floor(Math.random() * selectedKit.coordinates.length);
      const randomChest = selectedKit.coordinates[randomIndex];
      const chestPos = new Vec3(randomChest.x, randomChest.y, randomChest.z);

      const openChest = async () => {
        await bot.pathfinder.goto(new GoalNear(chestPos.x, chestPos.y, chestPos.z, 1));

        const chestBlock = bot.blockAt(chestPos);
        if (!chestBlock) {
          throw new Error(`Chest not found at ${chestPos}`);
        }

        return bot.openContainer(chestBlock);
      };

      try {
        const chest = await openChest();
        let shulkerType;

        try {
          // Matches shulker_box and every coloured variant
          const shulker = chest.containerItems().find((item) => item.name.endsWith('shulker_box'));

          if (!shulker) {
            console.error('No more shulkers found in storage.');
            bot.chat('I am out of stock please wait for a refill.');
            SHOP_CLOSED = true;
            console.log('\x1b[38;5;208mThe shop has been closed.\x1b[0m');
            return;
          }

          shulkerType = shulker.type;
          await chest.withdraw(shulkerType, null, 1);
        } finally {
          chest.close();
        }

        let timeout;

        // Removes the timer and listeners so nothing fires later
        const cleanup = () => {
          clearTimeout(timeout);
          bot.removeListener('forcedMove', onTeleport);
          bot.removeListener('death', onDeath);
          bot.removeListener('end', cleanup);
        };

        const onTeleport = () => {
          clearTimeout(timeout); // accepted in time
          bot.chat('/kill');
        };

        const onDeath = () => {
          cleanup();
          bot.config.is_busy = false;
        };

        const onTimeout = async () => {
          cleanup();
          bot.chat('/tpacancel'); // change if your server uses a different command
          bot.chat(`/msg ${sender} You didn't accept my request in time!`);

          // Put the shulker back so the next player doesn't get an extra one
          try {
            const returnChest = await openChest();
            try {
              await returnChest.deposit(shulkerType, null, 1);
            } finally {
              returnChest.close();
            }
          } catch (err) {
            console.error(`Could not return the shulker to ${chestPos}:`, err);
          } finally {
            bot.config.is_busy = false;
          }
        };

        bot.once('forcedMove', onTeleport);
        bot.once('death', onDeath);
        bot.once('end', cleanup);

        bot.chat(`/tpa ${sender}`);
        timeout = setTimeout(onTimeout, TPA_TIMEOUT_MS);
        waitingForTpa = true;
      } catch (err) {
        console.error(`Error reaching or interacting with chest at ${chestPos}:`, err);
        bot.chat('I could not reach or access the storage area. Please try again later.');
      } finally {
        if (!waitingForTpa) {
          bot.config.is_busy = false;
        }
      }
    },
  };
};
