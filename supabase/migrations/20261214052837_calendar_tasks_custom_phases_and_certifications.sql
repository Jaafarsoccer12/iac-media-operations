-- Separate assigned day tasks from event records, allow managers to customize
-- the five existing program phases, and store crew certification names.

alter table public.operation_categories
  drop constraint if exists operation_categories_fixed_checklist_phases;
drop trigger if exists protect_fixed_checklist_phases on public.operation_categories;

create or replace function public.admin_save_checklist_phases(p_old_phases text[], p_new_phases text[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_current text[];
  v_token text := replace(gen_random_uuid()::text, '-', '');
  v_index integer;
begin
  if not public.is_manager() then
    raise exception 'Only an administrator or director can edit program phases' using errcode = '42501';
  end if;
  if cardinality(p_old_phases) <> 5 or cardinality(p_new_phases) <> 5
    or array_position(p_new_phases, null) is not null
    or exists (select 1 from unnest(p_new_phases) as item(phase_name) where length(btrim(item.phase_name)) < 2 or length(btrim(item.phase_name)) > 80)
    or (select count(distinct lower(btrim(item.phase_name))) from unnest(p_new_phases) as item(phase_name)) <> 5 then
    raise exception 'Use five unique phase names between 2 and 80 characters';
  end if;

  select array_agg(category_name order by sort_order, category_name)
  into v_current
  from public.operation_categories
  where category_type = 'checklists';
  if v_current is distinct from p_old_phases then
    raise exception 'The program phases changed. Reload and try again' using errcode = '40001';
  end if;

  -- Move all category rows to unique temporary labels first, so names can be
  -- swapped without violating the unique(category_type, category_name) key.
  for v_index in 1..5 loop
    update public.operation_categories
      set category_name = '__phase_' || v_token || '_' || v_index
      where category_type = 'checklists' and category_name = p_old_phases[v_index];
  end loop;

  update public.events e
    set current_program_phase = p.new_name, updated_at = now()
    from unnest(p_old_phases, p_new_phases) as p(old_name, new_name)
    where e.current_program_phase = p.old_name;
  update public.checklist_items i
    set program_phase = p.new_name, updated_at = now()
    from unnest(p_old_phases, p_new_phases) as p(old_name, new_name)
    where i.program_phase = p.old_name;
  update public.checklist_templates t
    set category = p.new_name, updated_at = now()
    from unnest(p_old_phases, p_new_phases) as p(old_name, new_name)
    where t.category = p.old_name;

  for v_index in 1..5 loop
    update public.operation_categories
      set category_name = btrim(p_new_phases[v_index]), sort_order = v_index
      where category_type = 'checklists' and category_name = '__phase_' || v_token || '_' || v_index;
  end loop;
  notify pgrst, 'reload schema';
end;
$$;

revoke execute on function public.admin_save_checklist_phases(text[], text[]) from public, anon;
grant execute on function public.admin_save_checklist_phases(text[], text[]) to authenticated;

alter table public.profiles
  add column if not exists certifications text[] not null default '{}';

create or replace function public.list_crew_profile_certifications()
returns table(user_id uuid, certifications text[])
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select p.id, p.certifications
  from public.profiles p
  where p.active and public.is_active_chat_member(auth.uid())
$$;
revoke execute on function public.list_crew_profile_certifications() from public, anon;
grant execute on function public.list_crew_profile_certifications() to authenticated;

create table if not exists public.calendar_tasks (
  id uuid primary key default gen_random_uuid(),
  task_date date not null,
  title text not null check (length(btrim(title)) between 2 and 160),
  details text not null default '' check (length(details) <= 500),
  assigned_user_id uuid references public.profiles(id) on delete set null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calendar_tasks_date_idx on public.calendar_tasks(task_date, created_at);
alter table public.calendar_tasks enable row level security;
drop policy if exists calendar_tasks_read_assigned on public.calendar_tasks;
create policy calendar_tasks_read_assigned on public.calendar_tasks
  for select to authenticated
  using (public.is_active_chat_member(auth.uid()) and (public.is_manager() or assigned_user_id is null or assigned_user_id = auth.uid()));
drop policy if exists calendar_tasks_insert_manager on public.calendar_tasks;
create policy calendar_tasks_insert_manager on public.calendar_tasks
  for insert to authenticated
  with check (public.is_manager() and created_by = auth.uid());
drop policy if exists calendar_tasks_update_manager on public.calendar_tasks;
create policy calendar_tasks_update_manager on public.calendar_tasks
  for update to authenticated
  using (public.is_manager()) with check (public.is_manager());
drop policy if exists calendar_tasks_delete_manager on public.calendar_tasks;
create policy calendar_tasks_delete_manager on public.calendar_tasks
  for delete to authenticated using (public.is_manager());
grant select, insert, update, delete on public.calendar_tasks to authenticated;

create table if not exists public.calendar_task_completions (
  task_id uuid not null references public.calendar_tasks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (task_id, user_id)
);
alter table public.calendar_task_completions enable row level security;
drop policy if exists calendar_task_completions_read_own on public.calendar_task_completions;
create policy calendar_task_completions_read_own on public.calendar_task_completions
  for select to authenticated
  using (public.is_active_chat_member(auth.uid()) and (user_id = auth.uid() or public.is_manager()));
drop policy if exists calendar_task_completions_insert_own on public.calendar_task_completions;
create policy calendar_task_completions_insert_own on public.calendar_task_completions
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_active_chat_member(auth.uid())
    and exists (select 1 from public.calendar_tasks t where t.id = task_id and (t.assigned_user_id is null or t.assigned_user_id = auth.uid()))
  );
drop policy if exists calendar_task_completions_update_own on public.calendar_task_completions;
create policy calendar_task_completions_update_own on public.calendar_task_completions
  for update to authenticated
  using (user_id = auth.uid() and public.is_active_chat_member(auth.uid()))
  with check (
    user_id = auth.uid()
    and public.is_active_chat_member(auth.uid())
    and exists (select 1 from public.calendar_tasks t where t.id = task_id and (t.assigned_user_id is null or t.assigned_user_id = auth.uid()))
  );
drop policy if exists calendar_task_completions_delete_own_or_manager on public.calendar_task_completions;
create policy calendar_task_completions_delete_own_or_manager on public.calendar_task_completions
  for delete to authenticated using (user_id = auth.uid() or public.is_manager());
grant select, insert, update, delete on public.calendar_task_completions to authenticated;

notify pgrst, 'reload schema';
