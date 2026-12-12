-- Legacy event-linked checkouts are retained as equipment history when an
-- event is removed. New person-based loans do not use this table.
alter table public.equipment_checkouts
  alter column event_id drop not null;

alter table public.equipment_checkouts
  drop constraint equipment_checkouts_event_id_fkey;

alter table public.equipment_checkouts
  add constraint equipment_checkouts_event_id_fkey
  foreign key (event_id) references public.events(id) on delete set null;
