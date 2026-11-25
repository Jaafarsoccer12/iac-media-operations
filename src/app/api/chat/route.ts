import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/lib/auth";
import { readDemoStore, updateDemoStore } from "@/lib/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient, hasSupabaseAdminConfig } from "@/lib/supabase/admin";
import { sendWebPush } from "@/lib/web-push";
import type { ChatAttachment, ChatMessage, ChatReadReceipt, Profile } from "@/lib/types";

export const dynamic = "force-dynamic";

const conversationSchema = z.object({
  conversationType: z.enum(["all", "direct"]).default("all"),
  recipientId: z.string().trim().max(100).optional(),
}).superRefine((value, context) => {
  if (value.conversationType === "direct" && !value.recipientId) context.addIssue({ code: "custom", path: ["recipientId"], message: "Choose a team member to chat with." });
});

const messageSchema = z.object({
  conversationType: z.enum(["all", "direct"]),
  recipientId: z.string().trim().max(100).optional(),
  body: z.string().trim().max(2000).default(""),
  mentionIds: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  attachments: z.array(z.object({ path: z.string().min(1).max(1000), name: z.string().trim().min(1).max(180), mimeType: z.string().min(1).max(120), size: z.number().int().min(1).max(50 * 1024 * 1024), url: z.string().optional() })).max(6).default([]),
  replyToId: z.string().uuid().optional(),
}).superRefine((value, context) => {
  if (value.conversationType === "direct" && !value.recipientId) context.addIssue({ code: "custom", path: ["recipientId"], message: "Choose a team member to chat with." });
  if (!value.body && value.attachments.length === 0) context.addIssue({ code: "custom", path: ["body"], message: "Write a message or attach a file." });
});

const editSchema = z.object({ messageId: z.string().uuid(), body: z.string().trim().max(2000).min(1), mentionIds: z.array(z.string().trim().min(1).max(100)).max(30).default([]) });
const markReadSchema = z.object({ action: z.literal("mark_read"), messageIds: z.array(z.string().uuid()).max(200) });
const subscriptionSchema = z.object({ action: z.enum(["subscribe", "unsubscribe"]), endpoint: z.string().url().max(2048), p256dh: z.string().min(20).max(200).optional(), auth: z.string().min(10).max(100).optional() });

type ChatMember = Pick<Profile, "id" | "fullName" | "avatarUrl" | "role" | "jobTitle"> & { unreadCount?: number };
type UnreadCounts = { groupUnread: number; unreadByMember: Record<string, number> };

function messageError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function getDemoUnreadCounts(messages: ChatMessage[], userId: string): UnreadCounts {
  const unreadByMember: Record<string, number> = {};
  let groupUnread = 0;
  for (const message of messages) {
    if (message.senderId === userId || message.readBy?.some((receipt) => receipt.userId === userId)) continue;
    if (message.conversationType === "all") groupUnread += 1;
    else if (message.recipientId === userId) unreadByMember[message.senderId] = (unreadByMember[message.senderId] ?? 0) + 1;
  }
  return { groupUnread, unreadByMember };
}

function mapUnreadCounts(rows: Array<{ conversation_type: string; other_user_id: string | null; unread_count: number | string }> | null): UnreadCounts {
  const counts: UnreadCounts = { groupUnread: 0, unreadByMember: {} };
  for (const row of rows ?? []) {
    const unread = Math.max(0, Number(row.unread_count) || 0);
    if (row.conversation_type === "all") counts.groupUnread = unread;
    else if (row.conversation_type === "direct" && row.other_user_id) counts.unreadByMember[row.other_user_id] = unread;
  }
  return counts;
}

function mapMessage(message: { id: string; conversation_type: "all" | "direct"; sender_id: string; recipient_id: string | null; body: string; created_at: string; edited_at?: string | null; mentions?: string[] | null; attachments?: ChatAttachment[] | null; reply_to_id?: string | null }, readBy: ChatReadReceipt[] = [], attachments: ChatAttachment[] = [], replyTo?: ChatMessage["replyTo"]): ChatMessage {
  return {
    id: message.id,
    conversationType: message.conversation_type,
    senderId: message.sender_id,
    recipientId: message.recipient_id ?? undefined,
    body: message.body,
    createdAt: message.created_at,
    editedAt: message.edited_at ?? undefined,
    mentions: message.mentions ?? [],
    readBy,
    attachments,
    replyToId: message.reply_to_id ?? undefined,
    replyTo,
  };
}

function validateMentions(body: string, mentionIds: string[], members: ChatMember[], conversationType: "all" | "direct", recipientId?: string) {
  const uniqueIds = [...new Set(mentionIds)];
  if (uniqueIds.length !== mentionIds.length) return "Each person can only be mentioned once.";
  const selected = uniqueIds.map((id) => members.find((member) => member.id === id));
  if (selected.some((member) => !member)) return "Choose an active team member to mention.";
  if (conversationType === "direct" && selected.some((member) => member?.id !== recipientId)) return "Only the person in this direct chat can be mentioned.";
  if (selected.some((member) => !body.includes(`@${member!.fullName}`))) return "Include each selected person's @name in your message.";
  return "";
}

async function notifyMentions(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, messageId: string, userIds: string[], senderName: string) {
  if (userIds.length === 0) return;
  const { data: existing } = await supabase.from("crew_chat_mentions").select("user_id").eq("message_id", messageId);
  const existingIds = new Set((existing ?? []).map((row) => row.user_id));
  const newIds = [...new Set(userIds)].filter((userId) => !existingIds.has(userId));
  if (!newIds.length) return;
  const { data, error } = await supabase.from("crew_chat_mentions").insert(newIds.map((userId) => ({ message_id: messageId, user_id: userId }))).select("user_id");
  if (error || !data?.length) return;
  const recipients = [...new Set(data.map((row) => row.user_id))];
  if (!recipients.length || !hasSupabaseAdminConfig() || !process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
  try {
    const admin = createSupabaseAdminClient();
    const { data: subscriptions } = await admin.from("crew_chat_push_subscriptions").select("user_id,endpoint,p256dh,auth").in("user_id", recipients);
    if (!subscriptions?.length) return;
    const results = await Promise.all(subscriptions.map(async (subscription) => {
      try {
        const status = await sendWebPush(subscription, { title: "Crew chat mention", body: `${senderName} mentioned you. Open the crew chat to read it.`, url: "/?open=chat" });
        return status === "expired" ? subscription.endpoint : "";
      } catch { return ""; }
    }));
    const expiredEndpoints = [...new Set(results.filter(Boolean))];
    if (expiredEndpoints.length) await admin.from("crew_chat_push_subscriptions").delete().in("endpoint", expiredEndpoints);
  } catch { /* The in-app mention notification remains available if device delivery is offline. */ }
}

export async function GET(request: Request) {
  const context = await getSessionContext();
  if (!context) return messageError("Sign in to use crew chat.", 401);

  const params = new URL(request.url).searchParams;
  if (params.get("summary") === "1") {
    if (context.mode === "demo") {
      const data = await readDemoStore();
      const counts = getDemoUnreadCounts(data.chatMessages ?? [], context.user.id);
      return NextResponse.json({ ...counts, count: counts.groupUnread + Object.values(counts.unreadByMember).reduce((total, count) => total + count, 0) });
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_crew_chat_unread_counts");
    if (error) return messageError(error.message, 503);
    const counts = mapUnreadCounts(data);
    return NextResponse.json({ ...counts, count: counts.groupUnread + Object.values(counts.unreadByMember).reduce((total, count) => total + count, 0) });
  }

  if (params.get("push") === "1") {
    const publicKey = process.env.VAPID_PUBLIC_KEY ?? "";
    if (context.mode === "demo") return NextResponse.json({ publicKey, enabled: false });
    const endpoint = params.get("endpoint");
    const supabase = await createSupabaseServerClient();
    if (!endpoint) return NextResponse.json({ publicKey, enabled: false });
    const { data, error } = await supabase.from("crew_chat_push_subscriptions").select("endpoint").eq("user_id", context.user.id).eq("endpoint", endpoint).maybeSingle();
    if (error) return messageError(error.message, 503);
    return NextResponse.json({ publicKey, enabled: Boolean(data) });
  }

  const parsed = conversationSchema.safeParse({ conversationType: params.get("conversationType") ?? "all", recipientId: params.get("recipientId") ?? undefined });
  if (!parsed.success) return messageError(parsed.error.issues.map((issue) => issue.message).join(" "));
  const { conversationType, recipientId } = parsed.data;

  if (context.mode === "demo") {
    const result = await updateDemoStore((data) => {
      data.chatMessages ??= [];
      const members: ChatMember[] = data.profiles.filter((profile) => profile.active !== false && profile.id !== context.user.id)
        .sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((profile) => ({ id: profile.id, fullName: profile.fullName, avatarUrl: profile.avatarUrl, role: profile.role, jobTitle: profile.jobTitle }));
      const visible = data.chatMessages.filter((message) => conversationType === "all"
        ? message.conversationType === "all"
        : message.conversationType === "direct" && ((message.senderId === context.user.id && message.recipientId === recipientId) || (message.senderId === recipientId && message.recipientId === context.user.id)));
      const messages = [...visible].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200).reverse();
      for (const message of messages) {
        if (message.senderId === context.user.id) continue;
        message.readBy ??= [];
        if (!message.readBy.some((receipt) => receipt.userId === context.user.id)) message.readBy.push({ userId: context.user.id, readAt: new Date().toISOString() });
      }
      const unread = getDemoUnreadCounts(data.chatMessages, context.user.id);
      for (const member of members) member.unreadCount = unread.unreadByMember[member.id] ?? 0;
      for (const message of messages) {
        const parent = message.replyToId ? data.chatMessages.find((item) => item.id === message.replyToId) : undefined;
        const sender = parent && data.profiles.find((profile) => profile.id === parent.senderId);
        if (parent && sender) message.replyTo = { id: parent.id, senderId: parent.senderId, senderName: sender.fullName, body: parent.body };
      }
      return { members, messages, ...unread };
    });
    return NextResponse.json(result);
  }

  if (conversationType === "direct" && !z.string().uuid().safeParse(recipientId).success) return messageError("Choose a valid team member.");
  const supabase = await createSupabaseServerClient();
  const messageQuery = conversationType === "all"
    ? supabase.from("crew_chat_messages").select("id,conversation_type,sender_id,recipient_id,body,created_at,edited_at,mentions,attachments,reply_to_id").eq("conversation_type", "all")
    : supabase.from("crew_chat_messages").select("id,conversation_type,sender_id,recipient_id,body,created_at,edited_at,mentions,attachments,reply_to_id").eq("conversation_type", "direct").or(`and(sender_id.eq.${context.user.id},recipient_id.eq.${recipientId}),and(sender_id.eq.${recipientId},recipient_id.eq.${context.user.id})`);
  const [memberResult, messageResult] = await Promise.all([
    supabase.rpc("list_crew_chat_members"),
    messageQuery.order("created_at", { ascending: false }).limit(200),
  ]);
  if (memberResult.error) return messageError(memberResult.error.message, 503);
  if (messageResult.error) return messageError(messageResult.error.message, 503);
  const members: ChatMember[] = (memberResult.data ?? []).map((profile: { id: string; full_name: string; avatar_url: string | null; role: string; job_title: string | null }) => ({ id: profile.id, fullName: profile.full_name, avatarUrl: profile.avatar_url ?? undefined, role: profile.role as Profile["role"], jobTitle: profile.job_title ?? undefined }));
  const rawMessages = messageResult.data ?? [];
  const replyIds = [...new Set(rawMessages.map((message) => message.reply_to_id).filter((id): id is string => Boolean(id)))];
  const replyRows = replyIds.length ? await supabase.from("crew_chat_messages").select("id,sender_id,body").in("id", replyIds) : { data: [], error: null };
  if (replyRows.error) return messageError(replyRows.error.message, 503);
  const memberNames = new Map(members.map((member) => [member.id, member.fullName]));
  const replies = new Map((replyRows.data ?? []).map((message) => [message.id, { id: message.id, senderId: message.sender_id, senderName: memberNames.get(message.sender_id) ?? "Team member", body: message.body }]));
  const incomingIds = rawMessages.filter((message) => message.sender_id !== context.user.id).map((message) => message.id);
  if (incomingIds.length) {
    const { error } = await supabase.rpc("mark_crew_chat_messages_read", { p_message_ids: incomingIds });
    if (error) return messageError(error.message, 503);
  }
  const ownMessageIds = rawMessages.filter((message) => message.sender_id === context.user.id).map((message) => message.id);
  const [receiptResult, unreadResult] = await Promise.all([
    ownMessageIds.length ? supabase.from("crew_chat_message_receipts").select("message_id,user_id,read_at").in("message_id", ownMessageIds) : Promise.resolve({ data: [], error: null }),
    supabase.rpc("get_crew_chat_unread_counts"),
  ]);
  if (receiptResult.error) return messageError(receiptResult.error.message, 503);
  if (unreadResult.error) return messageError(unreadResult.error.message, 503);
  const receiptsByMessage = new Map<string, ChatReadReceipt[]>();
  for (const receipt of receiptResult.data ?? []) {
    const current = receiptsByMessage.get(receipt.message_id) ?? [];
    current.push({ userId: receipt.user_id, readAt: receipt.read_at });
    receiptsByMessage.set(receipt.message_id, current);
  }
  const counts = mapUnreadCounts(unreadResult.data);
  for (const member of members) member.unreadCount = counts.unreadByMember[member.id] ?? 0;
  const messages: ChatMessage[] = await Promise.all(rawMessages.map(async (message) => {
    const attachments = await Promise.all((Array.isArray(message.attachments) ? message.attachments : []).map(async (attachment: ChatAttachment) => {
      if (attachment.path.startsWith("data:")) return { ...attachment, url: attachment.path };
      const { data } = await supabase.storage.from("crew-media").createSignedUrl(attachment.path, 60 * 60);
      return { ...attachment, url: data?.signedUrl };
    }));
    return mapMessage(message, receiptsByMessage.get(message.id) ?? [], attachments, message.reply_to_id ? replies.get(message.reply_to_id) : undefined);
  }));
  messages.reverse();
  return NextResponse.json({ members, messages, ...counts });
}

export async function POST(request: Request) {
  const context = await getSessionContext();
  if (!context) return messageError("Sign in to use crew chat.", 401);
  let input: unknown;
  try { input = await request.json(); }
  catch { return messageError("Enter a message to send."); }

  const action = z.object({ action: z.string() }).safeParse(input);
  if (action.success && action.data.action === "mark_read") {
    const parsedRead = markReadSchema.safeParse(input);
    if (!parsedRead.success) return messageError(parsedRead.error.issues.map((issue) => issue.message).join(" "));
    if (context.mode === "demo") {
      await updateDemoStore((data) => {
        const ids = new Set(parsedRead.data.messageIds);
        for (const message of data.chatMessages ?? []) {
          if (!ids.has(message.id) || message.senderId === context.user.id) continue;
          message.readBy ??= [];
          if (!message.readBy.some((receipt) => receipt.userId === context.user.id)) message.readBy.push({ userId: context.user.id, readAt: new Date().toISOString() });
        }
      });
      return NextResponse.json({ ok: true });
    }
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("mark_crew_chat_messages_read", { p_message_ids: parsedRead.data.messageIds });
    if (error) return messageError(error.message, 503);
    return NextResponse.json({ ok: true, marked: data ?? 0 });
  }

  if (action.success && (action.data.action === "subscribe" || action.data.action === "unsubscribe")) {
    const parsedSubscription = subscriptionSchema.safeParse(input);
    if (!parsedSubscription.success) return messageError(parsedSubscription.error.issues.map((issue) => issue.message).join(" "));
    if (context.mode !== "supabase") return messageError("Device notifications need a connected team account.", 409);
    const values = parsedSubscription.data;
    if (new URL(values.endpoint).protocol !== "https:") return messageError("Use a secure device notification connection.");
    const supabase = await createSupabaseServerClient();
    if (values.action === "unsubscribe") {
      const { error } = await supabase.from("crew_chat_push_subscriptions").delete().eq("user_id", context.user.id).eq("endpoint", values.endpoint);
      if (error) return messageError(error.message, 503);
      return NextResponse.json({ ok: true, enabled: false });
    }
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return messageError("Device notifications are not configured yet.", 503);
    if (!values.p256dh || !values.auth) return messageError("The browser did not provide a valid notification subscription.");
    const { error } = await supabase.from("crew_chat_push_subscriptions").upsert({ user_id: context.user.id, endpoint: values.endpoint, p256dh: values.p256dh, auth: values.auth, updated_at: new Date().toISOString() }, { onConflict: "user_id,endpoint" });
    if (error) return messageError(error.message, 503);
    return NextResponse.json({ ok: true, enabled: true });
  }

  const parsedEdit = z.object({ action: z.literal("edit") }).safeParse(input);
  if (parsedEdit.success) {
    const edit = editSchema.safeParse(input);
    if (!edit.success) return messageError(edit.error.issues.map((issue) => issue.message).join(" "));
    if (context.mode === "demo") {
      try {
        const updated = await updateDemoStore((data) => {
          const message = data.chatMessages?.find((row) => row.id === edit.data.messageId && row.senderId === context.user.id);
          if (!message) throw new Error("You can only edit your own messages.");
          const members = data.profiles.filter((profile) => profile.active !== false && profile.id !== context.user.id);
          const validationError = validateMentions(edit.data.body, edit.data.mentionIds, members, message.conversationType, message.recipientId);
          if (validationError) throw new Error(validationError);
          message.body = edit.data.body;
          message.mentions = edit.data.mentionIds;
          message.editedAt = new Date().toISOString();
          return message;
        });
        return NextResponse.json({ message: updated });
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : "Message could not be updated.";
        return messageError(detail, detail === "You can only edit your own messages." ? 403 : 400);
      }
    }
    const supabase = await createSupabaseServerClient();
    const { data: memberRows, error: memberError } = await supabase.rpc("list_crew_chat_members");
    if (memberError) return messageError(memberError.message, 503);
    const members: ChatMember[] = (memberRows ?? []).map((profile: { id: string; full_name: string; avatar_url: string | null; role: string; job_title: string | null }) => ({ id: profile.id, fullName: profile.full_name, avatarUrl: profile.avatar_url ?? undefined, role: profile.role as Profile["role"], jobTitle: profile.job_title ?? undefined }));
    const { data: existing, error: existingError } = await supabase.from("crew_chat_messages").select("id,conversation_type,recipient_id").eq("id", edit.data.messageId).eq("sender_id", context.user.id).maybeSingle();
    if (existingError) return messageError(existingError.message, 503);
    if (!existing) return messageError("You can only edit your own messages.", 403);
    const validationError = validateMentions(edit.data.body, edit.data.mentionIds, members, existing.conversation_type, existing.recipient_id ?? undefined);
    if (validationError) return messageError(validationError);
    const editedAt = new Date().toISOString();
    const { data: updated, error } = await supabase.from("crew_chat_messages").update({ body: edit.data.body, mentions: edit.data.mentionIds, edited_at: editedAt }).eq("id", edit.data.messageId).eq("sender_id", context.user.id).select("id,conversation_type,sender_id,recipient_id,body,created_at,edited_at,mentions,attachments").single();
    if (error) return messageError(error.message, 503);
    await notifyMentions(supabase, updated.id, edit.data.mentionIds, context.user.fullName);
    return NextResponse.json({ message: mapMessage(updated) });
  }

  const parsed = messageSchema.safeParse(input);
  if (!parsed.success) return messageError(parsed.error.issues.map((issue) => issue.message).join(" "));
  const values = parsed.data;
  if (context.mode === "demo") {
    if (values.attachments.some((attachment) => !attachment.path.startsWith("data:") || !attachment.path.startsWith(`data:${attachment.mimeType};`))) return messageError("Local file attachments must be uploaded from this device.");
    if (values.attachments.reduce((total, attachment) => total + attachment.size, 0) > 20 * 1024 * 1024) return messageError("In local account mode, keep the total attachments under 20 MB.");
  } else if (values.attachments.some((attachment) => !attachment.path.startsWith(`${context.user.id}/chat/`))) {
    return messageError("Upload chat files from your own account before sending.");
  }

  if (context.mode === "demo") {
    const result = await updateDemoStore((data) => {
      data.chatMessages ??= [];
      const recipient = values.conversationType === "direct" ? data.profiles.find((profile) => profile.id === values.recipientId && profile.active !== false) : undefined;
      if (values.conversationType === "direct" && (!recipient || recipient.id === context.user.id)) throw new Error("Choose another active team member.");
      const members = data.profiles.filter((profile) => profile.active !== false && profile.id !== context.user.id);
      const validationError = validateMentions(values.body, values.mentionIds, members, values.conversationType, recipient?.id);
      if (validationError) throw new Error(validationError);
      const reply = values.replyToId ? data.chatMessages.find((item) => item.id === values.replyToId && item.conversationType === values.conversationType && (values.conversationType === "all" || ((item.senderId === context.user.id && item.recipientId === recipient?.id) || (item.senderId === recipient?.id && item.recipientId === context.user.id)))) : undefined;
      if (values.replyToId && !reply) throw new Error("Choose a message in this conversation to reply to.");
      const replySender = reply && data.profiles.find((profile) => profile.id === reply.senderId);
      const message: ChatMessage = { id: crypto.randomUUID(), conversationType: values.conversationType, senderId: context.user.id, recipientId: recipient?.id, body: values.body, createdAt: new Date().toISOString(), mentions: values.mentionIds, attachments: values.attachments.map((attachment) => ({ ...attachment, url: attachment.path })), replyToId: values.replyToId, replyTo: reply && replySender ? { id: reply.id, senderId: reply.senderId, senderName: replySender.fullName, body: reply.body } : undefined };
      data.chatMessages.push(message);
      for (const mentionedId of values.mentionIds) {
        data.notifications.push({ id: crypto.randomUUID(), userId: mentionedId, senderId: context.user.id, title: "You were mentioned in crew chat", detail: `${context.user.fullName} mentioned you in crew chat.`, date: message.createdAt, read: false, href: "chat" });
      }
      return message;
    });
    return NextResponse.json({ message: result });
  }

  const supabase = await createSupabaseServerClient();
  let recipientId: string | null = null;
  const { data: members, error: memberError } = await supabase.rpc("list_crew_chat_members");
  if (memberError) return messageError(memberError.message, 503);
  const chatMembers: ChatMember[] = (members ?? []).map((profile: { id: string; full_name: string; avatar_url: string | null; role: string; job_title: string | null }) => ({ id: profile.id, fullName: profile.full_name, avatarUrl: profile.avatar_url ?? undefined, role: profile.role as Profile["role"], jobTitle: profile.job_title ?? undefined }));
  if (values.conversationType === "direct") {
    if (!z.string().uuid().safeParse(values.recipientId).success || values.recipientId === context.user.id) return messageError("Choose another active team member.");
    if (!chatMembers.some((member) => member.id === values.recipientId)) return messageError("Choose an active team member.", 403);
    recipientId = values.recipientId!;
  }
  const validationError = validateMentions(values.body, values.mentionIds, chatMembers, values.conversationType, recipientId ?? undefined);
  if (validationError) return messageError(validationError);
  let replyPreview: ChatMessage["replyTo"];
  if (values.replyToId) {
    const { data: parent, error: parentError } = await supabase.from("crew_chat_messages").select("id,conversation_type,sender_id,recipient_id,body").eq("id", values.replyToId).maybeSingle();
    if (parentError) return messageError(parentError.message, 503);
    const sameConversation = parent && parent.conversation_type === values.conversationType && (values.conversationType === "all"
      ? parent.recipient_id === null
      : ((parent.sender_id === context.user.id && parent.recipient_id === recipientId) || (parent.sender_id === recipientId && parent.recipient_id === context.user.id)));
    if (!sameConversation || !parent) return messageError("Choose a message in this conversation to reply to.");
    const parentSender = chatMembers.find((member) => member.id === parent.sender_id) ?? (parent.sender_id === context.user.id ? context.user : undefined);
    replyPreview = { id: parent.id, senderId: parent.sender_id, senderName: parentSender?.fullName ?? "Team member", body: parent.body };
  }
  const storedAttachments = values.attachments.map(({ path, name, mimeType, size }) => ({ path, name, mimeType, size }));
  const { data: inserted, error } = await supabase.from("crew_chat_messages").insert({ conversation_type: values.conversationType, sender_id: context.user.id, recipient_id: recipientId, body: values.body, mentions: values.mentionIds, attachments: storedAttachments, reply_to_id: values.replyToId ?? null }).select("id,conversation_type,sender_id,recipient_id,body,created_at,edited_at,mentions,attachments,reply_to_id").single();
  if (error) return messageError(error.message, 503);
  await notifyMentions(supabase, inserted.id, values.mentionIds, context.user.fullName);
  const attachments: ChatAttachment[] = await Promise.all((inserted.attachments as ChatAttachment[]).map(async (attachment) => {
    const { data } = await supabase.storage.from("crew-media").createSignedUrl(attachment.path, 60 * 60);
    return { ...attachment, url: data?.signedUrl };
  }));
  return NextResponse.json({ message: mapMessage(inserted, [], attachments, replyPreview) });
}

export async function PATCH(request: Request) {
  let input: unknown;
  try { input = await request.json(); }
  catch { return messageError("Enter the corrected message."); }
  return POST(new Request(request.url, { method: "POST", headers: request.headers, body: JSON.stringify({ ...(input as object), action: "edit" }) }));
}
