begin;

lock table public.versions in share row exclusive mode;

create table public.exam_version_counters (
  owner_id uuid not null,
  exam_id text not null,
  next_number integer not null check (next_number >= 0),
  primary key (owner_id, exam_id),
  foreign key (owner_id, exam_id) references public.exams(owner_id, id) on delete cascade
);
alter table public.exam_version_counters enable row level security;
revoke all on public.exam_version_counters from anon, authenticated;

-- Relabel the original series without changing version IDs or custom names.
with numbered as (
  select owner_id, id,
    row_number() over (partition by owner_id, exam_id order by created_at, id) - 1 as num
  from public.versions
  where label ~ '^Original( · Rev\. [0-9]+| [0-9]+)?$'
)
update public.versions v
set label = case when n.num = 0 then 'Original' else 'Original ' || n.num end
from numbered n where v.owner_id = n.owner_id and v.id = n.id;

insert into public.exam_version_counters(owner_id, exam_id, next_number)
select owner_id, exam_id, count(*)::integer
from public.versions
where label ~ '^Original( [0-9]+)?$'
group by owner_id, exam_id;

create function public.assign_original_version_name() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare number integer;
begin
  if new.label is not null then return new; end if;

  insert into public.exam_version_counters as counters(owner_id, exam_id, next_number)
  values (new.owner_id, new.exam_id, 1)
  on conflict (owner_id, exam_id) do update set next_number = counters.next_number + 1
  returning next_number - 1 into number;

  new.label := case when number = 0 then 'Original' else 'Original ' || number end;
  return new;
end;
$$;
revoke all on function public.assign_original_version_name() from public, anon, authenticated;

create trigger assign_original_version_name before insert on public.versions
  for each row execute function public.assign_original_version_name();

commit;
