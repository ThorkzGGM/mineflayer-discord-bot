function createMinecraftLifecycle({ connect, reconnectDelay = () => 5000, onReconnectScheduled = () => {}, onDisable = () => {} }) {
  let enabled = true;
  let currentBot = null;
  let reconnectTimer;
  let generation = 0;

  function scheduleReconnect(expectedGeneration, endedBot) {
    if (!enabled || generation !== expectedGeneration || reconnectTimer) {
      return;
    }

    const delay = reconnectDelay(endedBot);
    onReconnectScheduled(endedBot, delay);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (enabled && generation === expectedGeneration) {
        start();
      }
    }, delay);
  }

  function start() {
    if (!enabled || currentBot) {
      return currentBot;
    }

    const botGeneration = generation;
    const bot = connect();
    currentBot = bot;
    bot.once('end', () => {
      if (currentBot === bot) {
        currentBot = null;
      }
      if (enabled && generation === botGeneration) {
        scheduleReconnect(botGeneration, bot);
      }
    });
    return bot;
  }

  function setEnabled(nextEnabled) {
    if (typeof nextEnabled !== 'boolean') {
      throw new TypeError('Kitbot enabled state must be a boolean.');
    }
    if (nextEnabled === enabled) {
      return;
    }

    enabled = nextEnabled;
    generation += 1;
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;

    if (enabled) {
      start();
      return;
    }

    const bot = currentBot;
    onDisable(bot);
    currentBot = null;
    bot?.quit('Kitbot disabled from dashboard');
  }

  return {
    start,
    setEnabled,
    isEnabled: () => enabled,
    getBot: () => currentBot,
  };
}

module.exports = createMinecraftLifecycle;
