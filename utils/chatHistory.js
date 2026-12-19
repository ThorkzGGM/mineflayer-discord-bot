function createChatHistory(limit = 200) {
  const entries = [];

  return {
    add(sender, message, direction, timestamp = new Date().toISOString()) {
      entries.push({ sender, message, direction, timestamp });
      if (entries.length > limit) {
        entries.splice(0, entries.length - limit);
      }
    },
    getAll() {
      return [...entries];
    },
  };
}

module.exports = createChatHistory;
