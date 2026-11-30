begin;
lock table public.results, public.scans, public.manual_grades, public.answers in share row exclusive mode;

create or replace function public.recalculate(p_version text,p_student text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); v public.versions; item jsonb; a public.answers; m numeric; automatic numeric:=0; manual numeric:=0; maximum numeric:=0; pending_count integer:=0; r public.results;
begin
 if uid is null then raise exception 'Sesión requerida'; end if;
 select * into strict v from public.versions where owner_id=uid and id=p_version;
 perform pg_advisory_xact_lock(hashtextextended(uid::text||p_version||p_student,0));
 select count(*)-count(distinct page_number) into pending_count from public.scans where owner_id=uid and version_id=p_version and student_id=p_student and status<>'replaced';
 for item in select value from jsonb_array_elements(v.items) loop
  maximum:=maximum+(item->>'score')::numeric;
  select score into m from public.manual_grades where owner_id=uid and version_id=p_version and student_id=p_student and question_id=item->>'questionId';
  if found then manual:=manual+m; continue; end if;
  if item->>'type'='openResponse' then pending_count:=pending_count+1; continue; end if;
  select an.* into a from public.answers an join public.scans s on s.owner_id=an.owner_id and s.id=an.scan_id
   where s.owner_id=uid and s.version_id=p_version and s.student_id=p_student and s.status<>'replaced' and an.question_id=item->>'questionId' order by s.created_at,s.id limit 1;
  if not found or a.status <> 'answered' then pending_count:=pending_count+1;
  elsif a.status='answered' and a.selected=(item->>'correctOptionIndex')::integer then automatic:=automatic+(item->>'score')::numeric; end if;
 end loop;
 if maximum<=0 then raise exception 'El puntaje máximo debe ser positivo'; end if;
 insert into public.results(owner_id,version_id,student_id,automatic_score,manual_score,maximum_score,grade,pending)
 values(uid,p_version,p_student,automatic,manual,maximum,least(maximum,automatic+manual)/maximum*v.scale_maximum,pending_count)
 on conflict(owner_id,version_id,student_id) do update set automatic_score=excluded.automatic_score,manual_score=excluded.manual_score,maximum_score=excluded.maximum_score,grade=excluded.grade,pending=excluded.pending,updated_at=now() returning * into r;
 update public.scans set status=case when pending_count=0 then 'processed' else 'ambiguous' end where owner_id=uid and version_id=p_version and student_id=p_student and status<>'replaced';
 return to_jsonb(r);
end $$;

-- Manual corrections take precedence. Restore pending counts on existing
-- results with active blank readings using the same first-capture rule.
with active as materialized (
  select s.owner_id,s.student_id,s.version_id,s.id,s.page_number,s.created_at
  from public.scans s where s.status <> 'replaced'
), affected as (
  select distinct s.owner_id,s.student_id,s.version_id
  from active s join public.answers a on (a.owner_id,a.scan_id)=(s.owner_id,s.id)
  where a.status='blank'
), first_readings as (
  select distinct on (s.owner_id,s.student_id,s.version_id,a.question_id)
    s.owner_id,s.student_id,s.version_id,a.question_id,a.status
  from active s join affected using(owner_id,student_id,version_id)
  join public.answers a on (a.owner_id,a.scan_id)=(s.owner_id,s.id)
  order by s.owner_id,s.student_id,s.version_id,a.question_id,s.created_at,s.id
), counts as (
  select g.owner_id,g.student_id,g.version_id,
    (select count(*)-count(distinct page_number) from active s
     where (s.owner_id,s.student_id,s.version_id)=(g.owner_id,g.student_id,g.version_id))
    + count(*) filter (where m.question_id is null and
       (i->>'type'='openResponse' or a.status is distinct from 'answered')) as pending
  from affected g join public.versions v on (v.owner_id,v.id)=(g.owner_id,g.version_id)
  cross join lateral jsonb_array_elements(v.items) i
  left join first_readings a on (a.owner_id,a.student_id,a.version_id,a.question_id)=
    (g.owner_id,g.student_id,g.version_id,i->>'questionId')
  left join public.manual_grades m on (m.owner_id,m.student_id,m.version_id,m.question_id)=
    (g.owner_id,g.student_id,g.version_id,i->>'questionId')
  group by g.owner_id,g.student_id,g.version_id
), changed as (
  update public.results r set pending=c.pending,updated_at=now() from counts c
  where (r.owner_id,r.student_id,r.version_id)=(c.owner_id,c.student_id,c.version_id)
    and r.pending<>c.pending
  returning r.owner_id,r.student_id,r.version_id,r.pending
)
update public.scans s set status=case when c.pending>0 then 'ambiguous' else 'processed' end
from changed c where (s.owner_id,s.student_id,s.version_id)=(c.owner_id,c.student_id,c.version_id)
  and s.status<>'replaced';
commit;
