-- One-time rules for automatically assigning saved phase checklists to event crew.
create table if not exists public.checklist_template_auto_rules (
  template_id uuid primary key references public.checklist_templates(id) on delete cascade,
  enabled boolean not null default false,
  recipient_mode text not null default 'all_event_crew'
    check (recipient_mode in ('all_event_crew','selected_members')),
  user_ids uuid[] not null default '{}',
  created_by uuid not null references public.profiles(id),
  updated_at timestamptz not null default now(),
  check (recipient_mode <> 'selected_members' or not enabled or cardinality(user_ids) > 0)
);

alter table public.checklist_template_auto_rules enable row level security;
drop policy if exists checklist_template_auto_rules_admin on public.checklist_template_auto_rules;
create policy checklist_template_auto_rules_admin on public.checklist_template_auto_rules
  for all to authenticated
  using (public.can_manage_checklist_templates())
  with check (public.can_manage_checklist_templates());
grant select, insert, update, delete on public.checklist_template_auto_rules to authenticated;

create or replace function public.apply_automatic_checklists_to_event_person(p_event_id uuid,p_user_id uuid)
returns integer
language plpgsql security definer set search_path=public,pg_temp set row_security=off as $$
declare
  v_rule record;
  v_instance uuid;
  v_created integer := 0;
begin
  for v_rule in
    select r.template_id,r.recipient_mode,r.user_ids,r.created_by,
      t.title,t.category,
      latest.version_id,
      a.id as assignment_id,a.role_name,
      e.title as event_title
    from public.checklist_template_auto_rules r
    join public.checklist_templates t on t.id=r.template_id
    join lateral (
      select v.id as version_id
      from public.checklist_template_versions v
      where v.template_id=t.id
      order by v.version desc
      limit 1
    ) latest on true
    join public.role_assignments a on a.event_id=p_event_id and a.user_id=p_user_id
    join public.events e on e.id=a.event_id and e.status not in ('Completed','Cancelled')
    join public.profiles p on p.id=a.user_id and p.active
    where r.enabled
      and (r.recipient_mode='all_event_crew' or p.id=any(r.user_ids))
  loop
    if exists (
      select 1
      from public.checklist_instances ci
      join public.checklist_items item on item.instance_id=ci.id
      where ci.event_id=p_event_id
        and ci.template_version_id=v_rule.version_id
        and item.assigned_user_id=p_user_id
    ) then
      continue;
    end if;

    insert into public.checklist_instances(event_id,assignment_id,template_version_id,title,role_name,created_by)
      values(p_event_id,null,v_rule.version_id,v_rule.title,v_rule.role_name,v_rule.created_by)
      returning id into v_instance;
    insert into public.checklist_items(instance_id,template_item_id,step_order,label,instructions,is_required,assigned_user_id,assigned_role,program_phase)
      select v_instance,ti.id,ti.step_order,ti.label,ti.instructions,ti.is_required,p_user_id,v_rule.role_name,v_rule.category
      from public.checklist_template_items ti
      where ti.version_id=v_rule.version_id
      order by ti.step_order;
    if found then
      v_created := v_created + 1;
      insert into public.notifications(user_id,title,body,href)
        values(p_user_id,'Checklist assigned automatically',v_rule.event_title||' · '||v_rule.title||' · '||v_rule.category,'checklists');
    end if;
  end loop;
  return v_created;
end; $$;

create or replace function public.apply_automatic_checklists_after_crew_change()
returns trigger
language plpgsql security definer set search_path=public,pg_temp set row_security=off as $$
begin
  perform public.apply_automatic_checklists_to_event_person(new.event_id,new.user_id);
  return new;
end; $$;

drop trigger if exists role_assignments_auto_checklists on public.role_assignments;
create trigger role_assignments_auto_checklists
  after insert or update on public.role_assignments
  for each row execute function public.apply_automatic_checklists_after_crew_change();

create or replace function public.admin_set_checklist_template_auto_rule(
  p_template_id uuid,
  p_enabled boolean,
  p_recipient_mode text,
  p_user_ids uuid[] default '{}'
) returns void
language plpgsql security definer set search_path=public,pg_temp set row_security=off as $$
declare
  v_existing public.checklist_template_auto_rules%rowtype;
  v_recipients uuid[] := coalesce(p_user_ids,'{}'::uuid[]);
  v_event record;
  v_assignment record;
  v_same_rule boolean := false;
begin
  if not public.can_manage_checklist_templates() then
    raise exception 'Only an administrator or director can configure automatic checklist assignments' using errcode='42501';
  end if;
  if p_recipient_mode not in ('all_event_crew','selected_members') then
    raise exception 'Choose who receives the automatic checklist';
  end if;
  if p_enabled and p_recipient_mode='selected_members' and cardinality(v_recipients)=0 then
    raise exception 'Select at least one team member';
  end if;
  if not exists (select 1 from public.checklist_templates where id=p_template_id) then
    raise exception 'Checklist template not found';
  end if;
  if exists (
    select 1 from unnest(v_recipients) requested(id)
    left join public.profiles p on p.id=requested.id and p.active
    where p.id is null
  ) then
    raise exception 'Choose active team members';
  end if;

  select * into v_existing from public.checklist_template_auto_rules where template_id=p_template_id;
  v_same_rule := found
    and v_existing.enabled=p_enabled
    and v_existing.recipient_mode=p_recipient_mode
    and v_existing.user_ids=v_recipients;
  insert into public.checklist_template_auto_rules(template_id,enabled,recipient_mode,user_ids,created_by,updated_at)
    values(p_template_id,p_enabled,p_recipient_mode,v_recipients,auth.uid(),now())
    on conflict(template_id) do update set enabled=excluded.enabled,recipient_mode=excluded.recipient_mode,
      user_ids=excluded.user_ids,updated_at=excluded.updated_at;

  -- Configure once and also seed this checklist onto the active roster of existing events.
  -- The assignment trigger handles events and crew added after this rule is saved.
  if p_enabled and not v_same_rule then
    for v_event in select id from public.events where status not in ('Completed','Cancelled') loop
      for v_assignment in select user_id from public.role_assignments where event_id=v_event.id loop
        perform public.apply_automatic_checklists_to_event_person(v_event.id,v_assignment.user_id);
      end loop;
    end loop;
  end if;
  insert into public.audit_logs(actor_id,action,target_type,target_id,metadata)
    values(auth.uid(),case when p_enabled then 'Configured automatic checklist assignment' else 'Disabled automatic checklist assignment' end,
      'checklist_template',p_template_id,jsonb_build_object('enabled',p_enabled,'recipient_mode',p_recipient_mode,'user_ids',v_recipients));
end; $$;

revoke execute on function public.apply_automatic_checklists_to_event_person(uuid,uuid) from public,anon,authenticated;
revoke execute on function public.apply_automatic_checklists_after_crew_change() from public,anon,authenticated;
revoke execute on function public.admin_set_checklist_template_auto_rule(uuid,boolean,text,uuid[]) from public,anon;
grant execute on function public.admin_set_checklist_template_auto_rule(uuid,boolean,text,uuid[]) to authenticated;
