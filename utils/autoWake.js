function attachAutoWake(bot, { intervalMs = 60_000, jumpDurationMs = 250 } = {}) {
  let jumpResetTimer;
  let jumpActive = false;

  const wakeIfIdle = () => {
    if (
      bot.config.is_busy ||
      bot.config.guarding ||
      jumpActive ||
      !bot.pathfinder ||
      bot.pathfinder.isMoving()
    ) {
      return;
    }

    jumpActive = true;
    bot.setControlState('jump', true);
    jumpResetTimer = setTimeout(() => {
      bot.setControlState('jump', false);
      jumpResetTimer = undefined;
      jumpActive = false;
    }, jumpDurationMs);
  };

  const interval = setInterval(wakeIfIdle, intervalMs);

  return () => {
    clearInterval(interval);
    if (jumpResetTimer) {
      clearTimeout(jumpResetTimer);
      bot.setControlState('jump', false);
      jumpResetTimer = undefined;
      jumpActive = false;
    }
  };
}

module.exports = attachAutoWake;
