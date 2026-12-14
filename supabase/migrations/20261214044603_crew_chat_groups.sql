begin;

create table if not exists public.crew_chat_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 60),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.crew_chat_group_members (
  group_id uuid not null references public.crew_chat_groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_by uuid references public.profiles(id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists crew_chat_group_members_user_idx
  on public.crew_chat_group_members(user_id, group_id);

alter table public.crew_chat_groups enable row level security;
alter table public.crew_chat_group_members enable row level security;
grant select on public.crew_chat_groups, public.crew_chat_group_members to authenticated;
revoke insert, update, delete on public.crew_chat_groups, public.crew_chat_group_members from anon, authenticated;

create or replace function public.is_crew_chat_group_member(p_group_id uuid)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select public.is_active_chat_member((select auth.uid()))
    and exists (
      select 1 from public.crew_chat_group_members gm
      where gm.group_id = p_group_id and gm.user_id = (select auth.uid())
    );
$$;

revoke all on function public.is_crew_chat_group_member(uuid) from public, anon;
grant execute on function public.is_crew_chat_group_member(uuid) to authenticated;

drop policy if exists crew_chat_groups_select_member on public.crew_chat_groups;
create policy crew_chat_groups_select_member on public.crew_chat_groups
  for select to authenticated
  using (public.is_crew_chat_group_member(id));

drop policy if exists crew_chat_group_members_select_member on public.crew_chat_group_members;
create policy crew_chat_group_members_select_member on public.crew_chat_group_members
  for select to authenticated
  using (public.is_crew_chat_group_member(group_id));

create or replace function public.create_crew_chat_group(p_name text, p_member_ids uuid[])
returns uuid
language plpgsql security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_owner uuid := auth.uid();
  v_group_id uuid;
  v_member_ids uuid[];
  v_active_count integer;
begin
  if not public.is_active_chat_member(v_owner) then
    raise exception 'An active crew account is required to create a group' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_name, ''))) not between 2 and 60 then
    raise exception 'Group names must be 2 to 60 characters' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct candidate order by candidate), '{}'::uuid[])
    into v_member_ids
    from unnest(coalesce(p_member_ids, '{}'::uuid[])) as requested(candidate)
    where candidate is not null and candidate <> v_owner;

  if cardinality(v_member_ids) < 2 or cardinality(v_member_ids) > 30 then
    raise exception 'Choose between 2 and 30 other crew members' using errcode = '22023';
  end if;
  select count(*) into v_active_count
    from public.profiles p where p.id = any(v_member_ids) and p.active;
  if v_active_count <> cardinality(v_member_ids) then
    raise exception 'Choose active crew members only' using errcode = '22023';
  end if;

  insert into public.crew_chat_groups(name, created_by)
    values (trim(p_name), v_owner) returning id into v_group_id;
  insert into public.crew_chat_group_members(group_id, user_id, added_by)
    values (v_group_id, v_owner, v_owner);
  insert into public.crew_chat_group_members(group_id, user_id, added_by)
    select v_group_id, member_id, v_owner from unnest(v_member_ids) as selected(member_id);
  return v_group_id;
end;
$$;

revoke all on function public.create_crew_chat_group(text, uuid[]) from public, anon;
grant execute on function public.create_crew_chat_group(text, uuid[]) to authenticated;

alter table public.crew_chat_messages add column if not exists group_id uuid;
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.crew_chat_messages'::regclass
      and conname = 'crew_chat_messages_group_id_fkey'
  ) then
    alter table public.crew_chat_messages
      add constraint crew_chat_messages_group_id_fkey
      foreign key (group_id) references public.crew_chat_groups(id) on delete cascade;
  end if;
end $$;

alter table public.crew_chat_messages drop constraint if exists crew_chat_conversation_participants;
alter table public.crew_chat_messages drop constraint if exists crew_chat_messages_conversation_type_check;
alter table public.crew_chat_messages add constraint crew_chat_messages_conversation_type_check
  check (
    (conversation_type = 'all' and recipient_id is null and group_id is null)
    or (conversation_type = 'direct' and recipient_id is not null and recipient_id <> sender_id and group_id is null)
    or (conversation_type = 'group' and recipient_id is null and group_id is not null)
  );
create index if not exists crew_chat_group_recent_idx
  on public.crew_chat_messages(group_id, created_at desc)
  where conversation_type = 'group';

drop policy if exists crew_chat_messages_select_group_members on public.crew_chat_messages;
create policy crew_chat_messages_select_group_members on public.crew_chat_messages
  for select to authenticated
  using (
    conversation_type = 'group'
    and public.is_active_chat_member((select auth.uid()))
    and public.is_crew_chat_group_member(group_id)
  );

drop policy if exists crew_chat_messages_insert_group_members on public.crew_chat_messages;
create policy crew_chat_messages_insert_group_members on public.crew_chat_messages
  for insert to authenticated
  with check (
    conversation_type = 'group'
    and sender_id = (select auth.uid())
    and recipient_id is null
    and group_id is not null
    and public.is_active_chat_member((select auth.uid()))
    and public.is_crew_chat_group_member(group_id)
    and jsonb_typeof(attachments) = 'array'
    and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(attachments) = 'array' then attachments else '[]'::jsonb end) as attachment
      where coalesce(attachment->>'path', '') = ''
        or split_part(attachment->>'path', '/', 1) <> (select auth.uid())::text
        or split_part(attachment->>'path', '/', 2) <> 'chat'
    )
    and (
      reply_to_id is null
      or exists (
        select 1 from public.crew_chat_messages parent
        where parent.id = public.crew_chat_messages.reply_to_id
          and parent.conversation_type = 'group'
          and parent.group_id = public.crew_chat_messages.group_id
      )
    )
  );

-- Add group-member access alongside the existing all/direct policies.
drop policy if exists crew_chat_reactions_select_group_members on public.crew_chat_message_reactions;
create policy crew_chat_reactions_select_group_members on public.crew_chat_message_reactions
  for select to authenticated using (
    exists (select 1 from public.crew_chat_messages message where message.id = message_id
      and message.conversation_type = 'group' and public.is_crew_chat_group_member(message.group_id))
  );
drop policy if exists crew_chat_reactions_insert_group_members on public.crew_chat_message_reactions;
create policy crew_chat_reactions_insert_group_members on public.crew_chat_message_reactions
  for insert to authenticated with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.crew_chat_messages message where message.id = message_id
        and message.conversation_type = 'group' and public.is_crew_chat_group_member(message.group_id))
  );
drop policy if exists crew_chat_reactions_update_group_members on public.crew_chat_message_reactions;
create policy crew_chat_reactions_update_group_members on public.crew_chat_message_reactions
  for update to authenticated using (
    user_id = (select auth.uid()) and exists (
      select 1 from public.crew_chat_messages message where message.id = message_id
        and message.conversation_type = 'group' and public.is_crew_chat_group_member(message.group_id))
  ) with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.crew_chat_messages message where message.id = message_id
        and message.conversation_type = 'group' and public.is_crew_chat_group_member(message.group_id))
  );
drop policy if exists crew_chat_reactions_delete_group_members on public.crew_chat_message_reactions;
create policy crew_chat_reactions_delete_group_members on public.crew_chat_message_reactions
  for delete to authenticated using (
    user_id = (select auth.uid()) and exists (
      select 1 from public.crew_chat_messages message where message.id = message_id
        and message.conversation_type = 'group' and public.is_crew_chat_group_member(message.group_id))
  );

-- Message receipt and mention tables have existed in connected installs even
-- though older checked-in migrations did not create them. Add narrow policies
-- only when those optional tables are present.
do $$ begin
  if to_regclass('public.crew_chat_message_receipts') is not null then
    execute 'grant select, insert, update on public.crew_chat_message_receipts to authenticated';
    execute 'drop policy if exists crew_chat_receipts_group_select on public.crew_chat_message_receipts';
    execute 'create policy crew_chat_receipts_group_select on public.crew_chat_message_receipts for select to authenticated using (exists (select 1 from public.crew_chat_messages message where message.id = message_id and message.conversation_type = ''group'' and public.is_crew_chat_group_member(message.group_id) and (message.sender_id = (select auth.uid()) or user_id = (select auth.uid()))))';
    execute 'drop policy if exists crew_chat_receipts_group_insert on public.crew_chat_message_receipts';
    execute 'create policy crew_chat_receipts_group_insert on public.crew_chat_message_receipts for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.crew_chat_messages message where message.id = message_id and message.conversation_type = ''group'' and public.is_crew_chat_group_member(message.group_id)))';
    execute 'drop policy if exists crew_chat_receipts_group_update on public.crew_chat_message_receipts';
    execute 'create policy crew_chat_receipts_group_update on public.crew_chat_message_receipts for update to authenticated using (user_id = (select auth.uid()) and exists (select 1 from public.crew_chat_messages message where message.id = message_id and message.conversation_type = ''group'' and public.is_crew_chat_group_member(message.group_id))) with check (user_id = (select auth.uid()) and exists (select 1 from public.crew_chat_messages message where message.id = message_id and message.conversation_type = ''group'' and public.is_crew_chat_group_member(message.group_id)))';
  end if;
  if to_regclass('public.crew_chat_mentions') is not null then
    execute 'drop policy if exists crew_chat_mentions_insert_group_members on public.crew_chat_mentions';
    execute 'create policy crew_chat_mentions_insert_group_members on public.crew_chat_mentions for insert to authenticated with check (user_id <> (select auth.uid()) and exists (select 1 from public.crew_chat_messages message where message.id = message_id and message.sender_id = (select auth.uid()) and message.conversation_type = ''group'' and public.is_crew_chat_group_member(message.group_id) and exists (select 1 from public.crew_chat_group_members member where member.group_id = message.group_id and member.user_id = public.crew_chat_mentions.user_id)))';
  end if;
end $$;

commit;
