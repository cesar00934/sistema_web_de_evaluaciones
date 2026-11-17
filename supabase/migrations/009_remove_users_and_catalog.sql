begin;

alter table public.profiles add column removed_at timestamptz;

create function public.account_is_active() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and removed_at is null
  )
$$;
revoke all on function public.account_is_active() from public, anon;
grant execute on function public.account_is_active() to authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and removed_at is null
  )
$$;

create or replace function public.admin_set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(63745282);
  if not public.is_admin() then raise exception 'Solo el administrador puede cambiar roles'; end if;
  if p_role is null or p_role not in ('teacher', 'admin') then raise exception 'Rol inválido'; end if;
  if p_role = 'teacher'
    and exists(select 1 from public.profiles where id = p_user and role = 'admin' and removed_at is null)
    and (select count(*) from public.profiles where role = 'admin' and removed_at is null) <= 1
  then raise exception 'Debe conservarse al menos un administrador'; end if;
  update public.profiles set role = p_role where id = p_user and removed_at is null;
  if not found then raise exception 'Usuario no encontrado'; end if;
end
$$;

create function public.admin_remove_user(p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(63745282);
  if not public.is_admin() then raise exception 'Solo un administrador puede eliminar cuentas'; end if;
  if p_user = auth.uid() then raise exception 'No puedes eliminar tu propia cuenta'; end if;

  -- Keep the owner and profile as references for the academic history.
  update public.profiles set removed_at = now() where id = p_user and removed_at is null;
  if not found then raise exception 'La cuenta ya no está disponible'; end if;
end
$$;
revoke all on function public.admin_remove_user(uuid) from public, anon;
grant execute on function public.admin_remove_user(uuid) to authenticated;

create policy own_teacher_delete on public.teachers for delete to authenticated
  using (owner_id = (select auth.uid()));
create policy own_course_delete on public.courses for delete to authenticated
  using (owner_id = (select auth.uid()));
grant delete on public.teachers, public.courses to authenticated;

-- Refuse access from previously issued sessions as well as new logins.
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'students', 'teachers', 'courses', 'questions', 'exams', 'versions',
    'scans', 'answers', 'results', 'manual_grades', 'attachments', 'settings',
    'legacy_archive', 'catalog_options', 'design_assets'
  ] loop
    execute format(
      'create policy active_account on public.%I as restrictive for all to authenticated
       using ((select public.account_is_active())) with check ((select public.account_is_active()))', t
    );
  end loop;
end
$$;

create policy active_account_cramer_storage on storage.objects as restrictive for all to authenticated
  using (bucket_id not in ('scans', 'questions') or (select public.account_is_active()))
  with check (bucket_id not in ('scans', 'questions') or (select public.account_is_active()));

-- Academic SECURITY DEFINER writes bypass RLS, so enforce the same guard at their targets.
create function public.require_active_account_for_write() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.account_is_active() then
    raise exception 'Esta cuenta ya no tiene acceso al sistema';
  end if;
  return null;
end
$$;
revoke all on function public.require_active_account_for_write() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['exams', 'scans', 'answers', 'results', 'manual_grades', 'attachments'] loop
    execute format(
      'create trigger enforce_active_account before insert or update or delete on public.%I
       for each statement execute function public.require_active_account_for_write()', t
    );
  end loop;
end
$$;

commit;
