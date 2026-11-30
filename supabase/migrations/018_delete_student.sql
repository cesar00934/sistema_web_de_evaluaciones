begin;
create function public.delete_student(p_student text, p_confirmed jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  summary jsonb;
begin
  if uid is null or public.account_is_active() is not true then
    raise exception 'Sesión requerida';
  end if;
  perform 1 from public.students where owner_id = uid and id = p_student for update;
  if not found then raise exception 'Alumno no disponible'; end if;
  select jsonb_build_object(
    'scans', (select count(*) from public.scans where owner_id = uid and student_id = p_student),
    'results', (select count(*) from public.results where owner_id = uid and student_id = p_student),
    'grades', (select count(*) from public.manual_grades where owner_id = uid and student_id = p_student)
  ) into summary;
  if p_confirmed is null then return summary; end if;
  if p_confirmed <> summary then raise exception 'El historial cambió. Vuelve a confirmar la eliminación.'; end if;
  delete from public.attachments a using public.scans s where s.owner_id = uid and s.student_id = p_student and a.owner_id = uid and a.scan_id = s.id;
  delete from public.answers a using public.scans s where s.owner_id = uid and s.student_id = p_student and a.owner_id = uid and a.scan_id = s.id;
  delete from public.manual_grades where owner_id = uid and student_id = p_student;
  delete from public.results where owner_id = uid and student_id = p_student;
  delete from public.scans where owner_id = uid and student_id = p_student;
  delete from public.students where owner_id = uid and id = p_student;
  return summary;
end;
$$;
revoke all on function public.delete_student(text,jsonb) from public,anon;
grant execute on function public.delete_student(text,jsonb) to authenticated;
commit;
