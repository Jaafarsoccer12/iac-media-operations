-- Admin-managed media roles. Access roles are aliases for an existing, safe
-- permission preset; administrator and director access remain protected.
alter table public.profiles
  add column if not exists custom_access_roles text[] not null default '{}';

create table if not exists public.app_access_role_definitions (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 2 and 80),
  template_role text not null check (template_role in (
    'Videographer', 'Video Switcher Operator', 'Camera Operator',
    'PTZ Camera Operator', 'Audio Operator', 'Equipment Manager',
    'Video Operator', 'Photography'
  )),
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.role_definitions(name, description) values
  ('Videography', 'Camera coverage, recording, and content workflow.'),
  ('Director', 'Leads the media crew and coordinates production.'),
  ('Equipment Manager', 'Maintains inventory, equipment checkout, and returns.'),
  ('Photography', 'Captures and delivers approved event photography.'),
  ('Video Operator', 'Operates video switching and production workflow.'),
  ('Audio Operator', 'Checks microphones, routing, gain, and audio monitoring.')
on conflict (name) do nothing;

alter table public.app_access_role_definitions enable row level security;
drop policy if exists app_access_role_definitions_select on public.app_access_role_definitions;
create policy app_access_role_definitions_select on public.app_access_role_definitions
  for select to authenticated using (true);
drop policy if exists app_access_role_definitions_admin_write on public.app_access_role_definitions;
create policy app_access_role_definitions_admin_write on public.app_access_role_definitions
  for all to authenticated using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.active
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles)))
  ) with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.active
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles)))
  );

grant select, insert, update on public.app_access_role_definitions to authenticated;
revoke delete on public.app_access_role_definitions from authenticated;

drop policy if exists role_definitions_admin_insert on public.role_definitions;
create policy role_definitions_admin_insert on public.role_definitions
  for insert to authenticated with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.active
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles)))
  );
drop policy if exists role_definitions_admin_update on public.role_definitions;
create policy role_definitions_admin_update on public.role_definitions
  for update to authenticated using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.active
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles)))
  ) with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.active
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles)))
  );
grant insert, update on public.role_definitions to authenticated;

drop policy if exists role_definitions_select on public.role_definitions;
create policy role_definitions_select on public.role_definitions
  for select to authenticated using (true);

create or replace function public.guard_profile_privileges() returns trigger
language plpgsql security definer set search_path=public,pg_temp set row_security=off as $$
declare
  v_actor_is_admin boolean;
  v_actor_is_director boolean;
  v_target_is_admin boolean;
  v_next_is_admin boolean;
begin
  select coalesce(p.role='Administrator' or 'Administrator'=any(p.access_roles),false),
         coalesce(p.role='Director' or 'Director'=any(p.access_roles),false)
    into v_actor_is_admin,v_actor_is_director
    from public.profiles p where p.id=auth.uid() and p.active;
  v_actor_is_admin := coalesce(v_actor_is_admin,false);
  v_actor_is_director := coalesce(v_actor_is_director,false);
  v_target_is_admin := coalesce(old.role='Administrator' or 'Administrator'=any(old.access_roles),false);
  v_next_is_admin := coalesce(new.role='Administrator' or 'Administrator'=any(new.access_roles),false);

  if (new.role is distinct from old.role or new.access_roles is distinct from old.access_roles
      or new.custom_access_roles is distinct from old.custom_access_roles
      or new.active is distinct from old.active or new.qualification_status is distinct from old.qualification_status)
    and session_user not in ('postgres','supabase_admin','service_role')
    and current_setting('request.jwt.claim.role',true) is distinct from 'service_role'
    and not v_actor_is_admin
    and not (v_actor_is_director and not v_target_is_admin and not v_next_is_admin) then
    raise exception 'Only an administrator can change an administrator account or grant administrator access' using errcode='42501';
  end if;
  return new;
end; $$;

revoke execute on function public.guard_profile_privileges() from public,anon,authenticated;

drop trigger if exists app_access_role_definitions_updated_at on public.app_access_role_definitions;
create trigger app_access_role_definitions_updated_at before update on public.app_access_role_definitions
  for each row execute function public.set_updated_at();
