-- Team-account endpoints use the server-only service role to write audit records.
-- Crew accounts do not receive this privilege.
grant insert on table public.audit_logs to service_role;
