begin;

alter table grid_private.save_connection
  drop column single_row,
  add primary key (token_sha256),
  add column owner_key text check (owner_key ~ '^[a-f0-9]{64}$');

create or replace function public.grid_save(
  p_owner text, p_id uuid default null, p_revision integer default null, p_snapshot jsonb default null
)
returns table (id uuid, revision integer, snapshot jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
begin
  if not exists (
    select 1 from grid_private.save_connection c
    where c.token_sha256 = sha256(convert_to(coalesce(request_headers ->> 'x-grid-save-token', ''), 'UTF8'))
      and (c.owner_key is null or c.owner_key = p_owner)
  ) then
    raise insufficient_privilege using message = 'Invalid game storage credential';
  end if;

  if p_revision is null then
    return query select m.id, m.revision, m.snapshot
      from public.grid_matches m
      where m.owner_key = p_owner and (p_id is null or m.id = p_id)
      order by m.updated_at desc limit 1;
  elsif p_revision = 0 then
    return query insert into public.grid_matches as m (id, owner_key, revision, snapshot)
      values (p_id, p_owner, 1, p_snapshot)
      on conflict on constraint grid_matches_pkey do nothing
      returning m.id, m.revision, m.snapshot;
  else
    return query update public.grid_matches m
      set revision = p_revision + 1, snapshot = p_snapshot, updated_at = now()
      where m.id = p_id and m.owner_key = p_owner and m.revision = p_revision
      returning m.id, m.revision, m.snapshot;
  end if;
end;
$$;

commit;
