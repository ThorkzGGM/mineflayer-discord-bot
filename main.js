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
const attachAutoWake = require('./utils/autoWake.js');
const createReconnectBackoff = require('./utils/reconnectBackoff.js');
const createDashboardHandler = require('./utils/dashboardServer.js');
const createDashboardMovement = require('./utils/dashboardMovement.js');
const createChatHistory = require('./utils/chatHistory.js');
const interactWithBlock = require('./utils/interactWithBlock.js');
const createMinecraftLifecycle = require('./utils/minecraftLifecycle.js');

let bot;
let minecraftLifecycle;
let dashboardCommands = {};
const chatHistory = createChatHistory(200);
const dashboardMovement = createDashboardMovement(() => minecraftLifecycle?.getBot());
const getNextReconnectDelay = createReconnectBackoff();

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
} = require('./config.js');

// Load rotating announcement messages from message.json
const messagesPath = path.join(__dirname, 'message.json');
let announcementMessages = [];
try {
  const raw = fs.readFileSync(messagesPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed) && parsed.length > 0) {
    announcementMessages = parsed.filter((m) => typeof m === 'string' && m.trim().length > 0);
  }
} catch (err) {
  console.warn('Could not load message.json; announcements disabled:', err.message);
}

if (announcementMessages.length === 0) {
  console.warn('No messages found in message.json; announcements will be skipped.');
}

const ANNOUNCEMENT_INTERVAL_MS = 2 * 60 * 1000; // every 2 minutes
let announcementIndex = 0;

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
  let connectedAt = null;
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
    connectedAt = Date.now();
    bot.connectedAt = connectedAt;
  });

  bot.sendWebhook = sendWebhook;
  bot.loadPlugin(customPVP);
  bot.loadPlugin(pathfinder);

  function sendWebhook(message, sender) {
    if (!bot.config.webhook) return;

    const webhook = new WebhookClient({
      url: bot.config.webhook,
    });

    webhook.send({
      content: message,
      username: sender || 'Invalid Name',
      avatarURL: `https://mineskin.eu/armor/bust/${sender || bot.username}/100.png`,
    });
  }

  let comms = null;
  let announcementTimer;
  let clearAutoWake = () => {};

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
    clearAutoWake = attachAutoWake(bot);

    // Rotate through messages from message.json every 2 minutes
    if (announcementMessages.length > 0) {
      announcementTimer = setInterval(() => {
        const message = announcementMessages[announcementIndex];
        announcementIndex = (announcementIndex + 1) % announcementMessages.length;
        bot.chat(message);
      }, ANNOUNCEMENT_INTERVAL_MS);
    }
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
    clearAutoWake();
    clearAuthTimers();
    const detail = formatMinecraftDiagnostic(reason);
    if (minecraftLifecycle.isEnabled()) {
      console.warn(`Minecraft disconnected: ${detail}. Scheduling reconnect.`);
    } else {
      console.log(`Minecraft bot disabled from dashboard: ${detail}`);
    }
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

minecraftLifecycle = createMinecraftLifecycle({
  connect: initialize,
  reconnectDelay: (endedBot) => getNextReconnectDelay(endedBot.connectedAt ? Date.now() - endedBot.connectedAt : 0),
  onReconnectScheduled: (_endedBot, delay) => {
    console.warn(`Reconnecting in ${delay / 1000}s (maximum backoff 60s).`);
  },
  onDisable: () => dashboardMovement.stop(),
});
minecraftLifecycle.start();

const dashboardHandler = createDashboardHandler({
  password: dashboardPassword,
  secureCookies: process.env.NODE_ENV !== 'development',
  getStatus: () => {
    const activeBot = minecraftLifecycle.getBot();
    return {
      enabled: minecraftLifecycle.isEnabled(),
      connected: Boolean(activeBot?.entity),
      username: activeBot?.username || username,
      server: `\( {host} \){activeBot?.game?.dimension ? ` (${activeBot.game.dimension})` : ''}`,
      health: activeBot?.entity && Number.isFinite(activeBot.health) ? activeBot.health : null,
      players: activeBot?.players ? Object.keys(activeBot.players).length : 0,
      busy: Boolean(activeBot?.config?.is_busy),
      guarding: Boolean(activeBot?.config?.guarding),
      guardSize: activeBot?.config?.guard_size ?? 10,
      silent: silentMode,
    };
  },
  actions: {
    say: (message) => {
      const activeBot = minecraftLifecycle.getBot();
      if (!activeBot?.entity) {
        throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
      }
      if (!activeBot.config.can_send_messages) {
        throw Object.assign(new Error('Disable silent mode before sending a message.'), { statusCode: 409 });
      }
      if (!activeBot.config.can_run_commands && message.startsWith('/')) {
        throw Object.assign(new Error('Minecraft commands are disabled.'), { statusCode: 403 });
      }
      activeBot.chat(message);
    },
    setSilent: (enabled) => {
      silentMode = enabled;
      const activeBot = minecraftLifecycle.getBot();
      if (activeBot) {
        activeBot.config.can_send_messages = !enabled;
      }
    },
    setGuard: (enabled, size = 10) => {
      const activeBot = minecraftLifecycle.getBot();
      if (!activeBot?.entity || !dashboardCommands.guard) {
        throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
      }
      if (enabled && activeBot.config.guarding && activeBot.config.guard_size !== size) {
        dashboardCommands.guard.execute(activeBot, 'dashboard', ['off']);
      } else if (enabled === activeBot.config.guarding) {
        return;
      }
      dashboardCommands.guard.execute(activeBot, 'dashboard', [enabled ? 'on' : 'off', String(size)]);
    },
    getChatLog: () => chatHistory.getAll(),
    move: (direction) => {
      dashboardMovement.move(direction);
    },
    stopMovement: () => dashboardMovement.stop(),
    interact: () => interactWithBlock(minecraftLifecycle.getBot()),
    setKitbotEnabled: (enabled) => minecraftLifecycle.setEnabled(enabled),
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
