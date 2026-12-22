create table public.grid_matches (
  id uuid primary key,
  owner_key text not null check (length(owner_key) = 64),
  revision integer not null check (revision > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  updated_at timestamptz not null default now()
);

create index grid_matches_owner_recent on public.grid_matches (owner_key, updated_at desc);

alter table public.grid_matches enable row level security;
revoke all on public.grid_matches from public, anon, authenticated;
grant select, insert, update on public.grid_matches to service_role;
