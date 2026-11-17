begin;

alter table public.versions add column archived_at timestamptz;
alter table public.versions add column automatic_revision integer;
create unique index versions_active_automatic_revision
  on public.versions(owner_id, exam_id, automatic_revision)
  where archived_at is null and automatic_revision is not null;

create function public.remove_version(p_version text) returns text
language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
  if not public.account_is_active() then raise exception 'Sesión requerida'; end if;

  perform 1 from public.versions
    where owner_id = uid and id = p_version and archived_at is null for update;
  if not found then raise exception 'La versión ya no está disponible'; end if;

  -- Scans own the evidence records. Results and manual grades can also exist independently.
  if exists (select 1 from public.scans where owner_id = uid and version_id = p_version)
    or exists (select 1 from public.results where owner_id = uid and version_id = p_version)
    or exists (select 1 from public.manual_grades where owner_id = uid and version_id = p_version)
  then
    update public.versions set archived_at = now() where owner_id = uid and id = p_version;
    return 'archived';
  end if;

  delete from public.versions where owner_id = uid and id = p_version;
  return 'deleted';
end;
$$;
revoke all on function public.remove_version(text) from public, anon;
grant execute on function public.remove_version(text) to authenticated;

create or replace function public.require_active_evaluation()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare exam_id text;
begin
  if tg_table_name = 'versions' then
    exam_id := new.exam_id;
  else
    select v.exam_id into exam_id from public.versions v
      where v.owner_id = new.owner_id and v.id = new.version_id and v.archived_at is null
      for share;
    if not found then raise exception 'Esta versión ya no admite nuevos escaneos'; end if;
  end if;
  perform 1 from public.exams e
    where e.owner_id = new.owner_id and e.id = exam_id and e.archived_at is null
    for share;
  if not found then raise exception 'La evaluación ya no está disponible para nuevas hojas o escaneos'; end if;
  return new;
end;
$$;

create function public.scan_accepts_upload(p_scan text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.scans s
    join public.versions v on v.owner_id = s.owner_id and v.id = s.version_id
    join public.exams e on e.owner_id = v.owner_id and e.id = v.exam_id
    where s.owner_id = auth.uid() and s.id = p_scan
      and v.archived_at is null and e.archived_at is null
    for share of v, e;
  return found;
end;
$$;
revoke all on function public.scan_accepts_upload(text) from public, anon;
grant execute on function public.scan_accepts_upload(text) to authenticated;

create policy active_scan_image_insert on storage.objects as restrictive for insert to authenticated
  with check (
    bucket_id <> 'scans' or (
      name ~ '^[^/]+/[^/]+\.jpg$'
      and (
        public.scan_accepts_upload(regexp_replace(split_part(name, '/', 2), '\.jpg$', ''))
        or (
          name like '%-thumb.jpg'
          and public.scan_accepts_upload(regexp_replace(split_part(name, '/', 2), '-thumb\.jpg$', ''))
        )
      )
    )
  );

create policy active_scan_attachment_insert on public.attachments as restrictive for insert to authenticated
  with check (public.scan_accepts_upload(scan_id));
create policy active_scan_attachment_update on public.attachments as restrictive for update to authenticated
  using (public.scan_accepts_upload(scan_id))
  with check (public.scan_accepts_upload(scan_id));

create function public.delete_bank_question(p_question text) returns void
language plpgsql security definer set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
  if not public.account_is_active() then raise exception 'Sesión requerida'; end if;
  if exists (
    select 1 from public.exams e
    where e.owner_id = uid and p_question = any(e.question_ids)
      and not exists (
        select 1 from jsonb_array_elements(
          case when jsonb_typeof(e.settings->'localQuestions') = 'array'
            then e.settings->'localQuestions' else '[]'::jsonb end
        ) q where q->>'id' = p_question
      )
  ) then
    raise exception 'Una evaluación depende de esta pregunta. Edita y guarda esa evaluación antes de eliminarla del banco';
  end if;
  delete from public.questions where owner_id = uid and id = p_question;
  if not found then raise exception 'La pregunta ya no está disponible'; end if;
end;
$$;
revoke all on function public.delete_bank_question(text) from public, anon;
grant execute on function public.delete_bank_question(text) to authenticated;

commit;
