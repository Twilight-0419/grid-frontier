begin;
create table grid_private.daily_games (
  d date not null, game uuid not null, moves jsonb not null, used_steps integer[] not null,
  primary key (d,game)
);
alter table grid_private.daily_games enable row level security;
revoke all on grid_private.daily_games from public,anon,authenticated;
create function public.grid_quota(p_game uuid default null, p_moves jsonb default null, p_step int default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  today date := (now() at time zone 'Asia/Shanghai')::date;
  secret text := current_setting('request.headers',true)::jsonb ->> 'x-grid-save-token';
  n int;
  prior jsonb;
  steps int[];
  reason text;
begin
  if not exists (select 1 from grid_private.save_connection c where c.owner_key=encode(sha256(convert_to('grid-frontier-netlify-v1','UTF8')),'hex') and c.token_sha256=sha256(convert_to(secret,'UTF8'))) then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(702441, today - date '2000-01-01');
  select count(*) into n from grid_private.daily_games where d=today;
  if p_game is not null then
    if p_step is null or p_step not between 1 and 88 or coalesce(jsonb_array_length(p_moves),0) not between 1 and 88 then raise invalid_parameter_value; end if;
    select moves,used_steps into prior,steps from grid_private.daily_games where d=today and game=p_game;
    if not found then
      if n>=10 then reason:='quota';
      else
        insert into grid_private.daily_games values(today,p_game,p_moves,array[p_step]);
        n:=n+1;
      end if;
    elsif exists (select from generate_series(0,least(jsonb_array_length(prior),jsonb_array_length(p_moves))-1) i where prior->i <> p_moves->i) then
      reason:='branch';
    elsif p_step=any(steps) then reason:='repeat';
    else
      update grid_private.daily_games set used_steps=array_append(steps,p_step),
        moves=case when jsonb_array_length(p_moves)>jsonb_array_length(prior) then p_moves else prior end
        where d=today and game=p_game;
    end if;
  end if;
  return jsonb_build_object('remaining',10-n,'issue',reason,'day',today);
end;
$$;
revoke all on function public.grid_quota(uuid,jsonb,int) from public,anon,authenticated;
grant execute on function public.grid_quota(uuid,jsonb,int) to anon;
commit;
