begin;

-- Keep the original chat policies as the single policy per operation while
-- extending their predicates to cover group conversations. This avoids
-- permissive-policy OR combinations and keeps group access membership-scoped.
drop policy if exists crew_chat_messages_select_group_members on public.crew_chat_messages;
drop policy if exists crew_chat_messages_select_participants on public.crew_chat_messages;
create policy crew_chat_messages_select_participants on public.crew_chat_messages
  for select to authenticated
  using (
    public.is_active_chat_member((select auth.uid()))
    and (
      conversation_type = 'all'
      or (conversation_type = 'direct' and (
        sender_id = (select auth.uid()) or recipient_id = (select auth.uid())
      ))
      or (conversation_type = 'group' and public.is_crew_chat_group_member(group_id))
    )
  );

drop policy if exists crew_chat_messages_insert_group_members on public.crew_chat_messages;
drop policy if exists crew_chat_messages_insert_sender on public.crew_chat_messages;
create policy crew_chat_messages_insert_sender on public.crew_chat_messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and jsonb_typeof(attachments) = 'array'
    and not exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(attachments) = 'array' then attachments else '[]'::jsonb end
      ) as attachment
      where coalesce(attachment->>'path', '') = ''
        or split_part(attachment->>'path', '/', 1) <> (select auth.uid())::text
        or split_part(attachment->>'path', '/', 2) <> 'chat'
    )
    and (
      (conversation_type = 'all' and recipient_id is null)
      or (conversation_type = 'direct'
        and recipient_id is not null
        and recipient_id <> (select auth.uid())
        and public.is_active_chat_member(recipient_id))
      or (conversation_type = 'group'
        and recipient_id is null
        and group_id is not null
        and public.is_crew_chat_group_member(group_id))
    )
    and (
      reply_to_id is null
      or exists (
        select 1 from public.crew_chat_messages parent
        where parent.id = public.crew_chat_messages.reply_to_id
          and (
            (conversation_type = 'all'
              and parent.conversation_type = 'all')
            or (conversation_type = 'direct'
              and parent.conversation_type = 'direct'
              and ((parent.sender_id = public.crew_chat_messages.sender_id
                    and parent.recipient_id = public.crew_chat_messages.recipient_id)
                or (parent.sender_id = public.crew_chat_messages.recipient_id
                    and parent.recipient_id = public.crew_chat_messages.sender_id)))
            or (conversation_type = 'group'
              and parent.conversation_type = 'group'
              and parent.group_id = public.crew_chat_messages.group_id
              and public.is_crew_chat_group_member(public.crew_chat_messages.group_id))
          )
      )
    )
  );

-- Reactions. These optional tables exist in the connected installation.
drop policy if exists crew_chat_reactions_select_group_members on public.crew_chat_message_reactions;
drop policy if exists crew_chat_reactions_select_participants on public.crew_chat_message_reactions;
create policy crew_chat_reactions_select_participants on public.crew_chat_message_reactions
  for select to authenticated
  using (
    public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = message_id
        and (
          message.conversation_type = 'all'
          or (message.conversation_type = 'direct' and (
            message.sender_id = (select auth.uid()) or message.recipient_id = (select auth.uid())
          ))
          or (message.conversation_type = 'group'
            and public.is_crew_chat_group_member(message.group_id))
        )
    )
  );

drop policy if exists crew_chat_reactions_insert_group_members on public.crew_chat_message_reactions;
drop policy if exists crew_chat_reactions_insert_own on public.crew_chat_message_reactions;
create policy crew_chat_reactions_insert_own on public.crew_chat_message_reactions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = message_id
        and (
          message.conversation_type = 'all'
          or (message.conversation_type = 'direct' and (
            message.sender_id = (select auth.uid()) or message.recipient_id = (select auth.uid())
          ))
          or (message.conversation_type = 'group'
            and public.is_crew_chat_group_member(message.group_id))
        )
    )
  );

drop policy if exists crew_chat_reactions_update_group_members on public.crew_chat_message_reactions;
drop policy if exists crew_chat_reactions_update_own on public.crew_chat_message_reactions;
create policy crew_chat_reactions_update_own on public.crew_chat_message_reactions
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = message_id
        and (
          message.conversation_type = 'all'
          or (message.conversation_type = 'direct' and (
            message.sender_id = (select auth.uid()) or message.recipient_id = (select auth.uid())
          ))
          or (message.conversation_type = 'group'
            and public.is_crew_chat_group_member(message.group_id))
        )
    )
  )
  with check (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = message_id
        and (
          message.conversation_type = 'all'
          or (message.conversation_type = 'direct' and (
            message.sender_id = (select auth.uid()) or message.recipient_id = (select auth.uid())
          ))
          or (message.conversation_type = 'group'
            and public.is_crew_chat_group_member(message.group_id))
        )
    )
  );

drop policy if exists crew_chat_reactions_delete_group_members on public.crew_chat_message_reactions;
drop policy if exists crew_chat_reactions_delete_own on public.crew_chat_message_reactions;
create policy crew_chat_reactions_delete_own on public.crew_chat_message_reactions
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_messages message
      where message.id = message_id
        and (
          message.conversation_type = 'all'
          or (message.conversation_type = 'direct' and (
            message.sender_id = (select auth.uid()) or message.recipient_id = (select auth.uid())
          ))
          or (message.conversation_type = 'group'
            and public.is_crew_chat_group_member(message.group_id))
        )
    )
  );

-- Receipt rows remain private to their reader and the sender. Group receipts
-- additionally require current group membership, including the sender view.
do $$ begin
  if to_regclass('public.crew_chat_message_receipts') is not null then
    execute 'drop policy if exists crew_chat_receipts_group_select on public.crew_chat_message_receipts';
    execute 'drop policy if exists crew_chat_receipts_select_related on public.crew_chat_message_receipts';
    execute $policy$
      create policy crew_chat_receipts_select_related on public.crew_chat_message_receipts
      for select to authenticated using (
        (user_id = auth.uid() and exists (
          select 1 from public.crew_chat_messages message
          where message.id = message_id
            and (message.conversation_type <> 'group'
              or public.is_crew_chat_group_member(message.group_id))
        ))
        or exists (
          select 1 from public.crew_chat_messages message
          where message.id = message_id and message.sender_id = auth.uid()
            and (message.conversation_type <> 'group'
              or public.is_crew_chat_group_member(message.group_id))
        )
      )
    $policy$;

    execute 'drop policy if exists crew_chat_receipts_group_insert on public.crew_chat_message_receipts';
    execute 'drop policy if exists crew_chat_receipts_insert_own_incoming on public.crew_chat_message_receipts';
    execute $policy$
      create policy crew_chat_receipts_insert_own_incoming on public.crew_chat_message_receipts
      for insert to authenticated with check (
        user_id = auth.uid() and exists (
          select 1 from public.crew_chat_messages message
          where message.id = message_id and message.sender_id <> auth.uid()
            and (
              message.conversation_type = 'all'
              or (message.conversation_type = 'direct' and message.recipient_id = auth.uid())
              or (message.conversation_type = 'group'
                and public.is_crew_chat_group_member(message.group_id))
            )
        )
      )
    $policy$;
  end if;

  if to_regclass('public.crew_chat_mentions') is not null then
    execute 'drop policy if exists crew_chat_mentions_insert_group_members on public.crew_chat_mentions';
    execute 'drop policy if exists crew_chat_mentions_insert_named_chat_member on public.crew_chat_mentions';
    execute $policy$
      create policy crew_chat_mentions_insert_named_chat_member on public.crew_chat_mentions
      for insert to authenticated with check (
        user_id <> auth.uid() and exists (
          select 1 from public.crew_chat_messages message
          where message.id = message_id and message.sender_id = auth.uid()
            and (
              (message.conversation_type = 'all')
              or (message.conversation_type = 'direct' and message.recipient_id = user_id)
              or (message.conversation_type = 'group'
                and public.is_crew_chat_group_member(message.group_id)
                and exists (
                  select 1 from public.crew_chat_group_members member
                  where member.group_id = message.group_id and member.user_id = user_id
                ))
            )
            and exists (
              select 1 from public.list_crew_chat_members() person
              where person.id = user_id and position('@' || person.full_name in message.body) > 0
            )
        )
      )
    $policy$;
  end if;
end $$;

commit;
