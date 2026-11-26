create function public.home_activity(p_days integer default 30)
returns jsonb language sql stable security invoker set search_path=''
as $$
with recent as (
 select pending, (updated_at at time zone 'America/Lima')::date as day
 from public.results where owner_id=(select auth.uid())
), daily as (
 select day,count(*) as total from recent
 where day >= (now() at time zone 'America/Lima')::date - (greatest(7,least(90,p_days))-1)
 group by day
)
select jsonb_build_object(
 'total',(select count(*) from recent),
 'pending',(select count(*) from recent where pending>0),
 'questions',(select coalesce(sum(pending),0) from recent where pending>0),
 'activity',coalesce((select jsonb_agg(to_jsonb(daily) order by day) from daily),'[]')
);
$$;
revoke all on function public.home_activity(integer) from public,anon;
grant execute on function public.home_activity(integer) to authenticated;
