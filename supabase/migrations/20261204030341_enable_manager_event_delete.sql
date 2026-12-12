-- The existing events_delete_admin RLS policy already restricts deletes to
-- Administrator/Director accounts. Grant the table operation so that policy
-- can be evaluated for connected authenticated sessions.
grant delete on table public.events to authenticated;
