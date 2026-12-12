function messageDay(createdAt) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? String(createdAt) : date.toISOString().slice(0, 10);
}

export function groupChatMessages(messages) {
  const groups = [];
  for (const message of messages) {
    const day = messageDay(message.createdAt);
    const previous = groups.at(-1);
    if (previous && previous.senderId === message.senderId && previous.day === day) {
      previous.messages.push(message);
    } else {
      groups.push({ id: message.id, senderId: message.senderId, day, messages: [message] });
    }
  }
  return groups;
}
