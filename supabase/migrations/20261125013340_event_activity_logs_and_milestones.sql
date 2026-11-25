alter table public.crew_chat_messages
  add column if not exists reply_to_id uuid references public.crew_chat_messages(id) on delete set null;
create index if not exists crew_chat_messages_reply_to_idx
  on public.crew_chat_messages(reply_to_id) where reply_to_id is not null;

alter table public.sop_versions
  add column if not exists content_blocks jsonb not null default '[]'::jsonb;
alter table public.sop_versions
  drop constraint if exists sop_versions_content_blocks_array;
alter table public.sop_versions
  add constraint sop_versions_content_blocks_array check (jsonb_typeof(content_blocks) = 'array');

alter table public.events
  add column if not exists started_at timestamptz,
  add column if not exists ended_at timestamptz;

create table if not exists public.event_activity_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (length(trim(action)) between 1 and 120),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists event_activity_logs_event_created_idx
  on public.event_activity_logs(event_id, created_at);
alter table public.event_activity_logs enable row level security;
grant select on public.event_activity_logs to authenticated;
drop policy if exists event_activity_logs_manager_read on public.event_activity_logs;
create policy event_activity_logs_manager_read on public.event_activity_logs
  for select to authenticated using ((select public.is_manager()));

create or replace function public.capture_active_event_activity()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_event_id uuid;
  v_action text;
  v_details jsonb;
  v_actor uuid := auth.uid();
  v_started_at timestamptz;
  v_ended_at timestamptz;
  v_status text;
begin
  if tg_table_name = 'events' then
    v_event_id := new.id;
    if tg_op = 'INSERT' then
      v_action := 'Event scheduled';
      v_details := jsonb_build_object('title', new.title, 'status', new.status);
    elsif old.started_at is distinct from new.started_at and new.started_at is not null then
      v_action := 'Program started';
      v_details := jsonb_build_object('started_at', new.started_at);
    elsif old.ended_at is distinct from new.ended_at and new.ended_at is not null then
      v_action := 'Program ended';
      v_details := jsonb_build_object('ended_at', new.ended_at);
    elsif old.status is distinct from new.status then
      v_action := 'Event status changed';
      v_details := jsonb_build_object('from', old.status, 'to', new.status);
    elsif old.title is distinct from new.title or old.event_date is distinct from new.event_date
       or old.start_time is distinct from new.start_time or old.end_time is distinct from new.end_time
       or old.venue is distinct from new.venue or old.description is distinct from new.description then
      v_action := 'Event details updated';
      v_details := jsonb_build_object('title', new.title, 'event_date', new.event_date, 'start_time', new.start_time, 'end_time', new.end_time, 'venue', new.venue, 'description', new.description);
    else
      return new;
    end if;
  elsif tg_table_name = 'event_attendance' then
    v_event_id := new.event_id;
    v_action := case when new.response = 'Accepted' then 'Crew member marked attending' else 'Crew member marked not attending' end;
    v_details := jsonb_build_object('user_id', new.user_id, 'response', new.response);
  elsif tg_table_name = 'checklist_items' then
    select ci.event_id into v_event_id from public.checklist_instances ci where ci.id = new.instance_id;
    if tg_op = 'INSERT' then
      v_action := 'Checklist task added';
      v_details := jsonb_build_object('task', new.label, 'status', new.status, 'assigned_user_id', new.assigned_user_id);
    elsif old.status is distinct from new.status or old.notes is distinct from new.notes
       or old.label is distinct from new.label or old.assigned_user_id is distinct from new.assigned_user_id
       or old.is_required is distinct from new.is_required then
      v_action := case when old.notes is distinct from new.notes and old.status is not distinct from new.status then 'Checklist note added' else 'Checklist task updated' end;
      v_details := jsonb_build_object('task', new.label, 'from', old.status, 'to', new.status, 'notes', new.notes, 'assigned_user_id', new.assigned_user_id, 'required', new.is_required);
    else
      return new;
    end if;
  elsif tg_table_name = 'incidents' then
    v_event_id := new.event_id;
    if tg_op = 'INSERT' then
      v_action := 'Incident reported';
      v_details := jsonb_build_object('category', new.category, 'severity', new.severity, 'description', new.description, 'status', new.status);
    elsif old.status is distinct from new.status or old.resolution_notes is distinct from new.resolution_notes
       or old.category is distinct from new.category or old.severity is distinct from new.severity
       or old.description is distinct from new.description or old.immediate_action is distinct from new.immediate_action then
      v_action := 'Incident updated';
      v_details := jsonb_build_object('category', new.category, 'severity', new.severity, 'description', new.description, 'from', old.status, 'to', new.status, 'resolution', new.resolution_notes, 'action_taken', new.immediate_action);
    else
      return new;
    end if;
  elsif tg_table_name = 'equipment_checkouts' then
    v_event_id := new.event_id;
    v_action := 'Equipment checked out';
    v_details := jsonb_build_object('asset_id', new.asset_id, 'custodian_id', new.custodian_id, 'condition', new.checkout_condition);
  elsif tg_table_name = 'equipment_returns' then
    select c.event_id into v_event_id from public.equipment_checkouts c where c.id = new.checkout_id;
    v_action := 'Equipment returned';
    v_details := jsonb_build_object('checkout_id', new.checkout_id, 'condition', new.return_condition, 'notes', new.notes);
  elsif tg_table_name = 'role_assignments' then
    v_event_id := new.event_id;
    if tg_op = 'INSERT' then
      v_action := 'Crew assignment added';
    elsif old.response_status is distinct from new.response_status then
      v_action := 'Crew assignment response updated';
    elsif old.role_name is distinct from new.role_name or old.instructions is distinct from new.instructions or old.arrival_time is distinct from new.arrival_time then
      v_action := 'Crew assignment updated';
    else
      return new;
    end if;
    v_details := jsonb_build_object('user_id', new.user_id, 'role', new.role_name, 'response', new.response_status, 'arrival_time', new.arrival_time, 'instructions', new.instructions);
  else
    return new;
  end if;

  if v_event_id is null then return new; end if;
  select e.started_at, e.ended_at into v_started_at, v_ended_at
    from public.events e where e.id = v_event_id;
  if v_action not in ('Program started', 'Program ended', 'Event scheduled')
     and (v_started_at is null or v_ended_at is not null) then
    return new;
  end if;
  insert into public.event_activity_logs(event_id, actor_id, action, details)
    values (v_event_id, v_actor, v_action, coalesce(v_details, '{}'::jsonb));
  return new;
end;
$$;
revoke all on function public.capture_active_event_activity() from public, anon, authenticated;

drop trigger if exists events_capture_activity on public.events;
drop trigger if exists events_capture_activity_insert on public.events;
create trigger events_capture_activity_insert after insert
  on public.events for each row execute function public.capture_active_event_activity();
drop trigger if exists events_capture_activity_update on public.events;
create trigger events_capture_activity_update after update of started_at, ended_at, status, title, event_date, start_time, end_time, venue, description
  on public.events for each row execute function public.capture_active_event_activity();
drop trigger if exists event_attendance_capture_activity on public.event_attendance;
drop trigger if exists event_attendance_capture_activity_insert on public.event_attendance;
create trigger event_attendance_capture_activity_insert after insert
  on public.event_attendance for each row execute function public.capture_active_event_activity();
drop trigger if exists event_attendance_capture_activity_update on public.event_attendance;
create trigger event_attendance_capture_activity_update after update of response
  on public.event_attendance for each row execute function public.capture_active_event_activity();
drop trigger if exists checklist_items_capture_activity on public.checklist_items;
drop trigger if exists checklist_items_capture_activity_insert on public.checklist_items;
create trigger checklist_items_capture_activity_insert after insert
  on public.checklist_items for each row execute function public.capture_active_event_activity();
drop trigger if exists checklist_items_capture_activity_update on public.checklist_items;
create trigger checklist_items_capture_activity_update after update of status, notes, label, assigned_user_id, is_required
  on public.checklist_items for each row execute function public.capture_active_event_activity();
drop trigger if exists incidents_capture_activity on public.incidents;
drop trigger if exists incidents_capture_activity_insert on public.incidents;
create trigger incidents_capture_activity_insert after insert
  on public.incidents for each row execute function public.capture_active_event_activity();
drop trigger if exists incidents_capture_activity_update on public.incidents;
create trigger incidents_capture_activity_update after update of status, resolution_notes, category, severity, description, immediate_action
  on public.incidents for each row execute function public.capture_active_event_activity();
drop trigger if exists equipment_checkouts_capture_activity on public.equipment_checkouts;
create trigger equipment_checkouts_capture_activity after insert
  on public.equipment_checkouts for each row execute function public.capture_active_event_activity();
drop trigger if exists equipment_returns_capture_activity on public.equipment_returns;
create trigger equipment_returns_capture_activity after insert
  on public.equipment_returns for each row execute function public.capture_active_event_activity();
drop trigger if exists role_assignments_capture_activity_insert on public.role_assignments;
create trigger role_assignments_capture_activity_insert after insert
  on public.role_assignments for each row execute function public.capture_active_event_activity();
drop trigger if exists role_assignments_capture_activity_update on public.role_assignments;
create trigger role_assignments_capture_activity_update after update of response_status, role_name, instructions, arrival_time
  on public.role_assignments for each row execute function public.capture_active_event_activity();

drop policy if exists notifications_insert_manager_announcement on public.notifications;
create policy notifications_insert_manager_announcement on public.notifications
  for insert to authenticated with check (
    (select public.is_manager())
    and sender_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = notifications.user_id and p.active)
  );
grant insert(user_id, sender_id, title, body, href) on public.notifications to authenticated;

create or replace function public.record_event_milestone(p_event_id uuid, p_milestone text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_title text;
  v_started_at timestamptz;
  v_ended_at timestamptz;
  v_status text;
  v_announcement text;
begin
  if not public.is_manager() then raise exception 'Only a director or administrator can update event milestones'; end if;
  select e.title, e.started_at, e.ended_at, e.status into v_title, v_started_at, v_ended_at, v_status
    from public.events e where e.id = p_event_id for update;
  if not found then raise exception 'Event not found'; end if;

  if p_milestone = 'started' then
    if v_status <> 'Published' then raise exception 'Publish the event before starting its program'; end if;
    if v_ended_at is not null then raise exception 'This event has already ended'; end if;
    if v_started_at is not null then raise exception 'This event has already started'; end if;
    update public.events set started_at = now() where id = p_event_id;
    v_announcement := 'The program has started: ' || v_title;
  elsif p_milestone = 'ended' then
    if v_started_at is null then raise exception 'Start the program before ending it'; end if;
    if v_ended_at is not null then raise exception 'This event has already ended'; end if;
    update public.events set ended_at = now(), status = 'Completed' where id = p_event_id;
    v_announcement := 'The program has ended: ' || v_title;
  else
    raise exception 'Choose a valid event milestone';
  end if;

  insert into public.notifications(user_id, sender_id, title, body, href)
    select p.id, auth.uid(),
      case when p_milestone = 'started' then 'Program started' else 'Program ended' end,
      v_announcement, 'events'
    from public.profiles p where p.active;
  return true;
end;
$$;
revoke all on function public.record_event_milestone(uuid, text) from public, anon;
grant execute on function public.record_event_milestone(uuid, text) to authenticated;

grant update (cancelled_at) on public.time_alarms to authenticated;
drop policy if exists time_alarms_admin_clear_team on public.time_alarms;
create policy time_alarms_admin_clear_team on public.time_alarms
  for update to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles))
  ))
  with check (exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
      and (p.role = 'Administrator' or 'Administrator' = any(p.access_roles))
  ));
