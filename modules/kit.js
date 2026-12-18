const { Vec3 } = require('vec3');
const { goals, Movements } = require('mineflayer-pathfinder');
const { GoalNear } = goals;
const fs = require('fs');
const path = require('path');

console.log('[kit] file loaded');

const OWNER = 'YourMinecraftName'; // change this

let SHOP_CLOSED = false;

const SEARCH_RADIUS = 4;       // chests within this many blocks of saved coords
const REACH = 4;               // how close to be to open a chest
const DETECT_RANGE = 8;        // player detection range after tp
const TPA_TIMEOUT = 60000;     // tpa never accepted -> kill to reset
const DETECT_TIMEOUT = 30000;  // teleported but nobody showed up -> kill anyway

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
    t = setTimeout(() => rej(new Error(label + ' timed out')), ms);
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
    console.warn('[kit] Pathfinding failed: ' + err.message);
  }
}

async function respawnAtBed(bot) {
  console.log('[kit] Too far from storage, respawning at bed...');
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
    throw new Error('Still ' + dist(bot, pos).toFixed(1) + ' blocks from storage after respawn');
  }
}

async function findChestsNear(bot, pos) {
  for (let i = 0; i < 10 && !bot.blockAt(pos); i++) await sleep(500);

  const ids = CONTAINER_NAMES
    .map((n) => {
      const b = bot.registry.blocksByName[n];
      return b ? b.id : undefined;
    })
    .filter((id) => id !== undefined);

  const found = bot.findBlocks({
    point: pos,
    matching: ids,
    maxDistance: SEARCH_RADIUS,
    count: 30,
  });

  return found.sort((a, b) => a.distanceTo(pos) - b.distanceTo(pos));
}

async function openChest(bot, pos) {
  if (dist(bot, pos) > REACH) await walkTo(bot, pos, 2);
  const block = bot.blockAt(pos);
  if (!block) throw new Error('Chest block not loaded');
  await bot.lookAt(center(pos), true);
  return withTimeout(bot.openContainer(block), 8000, 'Opening chest');
}

// returns true if 1 shulker was withdrawn, false if none in any nearby container
async function takeShulker(bot, storagePos) {
  const chests = await findChestsNear(bot, storagePos);
  if (chests.length === 0) {
    throw new Error('No chest/barrel within ' + SEARCH_RADIUS + ' blocks of ' + storagePos);
  }
  console.log('[kit] Found ' + chests.length + ' container(s) near ' + storagePos);

  for (const pos of chests) {
    let chest;
    try {
      chest = await openChest(bot, pos);
    } catch (err) {
      console.warn('[kit] Could not open container at ' + pos + ': ' + err.message);
      continue;
    }

    try {
      const shulkers = chest.containerItems().filter((i) => BOX_TYPES.includes(i.name));
      if (shulkers.length > 0) {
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

// After tpa lands: wait for a player nearby, then /kill so the shulker drops
function waitForPlayerThenKill(bot, sender) {
  let poll, watchdog, hardStop;

  const cleanup = () => {
    clearInterval(poll);
    clearTimeout(watchdog);
    clearTimeout(hardStop);
    bot.removeListener('forcedMove', onTeleported);
    bot.removeListener('death', onDeath);
  };

  const onDeath = () => {
    cleanup();
    bot.config.is_busy = false;
  };

  const nearbyPlayer = () => {
    for (const name of Object.keys(bot.players)) {
      if (name === bot.username) continue;
      // To trigger only for the requester, uncomment:
      // if (name !== sender) continue;
      const e = bot.players[name].entity;
      if (e && e.position.distanceTo(bot.entity.position) <= DETECT_RANGE) return name;
    }
    return null;
  };

  const onTeleported = () => {
    console.log('[kit] teleported, waiting for a player...');
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      console.log('[kit] no player detected, killing anyway');
      bot.chat('/kill');
    }, DETECT_TIMEOUT);

    setTimeout(() => {
      poll = setInterval(() => {
        const who = nearbyPlayer();
        if (!who) return;
        clearInterval(poll);
        clearTimeout(watchdog);
        console.log('[kit] detected ' + who + ', killing');
        setTimeout(() => bot.chat('/kill'), 500);
      }, 250);
    }, 1000); // let nearby entities load after the tp
  };

  bot.once('forcedMove', onTeleported);
  bot.once('death', onDeath);

  watchdog = setTimeout(() => {
    console.log('[kit] tpa never accepted, killing to reset');
    bot.chat('/kill');
  }, TPA_TIMEOUT);

  // last resort so the bot can never stay busy forever
  hardStop = setTimeout(() => {
    console.log('[kit] hard timeout, resetting busy flag');
    cleanup();
    bot.config.is_busy = false;
  }, TPA_TIMEOUT + DETECT_TIMEOUT + 30000);

  console.log('[kit] shulker taken, sending tpa to ' + sender);
  bot.chat('/tpa ' + sender);
}

module.exports = function (bot) {
  console.log('[kit] command registered');

  return {
    name: 'kit',
    busy: true,
    cooldown: 20,
    async execute(bot, sender, args) {
      console.log('[kit] called by ' + sender + ' args=' + JSON.stringify(args) +
        ' busy=' + bot.config.is_busy + ' closed=' + SHOP_CLOSED);

      // Owner controls: !kit open | close | status | reset
      if (sender === OWNER && args && args[0]) {
        const sub = String(args[0]).toLowerCase();
        if (['open', 'close', 'status', 'reset'].includes(sub)) {
          if (sub === 'open') SHOP_CLOSED = false;
          if (sub === 'close') SHOP_CLOSED = true;
          if (sub === 'reset') bot.config.is_busy = false;
          console.log('[kit] owner cmd "' + sub + '" -> closed=' + SHOP_CLOSED +
            ' busy=' + bot.config.is_busy);
          return;
        }
      }

      if (SHOP_CLOSED) {
        console.log('[kit] shop is closed, ignoring (owner: !kit open)');
        bot.chat('The shop is currently closed. Please try again later.');
        return;
      }

      bot.config.is_busy = true;
      let waiting = false;

      try {
        const storagePath = path.resolve(__dirname, '../data/storage.json');
        const storageData = JSON.parse(fs.readFileSync(storagePath, 'utf8'));

        if (!Array.isArray(storageData) || storageData.length === 0) {
          console.error('[kit] No storage positions found in storage.json');
          return;
        }

        const c = storageData[Math.floor(Math.random() * storageData.length)];
        const storagePos = new Vec3(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));

        await ensureNearStorage(bot, storagePos);

        const got = await takeShulker(bot, storagePos);
        if (!got) {
          console.error('[kit] No shulkers found in nearby containers.');
          bot.chat('I am out of stock please wait for a refill.');
          SHOP_CLOSED = true;
          console.log('\x1b[38;5;208m[kit] The shop has been closed.\x1b[0m');
          return;
        }

        waiting = true;
        waitForPlayerThenKill(bot, sender);
      } catch (err) {
        // details stay in the console only, never in public chat
        console.error('[kit] error:', err);
        bot.chat('I could not access the storage right now. Please try again later.');
      } finally {
        if (!waiting) bot.config.is_busy = false;
      }
    },
  };
};
