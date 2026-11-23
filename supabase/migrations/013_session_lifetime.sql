begin;

-- Validate the Auth session as well as the account. Refreshing a JWT does not
-- change the session's creation time. Signing out removes the session row.
create or replace function public.account_is_active() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from auth.sessions s
    join public.profiles p on p.id = s.user_id
    where s.id = case
      when auth.jwt()->>'session_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (auth.jwt()->>'session_id')::uuid
    end
      and s.user_id = auth.uid()
      and s.created_at > now() - interval '8 hours'
      and p.removed_at is null
  )
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.account_is_active() and exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  )
$$;

create or replace function public.scan_accepts_upload(p_scan text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.account_is_active() then return false; end if;
  perform 1 from public.scans s
    join public.versions v on v.owner_id = s.owner_id and v.id = s.version_id
    join public.exams e on e.owner_id = v.owner_id and e.id = v.exam_id
    where s.owner_id = auth.uid() and s.id = p_scan
      and v.archived_at is null and e.archived_at is null
    for share of v, e;
  return found;
end
$$;

commit;
