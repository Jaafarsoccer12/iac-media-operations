export function groupChatMessages<T extends { id: string; senderId: string; createdAt: string }>(
  messages: T[],
): Array<{ id: string; senderId: string; day: string; messages: T[] }>;
