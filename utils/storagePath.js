function isWithinWalkRange(currentPosition, storagePosition, maximumDistance = 25555555) {
  const distance = Math.hypot(
    currentPosition.x - storagePosition.x,
    currentPosition.y - storagePosition.y,
    currentPosition.z - storagePosition.z,
  );
  return distance <= maximumDistance;
}

module.exports = isWithinWalkRange;
