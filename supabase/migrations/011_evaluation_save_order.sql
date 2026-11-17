begin;

alter table public.exams add column saved_at timestamptz;
update public.exams set saved_at = created_at;
alter table public.exams alter column saved_at set not null;

create function public.mark_evaluation_saved() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.saved_at := clock_timestamp();
  return new;
end;
$$;

create trigger evaluation_saved_at before insert or update on public.exams
  for each row execute function public.mark_evaluation_saved();

create index exams_active_saved_at on public.exams(owner_id, saved_at desc, id)
  where archived_at is null;

commit;
