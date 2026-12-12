export function isArchivedEvent(event, today) {
  return event.status === "Completed" || event.date < today;
}

export function isNotificationVisible(item, { manager, managerView, userId, showAll = false, now }) {
  if (manager && managerView === "sent") {
    return item.senderId === userId && item.userId !== userId;
  }
  if (item.userId !== userId) return false;
  if (manager && Date.parse(item.date) < now - 24 * 60 * 60 * 1000) return false;
  if (item.read && Date.parse(item.readAt ?? item.date) < now - 30 * 60 * 1000) return false;
  return manager && managerView === "received" ? showAll || !item.read : true;
}

export function firstUnreadChatMessageId(messages, currentUserId) {
  return messages.find((message) => message.senderId !== currentUserId
    && !(message.receipts ?? []).some((receipt) => receipt.userId === currentUserId))?.id ?? null;
}
