begin;

lock table public.profiles in share row exclusive mode;

-- The shared row serializes role and retirement requests, including transactions
-- using repeatable read. The counter also guards privileged profile writes.
create table public.admin_membership_guard (
  singleton boolean primary key default true check (singleton),
  active_count bigint not null check (active_count >= 0)
);
insert into public.admin_membership_guard(active_count)
select count(*) from public.profiles where role = 'admin' and removed_at is null;
alter table public.admin_membership_guard enable row level security;
revoke all on public.admin_membership_guard from public, anon, authenticated, service_role;

create function public.guard_admin_membership() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  was_admin boolean := false;
  becomes_admin boolean := false;
begin
  if tg_op <> 'INSERT' then
    was_admin := old.role = 'admin' and old.removed_at is null;
  end if;
  if tg_op <> 'DELETE' then
    becomes_admin := new.role = 'admin' and new.removed_at is null;
  end if;

  if was_admin and not becomes_admin then
    update public.admin_membership_guard set active_count = active_count - 1
      where singleton and active_count > 1;
    if not found then
      raise exception 'Debe conservarse al menos un administrador activo';
    end if;
  elsif becomes_admin and not was_admin then
    update public.admin_membership_guard set active_count = active_count + 1
      where singleton;
  end if;
  return null;
end
$$;
revoke all on function public.guard_admin_membership() from public, anon, authenticated;
create trigger guard_admin_membership
after insert or update of role, removed_at or delete on public.profiles
for each row execute function public.guard_admin_membership();

create or replace function public.admin_set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede cambiar roles'; end if;
  if p_user = auth.uid() then raise exception 'No puedes modificar tu propio rol'; end if;
  if p_role is null or p_role not in ('teacher', 'admin') then raise exception 'Rol inválido'; end if;

  update public.admin_membership_guard set active_count = active_count where singleton;
  if not public.is_admin() then raise exception 'Solo el administrador puede cambiar roles'; end if;
  update public.profiles set role = p_role where id = p_user and removed_at is null;
  if not found then raise exception 'Usuario no encontrado'; end if;
end
$$;

create or replace function public.admin_remove_user(p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Solo un administrador puede eliminar cuentas'; end if;
  if p_user = auth.uid() then raise exception 'No puedes eliminar tu propia cuenta'; end if;

  update public.admin_membership_guard set active_count = active_count where singleton;
  if not public.is_admin() then raise exception 'Solo un administrador puede eliminar cuentas'; end if;
  update public.profiles set removed_at = now() where id = p_user and removed_at is null;
  if not found then raise exception 'La cuenta ya no está disponible'; end if;
end
$$;

commit;
