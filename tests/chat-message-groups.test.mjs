import assert from "node:assert/strict";
import test from "node:test";

const groupChatMessages = await import("../src/lib/chat-message-groups.mjs")
  .then((module) => module.groupChatMessages)
  .catch(() => undefined);

test("consecutive messages from one sender render as one group without merging messages", () => {
  assert.equal(typeof groupChatMessages, "function", "chat message grouping is available");

  const grouped = groupChatMessages([
    { id: "a1", senderId: "crew-a", createdAt: "2026-12-11T13:05:00.000Z", body: "First" },
    { id: "a2", senderId: "crew-a", createdAt: "2026-12-11T13:06:00.000Z", body: "Second" },
    { id: "b1", senderId: "crew-b", createdAt: "2026-12-11T13:07:00.000Z", body: "Different sender" },
    { id: "a3", senderId: "crew-a", createdAt: "2026-12-11T13:08:00.000Z", body: "New group" },
    { id: "a4", senderId: "crew-a", createdAt: "2026-12-12T00:02:00.000Z", body: "Next day" },
  ]);

  assert.deepEqual(grouped.map(({ senderId, messages }) => [senderId, messages.map(({ id }) => id)]), [
    ["crew-a", ["a1", "a2"]],
    ["crew-b", ["b1"]],
    ["crew-a", ["a3"]],
    ["crew-a", ["a4"]],
  ]);
});
