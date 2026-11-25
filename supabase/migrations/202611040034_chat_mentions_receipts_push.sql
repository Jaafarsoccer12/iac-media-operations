alter table public.crew_chat_messages
  add column if not exists edited_at timestamptz,
  add column if not exists mentions uuid[] not null default '{}'::uuid[];

create table if not exists public.crew_chat_message_receipts (
  message_id uuid not null references public.crew_chat_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists crew_chat_receipts_user_idx
  on public.crew_chat_message_receipts(user_id, read_at desc);

alter table public.crew_chat_message_receipts enable row level security;
grant select on public.crew_chat_message_receipts to authenticated;
revoke insert, update, delete on public.crew_chat_message_receipts from authenticated, anon;

create policy crew_chat_receipts_select_message_sender
  on public.crew_chat_message_receipts for select to authenticated
  using (exists (
    select 1 from public.crew_chat_messages m
    where m.id = message_id and m.sender_id = auth.uid()
  ));

create table if not exists public.crew_chat_mentions (
  message_id uuid not null references public.crew_chat_messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table public.crew_chat_mentions enable row level security;
revoke all on public.crew_chat_mentions from public, anon, authenticated;

create table if not exists public.crew_chat_push_subscriptions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null check (length(endpoint) between 1 and 2048),
  p256dh text not null check (length(p256dh) between 20 and 200),
  auth text not null check (length(auth) between 10 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);
create index if not exists crew_chat_push_subscriptions_user_idx
  on public.crew_chat_push_subscriptions(user_id);
alter table public.crew_chat_push_subscriptions enable row level security;
grant select, insert, update, delete on public.crew_chat_push_subscriptions to authenticated;
create policy crew_chat_push_subscriptions_own
  on public.crew_chat_push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant update(body, edited_at, mentions) on public.crew_chat_messages to authenticated;
create policy crew_chat_messages_update_sender
  on public.crew_chat_messages for update to authenticated
  using (sender_id = auth.uid() and public.is_active_chat_member(auth.uid()))
  with check (sender_id = auth.uid() and public.is_active_chat_member(auth.uid()));

create or replace function public.mark_crew_chat_messages_read(p_message_ids uuid[])
returns integer
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off as $$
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

create or replace function public.get_crew_chat_unread_counts()
returns table(conversation_type text, other_user_id uuid, unread_count bigint)
language plpgsql stable security definer
set search_path = public, pg_temp
set row_security = off as $$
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

create or replace function public.notify_crew_chat_mentions(p_message_id uuid, p_mentioned_user_ids uuid[])
returns table(user_id uuid)
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off as $$
declare v_message public.crew_chat_messages%rowtype; v_sender_name text;
begin
  if auth.uid() is null or not public.is_active_chat_member(auth.uid()) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_message from public.crew_chat_messages where id = p_message_id and sender_id = auth.uid();
  if not found then raise exception 'Message not found or not yours' using errcode = '42501'; end if;
  select full_name into v_sender_name from public.profiles where id = auth.uid();
  return query
  with valid_mentions as (
    select distinct p.id as mentioned_user_id
    from public.profiles p
    where p.id = any(coalesce(p_mentioned_user_ids, '{}'::uuid[]))
      and p.active and p.id <> auth.uid()
      and position('@' || p.full_name in v_message.body) > 0
      and (v_message.conversation_type = 'all' or p.id = v_message.recipient_id)
  ), inserted_mentions as (
    insert into public.crew_chat_mentions(message_id, user_id)
    select v_message.id, valid.mentioned_user_id from valid_mentions valid
    on conflict (message_id, user_id) do nothing
    returning crew_chat_mentions.user_id
  ), inserted_notifications as (
    insert into public.notifications(user_id, sender_id, title, body, href)
    select mentions.user_id, auth.uid(), 'You were mentioned in crew chat',
      coalesce(v_sender_name, 'A crew member') || ' mentioned you in crew chat.', 'chat'
    from inserted_mentions mentions
    returning notifications.user_id
  )
  select notices.user_id from inserted_notifications notices;
end;
$$;
revoke all on function public.notify_crew_chat_mentions(uuid, uuid[]) from public, anon;
grant execute on function public.notify_crew_chat_mentions(uuid, uuid[]) to authenticated;
