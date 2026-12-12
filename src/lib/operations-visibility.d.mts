export function isArchivedEvent(event: { status: string; date: string }, today: string): boolean;
export function isNotificationVisible(
  item: { userId: string; senderId?: string; read: boolean; date: string; readAt?: string },
  options: { manager: boolean; managerView: "received" | "sent"; userId: string; showAll?: boolean; now: number },
): boolean;
export function firstUnreadChatMessageId(
  messages: Array<{ id: string; senderId: string; receipts?: Array<{ userId: string }> }>,
  currentUserId: string,
): string | null;
