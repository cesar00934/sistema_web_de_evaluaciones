-- Match the owner-scoped chronological lists and five newest pending results.
create index if not exists results_owner_recent
  on public.results (owner_id, updated_at desc, id);
create index if not exists results_owner_pending_recent
  on public.results (owner_id, updated_at desc, id) where pending > 0;
