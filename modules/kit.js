const { Vec3 } = require('vec3');
const { goals, Movements } = require('mineflayer-pathfinder');
const { GoalNear } = goals;
const fs = require('fs');
const path = require('path');

let SHOP_CLOSED = false; // module scope so it persists

const NEAR_DISTANCE = 4;
const CONTAINER_NAMES = ['chest', 'trapped_chest', 'barrel'];
const BOX_TYPES = [
  'shulker_box', 'white_shulker_box', 'light_gray_shulker_box', 'gray_shulker_box',
  'black_shulker_box', 'brown_shulker_box', 'red_shulker_box', 'orange_shulker_box',
  'yellow_shulker_box', 'lime_shulker_box', 'green_shulker_box', 'cyan_shulker_box',
  'blue_shulker_box', 'purple_shulker_box', 'magenta_shulker_box', 'pink_shulker_box',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dist = (bot, pos) => bot.entity.position.distanceTo(pos.offset(0.5, 0.5, 0.5));
const isNear = (bot, pos) => dist(bot, pos) <= NEAR_DISTANCE;

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(`${label} timed out`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

async function walkTo(bot, pos, range = 2) {
  if (!bot.pathfinder.movements) bot.pathfinder.setMovements(new Movements(bot));
  try {
    await withTimeout(
      bot.pathfinder.goto(new GoalNear(pos.x, pos.y, pos.z, range)),
      20000,
      'Pathfinding'
    );
  } catch (err) {
    bot.pathfinder.stop();
    console.warn(`Pathfinding failed: ${err.message}`);
  }
}

async function respawnAtBed(bot) {
  console.log('Too far from storage, respawning at bed...');
  const spawned = withTimeout(new Promise((res) => bot.once('spawn', res)), 20000, 'Respawn');
  bot.chat('/kill');
  await spawned;
  await bot.waitForChunksToLoad();
  await sleep(1500);
}

async function ensureNearStorage(bot, pos) {
  if (isNear(bot, pos)) return;

  await walkTo(bot, pos);
  if (isNear(bot, pos)) return;

  await respawnAtBed(bot);
  if (isNear(bot, pos)) return;

  await walkTo(bot, pos);
  if (!isNear(bot, pos)) {
    throw new Error(`Still ${dist(bot, pos).toFixed(1)} blocks from storage after respawn`);
  }
}

async function openChest(bot, pos) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      // wait for chunk
      let block = null;
      for (let i = 0; i < 10 && !block; i++) {
        block = bot.blockAt(pos);
        if (!block) await sleep(500);
      }
      if (!block) throw new Error('Chunk not loaded at chest position');
      if (!CONTAINER_NAMES.includes(block.name)) {
        throw new Error(`Block at ${pos} is ${block.name}, not a chest (check storage.json coords)`);
      }

      if (dist(bot, pos) > 4) await walkTo(bot, pos, 2);

      await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true);
      return await withTimeout(bot.openContainer(block), 8000, 'Opening chest');
    } catch (err) {
      lastErr = err;
      console.warn(`Open attempt ${attempt} failed: ${err.message}`);
      await sleep(1000);
    }
  }
  throw lastErr;
}

module.exports = function (bot) {
  return {
    name: 'kit',
    busy: true,
    cooldown: 20,
    async execute(bot, sender, args) {
      if (SHOP_CLOSED) {
        bot.chat('The shop is currently closed. Please try again later.');
        return;
      }

      const storagePath = path.resolve(__dirname, '../data/storage.json');
      const storageData = JSON.parse(fs.readFileSync(storagePath, 'utf8'));

      if (!Array.isArray(storageData) || storageData.length === 0) {
        console.error('No storage positions found in storage.json');
        return;
      }

      bot.config.is_busy = true;
      let waitingForDeath = false;

      const c = storageData[Math.floor(Math.random() * storageData.length)];
      const chestPos = new Vec3(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));

      try {
        await ensureNearStorage(bot, chestPos);
        const chest = await openChest(bot, chestPos);

        try {
          const shulkers = chest.containerItems().filter((i) => BOX_TYPES.includes(i.name));

          if (shulkers.length === 0) {
            console.error('No more shulkers found in storage.');
            bot.chat('I am out of stock please wait for a refill.');
            SHOP_CLOSED = true;
            console.log('\x1b[38;5;208mThe shop has been closed.\x1b[0m');
            return;
          }

          console.log(`Found ${shulkers.length} shulker boxes in chest at ${chestPos}`);
          await chest.withdraw(shulkers[0].type, null, 1);
        } finally {
          chest.close();
        }

        bot.once('forcedMove', () => bot.chat('/kill'));
        bot.once('death', () => {
          bot.config.is_busy = false;
        });
        waitingForDeath = true;
        bot.chat(`/tpa ${sender}`);
      } catch (err) {
        console.error(`Kit error at ${chestPos}:`, err);
        bot.chat(`Storage error: ${err.message}`.slice(0, 100));
      } finally {
        if (!waitingForDeath) bot.config.is_busy = false;
      }
    },
  };
};
