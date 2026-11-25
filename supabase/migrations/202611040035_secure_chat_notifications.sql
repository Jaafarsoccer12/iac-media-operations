drop function if exists public.mark_crew_chat_messages_read(uuid[]);
create function public.mark_crew_chat_messages_read(p_message_ids uuid[])
returns integer
language plpgsql
set search_path = public, pg_temp as $$
declare v_count integer;
begin
  if auth.uid() is null or not public.is_active_chat_member(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  insert into public.crew_chat_message_receipts(message_id, user_id)
  select m.id, auth.uid()
  from public.crew_chat_messages m
  where m.id = any(coalesce(p_message_ids, '{}'::uuid[]))
    and m.sender_id <> auth.uid()
    and (m.conversation_type = 'all' or m.recipient_id = auth.uid())
  on conflict (message_id, user_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.mark_crew_chat_messages_read(uuid[]) from public, anon;
grant execute on function public.mark_crew_chat_messages_read(uuid[]) to authenticated;

drop function if exists public.get_crew_chat_unread_counts();
create function public.get_crew_chat_unread_counts()
returns table(conversation_type text, other_user_id uuid, unread_count bigint)
language plpgsql stable
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.is_active_chat_member(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
    select 'all'::text, null::uuid, count(*)
      from public.crew_chat_messages m
      where m.conversation_type = 'all' and m.sender_id <> auth.uid()
        and not exists (select 1 from public.crew_chat_message_receipts r where r.message_id = m.id and r.user_id = auth.uid())
    union all
    select 'direct'::text, m.sender_id, count(*)
      from public.crew_chat_messages m
      where m.conversation_type = 'direct' and m.recipient_id = auth.uid() and m.sender_id <> auth.uid()
        and not exists (select 1 from public.crew_chat_message_receipts r where r.message_id = m.id and r.user_id = auth.uid())
      group by m.sender_id;
end;
$$;
revoke all on function public.get_crew_chat_unread_counts() from public, anon;
grant execute on function public.get_crew_chat_unread_counts() to authenticated;

drop policy if exists crew_chat_receipts_select_message_sender on public.crew_chat_message_receipts;
create policy crew_chat_receipts_select_related
  on public.crew_chat_message_receipts for select to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.crew_chat_messages m where m.id = message_id and m.sender_id = auth.uid())
  );
grant insert on public.crew_chat_message_receipts to authenticated;
create policy crew_chat_receipts_insert_own_incoming
  on public.crew_chat_message_receipts for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.crew_chat_messages m
      where m.id = message_id and m.sender_id <> auth.uid()
        and (m.conversation_type = 'all' or m.recipient_id = auth.uid())
    )
  );

drop function if exists public.notify_crew_chat_mentions(uuid, uuid[]);
grant select, insert on public.crew_chat_mentions to authenticated;
create index if not exists crew_chat_mentions_user_idx
  on public.crew_chat_mentions(user_id, created_at desc);
create policy crew_chat_mentions_select_related
  on public.crew_chat_mentions for select to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.crew_chat_messages m where m.id = message_id and m.sender_id = auth.uid())
  );
create policy crew_chat_mentions_insert_named_chat_member
  on public.crew_chat_mentions for insert to authenticated
  with check (
    user_id <> auth.uid()
    and exists (
      select 1 from public.crew_chat_messages m
      where m.id = message_id and m.sender_id = auth.uid()
        and (m.conversation_type = 'all' or m.recipient_id = user_id)
        and exists (
          select 1 from public.list_crew_chat_members() p
          where p.id = user_id and position('@' || p.full_name in m.body) > 0
        )
    )
  );

create or replace function public.create_crew_chat_mention_notification()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off as $$
declare v_sender_id uuid; v_sender_name text;
begin
  select m.sender_id, p.full_name into v_sender_id, v_sender_name
  from public.crew_chat_messages m join public.profiles p on p.id = m.sender_id
  where m.id = new.message_id;
  if v_sender_id is not null then
    insert into public.notifications(user_id, sender_id, title, body, href)
    values (new.user_id, v_sender_id, 'You were mentioned in crew chat', coalesce(v_sender_name, 'A crew member') || ' mentioned you in crew chat.', 'chat');
  end if;
  return new;
end;
$$;
revoke all on function public.create_crew_chat_mention_notification() from public, anon, authenticated;
drop trigger if exists crew_chat_mention_notification on public.crew_chat_mentions;
create trigger crew_chat_mention_notification
  after insert on public.crew_chat_mentions
  for each row execute function public.create_crew_chat_mention_notification();
