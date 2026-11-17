begin;

-- Return remaining Storage objects before deleting any academic records.
-- The client removes those objects through the Storage API and retries.
create function public.delete_result(p_result text, p_updated_at timestamptz)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  target public.results;
  scan_ids text[];
  paths text[];
begin
  if uid is null then raise exception 'Sesión requerida'; end if;
  select * into target from public.results where owner_id = uid and id = p_result;
  if not found then raise exception 'Resultado no disponible para eliminar'; end if;

  perform pg_advisory_xact_lock(hashtextextended(uid::text || target.version_id || target.student_id, 0));
  select * into target from public.results where owner_id = uid and id = p_result for update;
  if not found or target.updated_at is distinct from p_updated_at then
    raise exception 'El resultado cambió. Actualiza la lista antes de eliminarlo';
  end if;

  -- Lock the scans so a concurrent attachment cannot be added while we delete.
  select coalesce(array_agg(id), '{}') into scan_ids
  from (
    select id from public.scans
    where owner_id = uid and version_id = target.version_id and student_id = target.student_id
    for update
  ) scans;

  with candidates as (
    select path as name from public.attachments where owner_id = uid and scan_id = any(scan_ids)
    union
    select thumbnail_path from public.attachments where owner_id = uid and scan_id = any(scan_ids)
    union
    -- Include uploads that reached Storage before their attachment was saved.
    select uid::text || '/' || id || suffix
    from unnest(scan_ids) as scans(id)
    cross join (values ('.jpg'), ('-thumb.jpg')) as extensions(suffix)
  )
  select coalesce(array_agg(o.name), '{}') into paths
  from candidates c
  join storage.objects o on o.bucket_id = 'scans' and o.name = c.name
  where not exists (
    select 1 from public.attachments a
    where a.owner_id = uid and a.scan_id <> all(scan_ids)
      and (a.path = o.name or a.thumbnail_path = o.name)
  );
  if cardinality(paths) > 0 then return paths; end if;

  delete from public.attachments where owner_id = uid and scan_id = any(scan_ids);
  delete from public.answers where owner_id = uid and scan_id = any(scan_ids);
  delete from public.scans where owner_id = uid and id = any(scan_ids);
  delete from public.manual_grades
  where owner_id = uid and version_id = target.version_id and student_id = target.student_id;
  delete from public.results where owner_id = uid and id = p_result;
  return paths;
end;
$$;

revoke all on function public.delete_result(text, timestamptz) from public, anon;
grant execute on function public.delete_result(text, timestamptz) to authenticated;

commit;
