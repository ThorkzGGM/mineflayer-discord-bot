const MOVEMENT_CONTROLS = {
  forward: 'forward',
  back: 'back',
  left: 'left',
  right: 'right',
  jump: 'jump',
};

function createDashboardMovement(getBot, { pulseMs = 1000 } = {}) {
  let movementTimer;
  let activeControl;

  function stop() {
    clearTimeout(movementTimer);
    movementTimer = undefined;
    const bot = getBot();
    if (bot && activeControl) {
      bot.setControlState(activeControl, false);
    }
    activeControl = undefined;
  }

  function move(direction) {
    const bot = getBot();
    if (!bot?.entity) {
      throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
    }
    if (bot.config.is_busy || bot.config.guarding || bot.pathfinder.isMoving()) {
      throw Object.assign(new Error('Movement is unavailable while the bot is busy, pathfinding, or guarding.'), { statusCode: 409 });
    }

    stop();
    activeControl = MOVEMENT_CONTROLS[direction];
    bot.setControlState(activeControl, true);
    movementTimer = setTimeout(stop, pulseMs);
  }

  return { move, stop };
}

module.exports = createDashboardMovement;
