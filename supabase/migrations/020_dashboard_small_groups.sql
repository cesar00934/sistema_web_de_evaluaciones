create or replace function public.academic_dashboard(p_area text, p_bimester text, p_grade text, p_section text,
 p_student text, p_version text, p_pending boolean, p_from timestamptz, p_until timestamptz, p_threshold numeric)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with filtered as materialized (
 select r.*,v.exam_id,v.items,v.questions,e.area,s.grade as class,s.section,
        100*r.grade/v.scale_maximum as pct,
        date_trunc('month', dates.first_scan at time zone 'America/Lima')::date as month
 from results r join versions v on (v.owner_id,v.id)=(r.owner_id,r.version_id)
 join exams e on (e.owner_id,e.id)=(v.owner_id,v.exam_id)
 join students s on (s.owner_id,s.id)=(r.owner_id,r.student_id)
 left join lateral (select min(sc.created_at) as first_scan,
   bool_or((p_from is null or sc.created_at>=p_from) and (p_until is null or sc.created_at<p_until)) as matches
   from scans sc where (sc.owner_id,sc.version_id,sc.student_id)=(r.owner_id,r.version_id,r.student_id) and sc.status<>'replaced') dates on true
 where r.owner_id=auth.uid() and (p_area='' or e.area=p_area) and (p_bimester='' or e.bimester=p_bimester)
 and (p_grade='' or s.grade=p_grade) and (p_section='' or s.section=p_section)
 and (p_student='' or s.id=p_student) and (p_version='' or v.id=p_version)
 and (not p_pending or r.pending>0) and ((p_from is null and p_until is null) or dates.matches)
), confirmed as (select * from filtered where pending=0),
 measures as (
 select nullif(trim(i->>'topic'),'') topic, coalesce(nullif(trim(q->>'competency'),''),'Sin competencia registrada') competency,
 coalesce(m.score,case when a.status='answered' and a.selected=(i->>'correctOptionIndex')::int then (i->>'score')::numeric else 0 end) earned,
 (i->>'score')::numeric possible, coalesce(nullif(f.class,''),'Sin grado') class, f.student_id
 from confirmed f cross join lateral jsonb_array_elements(f.items) i
 left join lateral (select question as q from jsonb_array_elements(f.questions) question where question->>'id'=regexp_replace(i->>'questionId','#[0-9]+$','') limit 1) original on true
 left join manual_grades m on (m.owner_id,m.version_id,m.student_id,m.question_id)=(f.owner_id,f.version_id,f.student_id,i->>'questionId')
 left join lateral (select an.selected,an.status from scans sc join answers an on (an.owner_id,an.scan_id)=(sc.owner_id,sc.id)
 where (sc.owner_id,sc.version_id,sc.student_id)=(f.owner_id,f.version_id,f.student_id) and sc.status<>'replaced' and an.question_id=i->>'questionId' order by sc.created_at,sc.id limit 1) a on true
 where (i->>'score')::numeric>0 and (m.score is not null or a.status in ('answered','blank'))
), dimensions as (
 select kind,name,round(100*sum(earned)/sum(possible),1) value,count(*) n
 from measures cross join lateral (values ('topic',topic),('competency',competency)) dim(kind,name)
 where name is not null group by kind,name
), cohorts as (select coalesce(nullif(class,''),'Sin grado') name,coalesce(nullif(section,''),'Sin sección') section,round(avg(pct),1) value,count(*) n from confirmed group by 1,2),
 heat as (select class,topic,round(100*sum(earned)/sum(possible),1) value,count(distinct student_id) n from measures where topic is not null group by class,topic)
select jsonb_build_object('total',(select count(*) from filtered),'pending',(select count(*) from filtered where pending>0),
 'average',round(avg(pct),1),'students',(select count(distinct student_id) from filtered),'exams',(select count(distinct exam_id) from filtered),'passed',count(*) filter(where pct>=greatest(0,least(100,p_threshold))),
 'courses',coalesce((select jsonb_agg(t order by value desc,name) from (select coalesce(nullif(area,''),'Sin área') name,round(avg(pct),1) value,count(*) n from confirmed group by 1)t),'[]'),
 'groups',coalesce((select jsonb_agg(cohorts order by name,section) from cohorts),'[]'),
 'trend',coalesce((select jsonb_agg(t order by name) from (select to_char(month,'YYYY-MM') name,round(avg(pct),1) value,count(*) n from confirmed where month is not null group by month)t),'[]'),
 'distribution',coalesce((select jsonb_object_agg(bucket,n) from (select least(9,floor(pct/10)::int) bucket,count(*) n from confirmed group by 1)t),'{}'),
 'dimensions',coalesce((select jsonb_agg(dimensions order by value,name) from dimensions),'[]'),
 'heat',coalesce((select jsonb_agg(heat order by class,topic) from heat),'[]'))
 from confirmed;
$$;
revoke all on function public.academic_dashboard(text,text,text,text,text,text,boolean,timestamptz,timestamptz,numeric) from public,anon;
grant execute on function public.academic_dashboard(text,text,text,text,text,text,boolean,timestamptz,timestamptz,numeric) to authenticated;
