import type { ChatReaction, ChatReactionEmoji } from "@/lib/types";

export const CHAT_REACTION_EMOJIS = ["👍", "❤️", "😂", "🎉", "🙏", "👀"] as const;

export function toggleChatReaction(reactions: ChatReaction[] | undefined, userId: string, emoji: ChatReactionEmoji): ChatReaction[] {
  const currentReaction = reactions?.find((reaction) => reaction.userIds.includes(userId));
  const next = (reactions ?? [])
    .map((reaction) => ({ ...reaction, userIds: reaction.userIds.filter((id) => id !== userId) }))
    .filter((reaction) => reaction.userIds.length > 0);

  if (currentReaction?.emoji === emoji) return next;

  const matching = next.find((reaction) => reaction.emoji === emoji);
  if (matching) matching.userIds.push(userId);
  else next.push({ emoji, userIds: [userId] });
  return next;
}

export function groupChatReactions(rows: { user_id: string; emoji: ChatReactionEmoji }[]): ChatReaction[] {
  const groups = new Map<ChatReactionEmoji, string[]>();
  for (const row of rows) {
    const users = groups.get(row.emoji) ?? [];
    if (!users.includes(row.user_id)) users.push(row.user_id);
    groups.set(row.emoji, users);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => CHAT_REACTION_EMOJIS.indexOf(left) - CHAT_REACTION_EMOJIS.indexOf(right))
    .map(([emoji, userIds]) => ({ emoji, userIds }));
}
