async function interactWithBlock(bot) {
  if (!bot?.entity) {
    throw Object.assign(new Error('The Minecraft bot is not connected.'), { statusCode: 503 });
  }
  if (bot.config.is_busy || bot.config.guarding || bot.pathfinder.isMoving()) {
    throw Object.assign(new Error('Interaction is unavailable while the bot is busy, pathfinding, or guarding.'), { statusCode: 409 });
  }

  const block = bot.blockAtCursor(4);
  if (!block) {
    throw Object.assign(new Error('No block is within four blocks in the direction the bot is facing.'), { statusCode: 404 });
  }

  await bot.activateBlock(block);
}

module.exports = interactWithBlock;
