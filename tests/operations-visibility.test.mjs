import test from "node:test";
import assert from "node:assert/strict";
import {
  firstUnreadChatMessageId,
  isArchivedEvent,
  isNotificationVisible,
} from "../src/lib/operations-visibility.mjs";

test("completed and past events are archived while future events stay upcoming", () => {
  assert.equal(isArchivedEvent({ status: "Completed", date: "2026-12-12" }, "2026-12-11"), true);
  assert.equal(isArchivedEvent({ status: "Published", date: "2026-12-10" }, "2026-12-11"), true);
  assert.equal(isArchivedEvent({ status: "Published", date: "2026-12-11" }, "2026-12-11"), false);
});

test("sent notifications stay visible until read items are explicitly cleared", () => {
  const oldRead = { senderId: "admin", userId: "crew", read: true, date: "2026-12-01", readAt: "2026-12-01" };
  const oldUnread = { senderId: "admin", userId: "crew", read: false, date: "2026-12-01" };
  const now = Date.parse("2026-12-11T12:00:00Z");
  assert.equal(isNotificationVisible(oldRead, { manager: true, managerView: "sent", userId: "admin", now }), true);
  assert.equal(isNotificationVisible(oldUnread, { manager: true, managerView: "sent", userId: "admin", now }), true);
  assert.equal(isNotificationVisible(oldRead, { manager: true, managerView: "sent", userId: "other", now }), false);
});

test("chat opens at the earliest incoming message without a read receipt", () => {
  const messages = [
    { id: "read", senderId: "crew", receipts: [{ userId: "admin" }] },
    { id: "unseen-first", senderId: "crew", receipts: [] },
    { id: "own", senderId: "admin", receipts: [] },
    { id: "unseen-later", senderId: "crew", receipts: [] },
  ];
  assert.equal(firstUnreadChatMessageId(messages, "admin"), "unseen-first");
  assert.equal(firstUnreadChatMessageId(messages.slice(0, 1), "admin"), null);
});
