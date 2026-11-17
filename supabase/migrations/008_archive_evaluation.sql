begin;

alter table public.exams add column archived_at timestamptz;

alter policy own_insert on public.exams
  with check (owner_id = (select auth.uid()) and archived_at is null);
alter policy own_update on public.exams
  using (owner_id = (select auth.uid()) and archived_at is null)
  with check (owner_id = (select auth.uid()) and archived_at is null);

create function public.archive_evaluation(p_exam text, p_revision integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sesión requerida'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text || p_exam, 0));
  update public.exams
  set archived_at = now(), revision = revision + 1
  where owner_id = uid and id = p_exam and archived_at is null and revision = p_revision;
  if not found then
    raise exception 'La evaluación cambió o ya no está disponible. Actualiza la lista.';
  end if;
end;
$$;
revoke all on function public.archive_evaluation(text, integer) from public, anon;
grant execute on function public.archive_evaluation(text, integer) to authenticated;

-- Serialize new scan/version inserts with archival. Existing evidence stays readable.
create function public.require_active_evaluation()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare exam_id text;
begin
  if tg_table_name = 'versions' then
    exam_id := new.exam_id;
  else
    select v.exam_id into exam_id from public.versions v
      where v.owner_id = new.owner_id and v.id = new.version_id;
  end if;
  perform 1 from public.exams e
    where e.owner_id = new.owner_id and e.id = exam_id and e.archived_at is null
    for share;
  if not found then raise exception 'La evaluación ya no está disponible para nuevas hojas o escaneos'; end if;
  return new;
end;
$$;
revoke all on function public.require_active_evaluation() from public, anon, authenticated;

create trigger require_active_exam_for_version before insert on public.versions
  for each row execute function public.require_active_evaluation();
create trigger require_active_exam_for_scan before insert on public.scans
  for each row execute function public.require_active_evaluation();

commit;
