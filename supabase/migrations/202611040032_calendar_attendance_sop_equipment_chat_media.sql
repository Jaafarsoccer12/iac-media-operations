-- Crew-wide event responses, recurring calendar-only programs, SOP revisions,
-- equipment photos, and media attachments for crew chat.

create table if not exists public.event_attendance (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  response text not null check (response in ('Accepted', 'Declined')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
alter table public.event_attendance enable row level security;
grant select on public.event_attendance to authenticated;
drop policy if exists event_attendance_select_crew on public.event_attendance;
create policy event_attendance_select_crew on public.event_attendance
  for select to authenticated using (
    public.current_role() is not null
    and exists (select 1 from public.events e where e.id = event_id and e.status in ('Published', 'Completed'))
  );

insert into public.event_attendance(event_id, user_id, response)
select distinct on (a.event_id, a.user_id) a.event_id, a.user_id, a.response_status
from public.role_assignments a
join public.events e on e.id = a.event_id
where e.status in ('Published', 'Completed')
  and a.response_status in ('Accepted', 'Declined')
order by a.event_id, a.user_id, a.updated_at desc
on conflict (event_id, user_id) do nothing;

create or replace function public.respond_to_event(p_event_id uuid, p_response text)
returns boolean language plpgsql security definer
set search_path = public, pg_temp set row_security = off as $$
begin
  if public.current_role() is null then raise exception 'Active crew account required' using errcode = '42501'; end if;
  if p_response not in ('Accepted', 'Declined') then raise exception 'Choose whether you can attend'; end if;
  if not exists (select 1 from public.events where id = p_event_id and status = 'Published') then
    raise exception 'Only published events accept attendance responses';
  end if;
  insert into public.event_attendance(event_id, user_id, response)
  values (p_event_id, auth.uid(), p_response)
  on conflict (event_id, user_id) do update set response = excluded.response, updated_at = now();
  return true;
end; $$;
revoke all on function public.respond_to_event(uuid, text) from public, anon;
grant execute on function public.respond_to_event(uuid, text) to authenticated;

-- The attendance list exposes only names and work roles, never profile contact details.
create or replace function public.list_event_attendance_crew()
returns table (id uuid, full_name text, role text, job_title text)
language sql stable security definer
set search_path = public, pg_temp set row_security = off as $$
  select p.id, p.full_name, p.role::text, p.job_title
  from public.profiles p
  where public.current_role() is not null and p.active
  order by p.full_name;
$$;
revoke all on function public.list_event_attendance_crew() from public, anon;
grant execute on function public.list_event_attendance_crew() to authenticated;

create table if not exists public.calendar_programs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 2 and 120),
  weekday smallint not null check (weekday between 0 and 6),
  start_time time,
  end_time time,
  time_zone text not null default 'America/New_York',
  venue text not null default '',
  description text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calendar_programs_weekday_active_idx on public.calendar_programs(weekday) where active;
alter table public.calendar_programs enable row level security;
grant select, insert, update, delete on public.calendar_programs to authenticated;
drop policy if exists calendar_programs_select_crew on public.calendar_programs;
create policy calendar_programs_select_crew on public.calendar_programs for select to authenticated
  using (public.current_role() is not null);
drop policy if exists calendar_programs_manage on public.calendar_programs;
create policy calendar_programs_manage on public.calendar_programs for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

insert into public.calendar_programs(title, weekday, description)
select seed.title, seed.weekday, seed.description
from (values
  ('Friday Ceremony', 5, 'Weekly mini program · calendar only'),
  ('Du’a Kumayl', 4, 'Weekly mini program · calendar only'),
  ('Du’a Tawassul', 2, 'Weekly mini program · calendar only'),
  ('After-School Program', 2, 'Weekly mini program · calendar only'),
  ('After-School Program', 4, 'Weekly mini program · calendar only'),
  ('Women’s Friday Night Program', 2, 'Weekly mini program · Tuesday schedule as provided'),
  ('Aqa’id · Sheikh Muhammad Baqir Najafi', 1, 'Weekly mini program · calendar only'),
  ('Aqa’id · Sheikh Muhammad Baqir Najafi', 2, 'Weekly mini program · calendar only'),
  ('Class with Sheikh Mohammed Shirazi', 2, 'Weekly mini program · calendar only')
) as seed(title, weekday, description)
where not exists (
  select 1 from public.calendar_programs existing
  where existing.title = seed.title and existing.weekday = seed.weekday
);

alter table public.equipment_assets add column if not exists image_path text;
grant update(image_path) on public.equipment_assets to authenticated;

alter table public.crew_chat_messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.crew_chat_messages
  drop constraint if exists crew_chat_messages_attachments_array;
alter table public.crew_chat_messages
  add constraint crew_chat_messages_attachments_array check (jsonb_typeof(attachments) = 'array');
alter table public.crew_chat_messages drop constraint if exists crew_chat_messages_body_check;
alter table public.crew_chat_messages
  add constraint crew_chat_messages_body_check check (
    length(trim(body)) between 1 and 2000
    or (length(trim(body)) = 0 and jsonb_array_length(attachments) > 0)
  );

create or replace function public.update_sop_content(
  p_sop_id uuid, p_title text, p_category text, p_purpose text, p_steps text[]
) returns uuid language plpgsql security definer
set search_path = public, pg_temp set row_security = off as $$
declare v_sop public.sops%rowtype; v_version uuid; v_step text; v_next integer; i integer := 0;
begin
  if not public.is_manager() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if length(trim(p_title)) < 3 or length(trim(p_purpose)) < 10 or coalesce(array_length(p_steps, 1), 0) < 1 then
    raise exception 'SOP title, purpose, and at least one instruction are required';
  end if;
  select * into v_sop from public.sops where id = p_sop_id for update;
  if not found then raise exception 'SOP not found'; end if;
  select coalesce(max(version), 0) + 1 into v_next from public.sop_versions where sop_id = p_sop_id;
  insert into public.sop_versions(sop_id, version, purpose, authored_by)
  values (p_sop_id, v_next, trim(p_purpose), auth.uid()) returning id into v_version;
  foreach v_step in array p_steps loop
    i := i + 1;
    if length(trim(v_step)) > 0 then
      insert into public.sop_steps(sop_version_id, step_number, instruction) values (v_version, i, trim(v_step));
    end if;
  end loop;
  if not exists (select 1 from public.sop_steps where sop_version_id = v_version) then raise exception 'Add at least one instruction'; end if;
  update public.sops set title = trim(p_title), category = trim(p_category), status = 'Draft', current_version_id = v_version, updated_at = now()
  where id = p_sop_id;
  return v_version;
end; $$;

create or replace function public.delete_sop(p_sop_id uuid) returns void language plpgsql security definer
set search_path = public, pg_temp set row_security = off as $$
declare v_deleted uuid;
begin
  if not public.is_manager() then raise exception 'Not authorized' using errcode = '42501'; end if;
  delete from public.sops where id = p_sop_id returning id into v_deleted;
  if v_deleted is null then raise exception 'SOP not found'; end if;
end; $$;
revoke all on function public.update_sop_content(uuid, text, text, text, text[]) from public, anon;
revoke all on function public.delete_sop(uuid) from public, anon;
grant execute on function public.update_sop_content(uuid, text, text, text, text[]) to authenticated;
grant execute on function public.delete_sop(uuid) to authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('crew-media', 'crew-media', false, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime','audio/mpeg','audio/mp4','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists crew_media_insert on storage.objects;
create policy crew_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'crew-media'
    and public.current_role() is not null
    and split_part(name, '/', 1) = auth.uid()::text
    and (split_part(name, '/', 2) = 'chat' or (split_part(name, '/', 2) = 'assets' and public.is_manager()))
  );
drop policy if exists crew_media_select on storage.objects;
create policy crew_media_select on storage.objects for select to authenticated
  using (
    bucket_id = 'crew-media'
    and (
      (split_part(name, '/', 2) = 'chat' and public.current_role() is not null)
      or (split_part(name, '/', 2) = 'assets' and public.current_role() is not null)
    )
  );
drop policy if exists crew_media_delete on storage.objects;
create policy crew_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'crew-media' and split_part(name, '/', 2) = 'assets' and public.is_manager());
