const mineflayer = require('mineflayer');
const commander = require('./commander.js');
const pathfinder = require('mineflayer-pathfinder').pathfinder;
const Movements = require('mineflayer-pathfinder').Movements;
const customPVP = require('@nxg-org/mineflayer-custom-pvp').default;
const { Client, GatewayIntentBits, Events, Collection, MessageFlags, WebhookClient } = require('discord.js');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const wrapCommand = require('./utils/wrapCommand.js');
const createAutoAuth = require('./utils/autoAuth.js');
const createDashboardHandler = require('./utils/dashboardServer.js');
const createDashboardMovement = require('./utils/dashboardMovement.js');
const createChatHistory = require('./utils/chatHistory.js');
const interactWithBlock = require('./utils/interactWithBlock.js');

let bot = null;
let enabled = true;          // dashboard enable/disable state
let dashboardCommands = {};
const chatHistory = createChatHistory(200);
const dashboardMovement = createDashboardMovement(() => bot);

const {
  username,
  host,
  version,
  auth,
  token,
  managers,
  prefix,
  webhook,
  can_send_messages,
  can_run_commands,
  show_coordinates,
  minecraftPassword,
  dashboardPassword,
  announcementMessage,
  announcementInterval,
} = require('./config.js');

let silentMode = !can_send_messages;

function addChatLogEntry(sender, message, direction) {
  chatHistory.add(sender, message, direction);
}

if (!token) {
  throw new Error('Set DISCORD_TOKEN before starting the bot.');
}

if (!dashboardPassword) {
  throw new Error('Set DASHBOARD_PASSWORD before starting the bot.');
}

if (!webhook) {
  console.warn('DISCORD_WEBHOOK_URL is not set; Minecraft chat relay to Discord is disabled.');
}

const attachAutoAuth = createAutoAuth({ password: minecraftPassword });

function initialize() {
  bot = mineflayer.createBot({
    username,
    host,
    version,
    auth,
  });

  bot.config = {
    is_busy: false,
    can_send_messages: !silentMode,
    can_run_commands: can_run_commands,
    guarding: false,
    guard_size: 10,
    show_coordinates: show_coordinates,
    managers: managers || [],
    prefix: prefix || '$',
    webhook,
  };

  const clearAuthTimers = attachAutoAuth(bot);

  bot.once('login', () => {
    bot.connectedAt = Date.now();
  });

  bot.sendWebhook = sendWebhook;
  bot.loadPlugin(customPVP);
  bot.loadPlugin(pathfinder);

  function sendWebhook(message, sender) {
    if (!bot.config.webhook) return;

    const webhookClient = new WebhookClient({
      url: bot.config.webhook,
    });

    webhookClient.send({
      content: message,
      username: sender || 'Invalid Name',
      avatarURL: `https://mineskin.eu/armor/bust/${sender || bot.username}/100.png`,
    });
  }

  let comms = null;
  let announcementTimer;

  bot.once('spawn', () => {
    console.log(
      'Minecraft ready: \x1b[38;5;208m' + bot.username + '\x1b[0m' + ' | In game prefix: \x1b[38;5;208m' + (bot.config.prefix || '$') + '\x1b[0m',
    );

    const defaultMove = new Movements(bot);
    defaultMove.allowFreeMotion = true;
    defaultMove.allowParkour = true;
    defaultMove.allow1by1towers = false;
    bot.pathfinder.setMovements(defaultMove);

    const originalChat = bot.chat.bind(bot);

    bot.chat = function (message) {
      if (message.startsWith('/')) {
        addChatLogEntry(bot.username || username, message, 'outgoing');
        return originalChat(message);
      }

      if (!this.config.can_send_messages) {
        console.log(`(\x1b[38;5;208msilent mode\x1b[0m) ${message}`);
        return;
      }

      addChatLogEntry(bot.username || username, message, 'outgoing');
      return originalChat(message);
    };

    comms = commander(bot);
    dashboardCommands = comms.set();

    announcementTimer = setInterval(() => {
      bot.chat(announcementMessage);
    }, announcementInterval);
  });

  const messageSenders = new Map();

  bot.on('chat', (username, message) => {
    addChatLogEntry(username, message, 'incoming');

    if (comms) {
      comms.run(username, message);
    }

    const now = Date.now();
    if (!messageSenders.has(username)) {
      messageSenders.set(username, []);
    }

    const timestamps = messageSenders.get(username);

    while (timestamps.length > 0 && now - timestamps[0] > 10 * 1000) {
      timestamps.shift();
    }

    timestamps.push(now);

    if (timestamps.length > 5) {
      return;
    }

    bot.sendWebhook(message, username);
  });

  bot.on('kicked', (reason, loggedIn) => {
    console.error(`Minecraft kicked the bot (loggedIn=${loggedIn}): ${formatMinecraftDiagnostic(reason)}`);
  });

  bot.on('error', (err) => {
    console.error(`Minecraft connection error: ${formatMinecraftDiagnostic(err?.message || err)}`);
  });

  bot.on('end', (reason) => {
    dashboardMovement.stop();
    clearInterval(announcementTimer);
    clearAuthTimers();
    console.log(`Minecraft disconnected: ${formatMinecraftDiagnostic(reason)}`);
    bot = null; // clear reference so dashboard knows it's offline
  });

  return bot;
}

function formatMinecraftDiagnostic(value) {
  let detail;
  try {
    detail = typeof value === 'string' ? value : JSON.stringify(value) || String(value);
  } catch {
    detail = '[unserializable Minecraft diagnostic]';
  }

  if (minecraftPassword) {
    detail = detail.split(minecraftPassword).join('[redacted]');
  }

  return detail.slice(0, 1000);
}

// Simple enable/disable (dashboard only) — no reconnect, no backoff, no keep-alive
function setKitbotEnabled(value) {
  enabled = Boolean(value);

  if (!enabled) {
    // Turn off → quit if connected
    if (bot) {
      bot.quit('Disabled from dashboard');
      bot = null;
    }
    dashboardMovement.stop();
    console.log('Minecraft bot disabled from dashboard');
    return;
  }

  // Turn on → connect only if not already connected
  if (!bot) {
    console.log('Minecraft bot enabled from dashboard — connecting…');
    initialize();
  }
}

// Start enabled by default
if (enabled) {
  initialize();
}

const dashboardHandler = createDashboardHandler({
  password: dashboardPassword,
  secureCookies: process.env.NODE_ENV !== 'development',
  getStatus: () => {
    return {
      enabled,
      connected: Boolean(bot?.entity),
      username: bot?.username || username,
      server: `\( {host} \){bot?.game?.dimension ? ` (${bot.game.dimension})` : ''}`,
      health: bot?.entity && Number.isFinite(bot.health) ? bot.health : null,
      players: bot?.players ? Object.keys(bot.players).length : 0,
      busy: Boolean(bot?.config?.is_busy),
      guarding: Boolean(bot?.config?.guarding),
      guardSize: bot?.config?.guard_size ?? 10,
      silent: silentMode,
    };
  },
  actions: {
    say: (message) => {
      if (!bot?.entity) {
        throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
      }
      if (!bot.config.can_send_messages) {
        throw Object.assign(new Error('Disable silent mode before sending a message.'), { statusCode: 409 });
      }
      if (!bot.config.can_run_commands && message.startsWith('/')) {
        throw Object.assign(new Error('Minecraft commands are disabled.'), { statusCode: 403 });
      }
      bot.chat(message);
    },
    setSilent: (enabledSilent) => {
      silentMode = enabledSilent;
      if (bot) {
        bot.config.can_send_messages = !enabledSilent;
      }
    },
    setGuard: (enabledGuard, size = 10) => {
      if (!bot?.entity || !dashboardCommands.guard) {
        throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
      }
      if (enabledGuard && bot.config.guarding && bot.config.guard_size !== size) {
        dashboardCommands.guard.execute(bot, 'dashboard', ['off']);
      } else if (enabledGuard === bot.config.guarding) {
        return;
      }
      dashboardCommands.guard.execute(bot, 'dashboard', [enabledGuard ? 'on' : 'off', String(size)]);
    },
    getChatLog: () => chatHistory.getAll(),
    move: (direction) => {
      dashboardMovement.move(direction);
    },
    stopMovement: () => dashboardMovement.stop(),
    interact: () => interactWithBlock(bot),
    setKitbotEnabled,   // ← dashboard enable/disable (kept)
  },
});

const healthServer = http.createServer((request, response) => {
  Promise.resolve(dashboardHandler(request, response)).catch((error) => {
    console.error('Dashboard request failed:', error);
    if (!response.headersSent) {
      response.writeHead(500);
      response.end();
    }
  });
});

healthServer.listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => {
  console.log(`Health server listening on port ${healthServer.address().port}`);
});

const discordClient = new Client({
  intents: [GatewayIntentBits.Guilds],
});

discordClient.once('clientReady', () => {
  console.log('Discord ready: \x1b[38;5;208m' + discordClient.user.username + '\x1b[0m');

  discordClient.user.setPresence({
    activities: [
      {
        name: `Minecraft`,
        type: 0,
      },
    ],
    status: 'online',
  });
});

discordClient.commands = new Collection();
const foldersPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(foldersPath);

for (const folder of commandFolders) {
  const commandsPath = path.join(foldersPath, folder);
  const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));

  for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);

    if ('data' in command && 'execute' in command) {
      const wrappedExecute = wrapCommand(command.execute, command.options || {});
      discordClient.commands.set(command.data.name, {
        data: command.data,
        execute: wrappedExecute,
      });
    } else {
      console.log(`[WARNING] The command at ${filePath} is missing "data" or "execute".`);
    }
  }
}

discordClient.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const command = discordClient.commands.get(interaction.commandName);

  if (!command) {
    console.error(`No command matching ${interaction.commandName} was found.`);
    return;
  }

  await command.execute(interaction, bot);
});

discordClient.login(token);
