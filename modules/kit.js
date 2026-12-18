const { Vec3 } = require('vec3');
const { goals, Movements } = require('mineflayer-pathfinder');
const { GoalNear } = goals;
const fs = require('fs');
const path = require('path');

let SHOP_CLOSED = false;

const SEARCH_RADIUS = 4;   // chests within this many blocks of the saved coords
const REACH = 4;           // how close the bot needs to be to open a chest
const CONTAINER_NAMES = ['chest', 'trapped_chest', 'barrel'];
const BOX_TYPES = [
  'shulker_box', 'white_shulker_box', 'light_gray_shulker_box', 'gray_shulker_box',
  'black_shulker_box', 'brown_shulker_box', 'red_shulker_box', 'orange_shulker_box',
  'yellow_shulker_box', 'lime_shulker_box', 'green_shulker_box', 'cyan_shulker_box',
  'blue_shulker_box', 'purple_shulker_box', 'magenta_shulker_box', 'pink_shulker_box',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const center = (p) => p.offset(0.5, 0.5, 0.5);
const dist = (bot, p) => bot.entity.position.distanceTo(center(p));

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
  const limit = SEARCH_RADIUS + REACH;
  if (dist(bot, pos) <= limit) return;

  await walkTo(bot, pos, 3);
  if (dist(bot, pos) <= limit) return;

  await respawnAtBed(bot);
  if (dist(bot, pos) <= limit) return;

  await walkTo(bot, pos, 3);
  if (dist(bot, pos) > limit) {
    throw new Error(`Still ${dist(bot, pos).toFixed(1)} blocks from storage after respawn`);
  }
}

async function findChestsNear(bot, pos) {
  // wait for chunks around the storage to load
  for (let i = 0; i < 10 && !bot.blockAt(pos); i++) await sleep(500);

  const ids = CONTAINER_NAMES
    .map((n) => bot.registry.blocksByName[n]?.id)
    .filter((id) => id !== undefined);

  const found = bot.findBlocks({
    point: pos,
    matching: ids,
    maxDistance: SEARCH_RADIUS,
    count: 30,
  });

  // closest to the saved coords first
  return found.sort((a, b) => a.distanceTo(pos) - b.distanceTo(pos));
}

async function openChest(bot, pos) {
  if (dist(bot, pos) > REACH) await walkTo(bot, pos, 2);
  const block = bot.blockAt(pos);
  if (!block) throw new Error('Chest block not loaded');
  await bot.lookAt(center(pos), true);
  return withTimeout(bot.openContainer(block), 8000, 'Opening chest');
}

// returns true if a shulker was withdrawn, false if none in any nearby chest
async function takeShulker(bot, storagePos) {
  const chests = await findChestsNear(bot, storagePos);
  if (chests.length === 0) {
    throw new Error(`No chest/barrel within ${SEARCH_RADIUS} blocks of ${storagePos}`);
  }
  console.log(`Found ${chests.length} container(s) near ${storagePos}`);

  for (const pos of chests) {
    let chest;
    try {
      chest = await openChest(bot, pos);
    } catch (err) {
      console.warn(`Could not open container at ${pos}: ${err.message}`);
      continue;
    }

    try {
      const shulkers = chest.containerItems().filter((i) => BOX_TYPES.includes(i.name));
      if (shulkers.length > 0) {
        console.log(`Found ${shulkers.length} shulker(s) at ${pos}`);
        await chest.withdraw(shulkers[0].type, null, 1);
        return true;
      }
    } finally {
      chest.close();
      await sleep(300);
    }
  }
  return false;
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
      const storagePos = new Vec3(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));

      try {
        await ensureNearStorage(bot, storagePos);

        const got = await takeShulker(bot, storagePos);
        if (!got) {
          console.error('No more shulkers found in storage.');
          bot.chat('I am out of stock please wait for a refill.');
          SHOP_CLOSED = true;
          console.log('\x1b[38;5;208mThe shop has been closed.\x1b[0m');
          return;
        }

        bot.once('forcedMove', () => bot.chat('/kill'));
        bot.once('death', () => {
          bot.config.is_busy = false;
        });
        waitingForDeath = true;
        bot.chat(`/tpa ${sender}`);
      } catch (err) {
        // details stay in the console only, never in public chat
        console.error('Kit error:', err);
        bot.chat('I could not access the storage right now. Please try again later.');
      } finally {
        if (!waitingForDeath) bot.config.is_busy = false;
      }
    },
  };
};
