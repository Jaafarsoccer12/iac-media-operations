begin;

-- Allow senders to correct message text without changing its sender,
-- conversation, recipient, timestamp, reply target, or attachments.
grant update (body, edited_at, mentions) on public.crew_chat_messages to authenticated;

create policy crew_chat_messages_update_sender_content on public.crew_chat_messages
  for update to authenticated
  using (
    sender_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
  )
  with check (
    sender_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
  );

commit;
