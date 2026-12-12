begin;

create table public.crew_chat_message_reactions (
  message_id uuid not null references public.crew_chat_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('👍', '❤️', '😂', '🎉', '🙏', '👀')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

alter table public.crew_chat_message_reactions enable row level security;
grant select, insert, update, delete on public.crew_chat_message_reactions to authenticated;

create policy crew_chat_reactions_select_participants on public.crew_chat_message_reactions
  for select to authenticated
  using (
    public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = public.crew_chat_message_reactions.message_id
        and (message.conversation_type = 'all'
          or message.sender_id = (select auth.uid())
          or message.recipient_id = (select auth.uid()))
    )
  );

create policy crew_chat_reactions_insert_own on public.crew_chat_message_reactions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = public.crew_chat_message_reactions.message_id
        and (message.conversation_type = 'all'
          or message.sender_id = (select auth.uid())
          or message.recipient_id = (select auth.uid()))
    )
  );

create policy crew_chat_reactions_update_own on public.crew_chat_message_reactions
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = public.crew_chat_message_reactions.message_id
        and (message.conversation_type = 'all'
          or message.sender_id = (select auth.uid())
          or message.recipient_id = (select auth.uid()))
    )
  )
  with check (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = public.crew_chat_message_reactions.message_id
        and (message.conversation_type = 'all'
          or message.sender_id = (select auth.uid())
          or message.recipient_id = (select auth.uid()))
    )
  );

create policy crew_chat_reactions_delete_own on public.crew_chat_message_reactions
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = public.crew_chat_message_reactions.message_id
        and (message.conversation_type = 'all'
          or message.sender_id = (select auth.uid())
          or message.recipient_id = (select auth.uid()))
    )
  );

commit;
