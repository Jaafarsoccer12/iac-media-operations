alter table public.profiles
  add column if not exists phone_number text not null default '';

create or replace function public.list_crew_profile_cards()
returns table(
  id uuid,
  full_name text,
  email text,
  phone_number text,
  username text,
  avatar_url text,
  role text,
  access_roles text[],
  job_title text,
  qualification_status text,
  active boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select
    p.id,
    p.full_name,
    coalesce(u.email, ''),
    p.phone_number,
    p.username,
    p.avatar_url,
    p.role::text,
    coalesce(p.access_roles::text[], array[p.role::text]),
    p.job_title,
    p.qualification_status,
    p.active
  from public.profiles p
  left join auth.users u on u.id = p.id
  where public.is_active_chat_member(auth.uid())
    and p.active
  order by p.full_name;
$$;

revoke all on function public.list_crew_profile_cards() from public, anon;
grant execute on function public.list_crew_profile_cards() to authenticated;

grant delete on public.notifications to authenticated;
drop policy if exists notifications_delete_read_sent_manager on public.notifications;
create policy notifications_delete_read_sent_manager on public.notifications
  for delete to authenticated
  using (
    (select public.is_manager())
    and sender_id = (select auth.uid())
    and user_id <> (select auth.uid())
    and read_at is not null
  );
