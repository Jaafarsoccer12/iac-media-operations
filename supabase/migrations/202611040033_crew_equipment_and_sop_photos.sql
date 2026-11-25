-- Let active crew browse equipment and current/past handoffs, and store SOP reference photos.

drop policy if exists equipment_assets_select on public.equipment_assets;
create policy equipment_assets_select on public.equipment_assets
  for select to authenticated using (public.current_role() is not null);

drop policy if exists equipment_loans_select_scoped on public.equipment_loans;
create policy equipment_loans_select_scoped on public.equipment_loans
  for select to authenticated using (
    public.is_staff() or public.has_equipment_manager_role() or borrower_id = auth.uid()
  );

drop policy if exists equipment_loan_returns_select_scoped on public.equipment_loan_returns;
create policy equipment_loan_returns_select_scoped on public.equipment_loan_returns
  for select to authenticated using (
    public.is_staff() or public.has_equipment_manager_role() or exists (
      select 1 from public.equipment_loans l
      where l.id = loan_id and l.borrower_id = auth.uid()
    )
  );

alter table public.sops add column if not exists photos text[] not null default '{}';
grant update(photos) on public.sops to authenticated;

create or replace function public.enforce_admin_asset_image_change()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.image_path is distinct from old.image_path and not exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.active
      and p.access_roles @> array['Administrator']::text[]
  ) then
    raise exception 'Only an administrator can change equipment photos' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_admin_asset_image_change() from public, anon;
grant execute on function public.enforce_admin_asset_image_change() to authenticated;
drop trigger if exists equipment_assets_admin_image_only on public.equipment_assets;
create trigger equipment_assets_admin_image_only
before update of image_path on public.equipment_assets
for each row execute function public.enforce_admin_asset_image_change();

drop policy if exists crew_media_insert on storage.objects;
create policy crew_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'crew-media'
    and public.current_role() is not null
    and split_part(name, '/', 1) = auth.uid()::text
    and (
      split_part(name, '/', 2) = 'chat'
      or (
        split_part(name, '/', 2) = 'assets'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.active and p.access_roles @> array['Administrator']::text[]
        )
      )
      or (split_part(name, '/', 2) = 'sops' and public.is_manager())
    )
  );

drop policy if exists crew_media_select on storage.objects;
create policy crew_media_select on storage.objects for select to authenticated
  using (
    bucket_id = 'crew-media'
    and public.current_role() is not null
    and (
      (
        split_part(name, '/', 2) = 'chat'
        and (
          split_part(name, '/', 1) = auth.uid()::text
          or exists (
            select 1 from public.crew_chat_messages m
            where m.attachments @> jsonb_build_array(jsonb_build_object('path', storage.objects.name))
          )
        )
      )
      or split_part(name, '/', 2) = 'assets'
      or (
        split_part(name, '/', 2) = 'sops'
        and (
          (split_part(name, '/', 1) = auth.uid()::text and public.is_manager())
          or exists (
            select 1 from public.sops s
            where storage.objects.name = any(s.photos)
              and (
                public.is_manager()
                or (
                  s.status = 'Published'
                  and public.current_role() <> 'Event Organizer'
                  and (s.available_to_all or auth.uid() = any(s.assigned_user_ids))
                )
              )
          )
        )
      )
    )
  );

drop policy if exists crew_media_delete on storage.objects;
create policy crew_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'crew-media'
    and (
      (
        split_part(name, '/', 2) = 'assets'
        and exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.active and p.access_roles @> array['Administrator']::text[]
        )
      )
      or (split_part(name, '/', 2) = 'sops' and public.is_manager())
    )
  );
