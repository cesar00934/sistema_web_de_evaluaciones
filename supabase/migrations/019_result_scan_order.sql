create index if not exists scans_latest_for_result
  on public.scans (owner_id, version_id, student_id, created_at desc)
  where status <> 'replaced';

create function public.last_scanned_at(public.results)
returns timestamptz
language sql stable security invoker
set search_path = ''
as $$
  select max(s.created_at)
  from public.scans s
  where s.owner_id = ($1).owner_id
    and s.version_id = ($1).version_id
    and s.student_id = ($1).student_id
    and s.status <> 'replaced';
$$;

revoke all on function public.last_scanned_at(public.results) from public, anon;
grant execute on function public.last_scanned_at(public.results) to authenticated;
notify pgrst, 'reload schema';
