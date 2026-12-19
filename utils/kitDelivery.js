function attachKitDelivery(bot, sender, {
  requestTimeoutMs = 40_000,
  playerDetectionRadius = 8,
  playerDetectionIntervalMs = 500,
  playerDetectionTimeoutMs = 10_000,
} = {}) {
  let requestTimer;
  let playerDetectionTimer;
  let playerDetectionDeadline;

  const clearPlayerDetection = () => {
    clearInterval(playerDetectionTimer);
    clearTimeout(playerDetectionDeadline);
  };

  const cleanup = () => {
    clearTimeout(requestTimer);
    clearPlayerDetection();
    bot.removeListener('forcedMove', onForcedMove);
    bot.removeListener('death', onDeath);
    bot.config.is_busy = false;
  };

  const onDeath = () => {
    cleanup();
  };

  const onForcedMove = () => {
    clearTimeout(requestTimer);
    bot.removeListener('forcedMove', onForcedMove);

    playerDetectionTimer = setInterval(() => {
      const playerNearby = Object.values(bot.entities).some(
        (entity) =>
          entity !== bot.entity &&
          entity.type === 'player' &&
          entity.position &&
          bot.entity.position.distanceTo(entity.position) <= playerDetectionRadius,
      );

      if (playerNearby) {
        clearPlayerDetection();
        bot.chat('/kill');
      }
    }, playerDetectionIntervalMs);

    playerDetectionDeadline = setTimeout(() => {
      cleanup();
      bot.chat(`/msg ${sender} I could not find a nearby player after the teleport. The kit delivery was cancelled.`);
    }, playerDetectionTimeoutMs);
  };

  const onRequestTimeout = () => {
    cleanup();
    bot.chat(`/msg ${sender} Your teleport request was not accepted within 40 seconds. Kit delivery cancelled.`);
    bot.chat('/kill');
  };

  bot.once('forcedMove', onForcedMove);
  bot.once('death', onDeath);
  requestTimer = setTimeout(onRequestTimeout, requestTimeoutMs);

  return cleanup;
}

module.exports = attachKitDelivery;
