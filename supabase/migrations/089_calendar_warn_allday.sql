-- 089: Google の「終日」の予定とも重なりを確かめるか（2026-11-29 翠くん）
--  毎月のメモ（例：請求書発行期間）を終日で入れている人が多いので、初期は「確かめない」。
--  撮影などを終日で入れている人は、連携の設定でオンにできる。人それぞれ選べるようにする。
alter table public.calendar_links add column if not exists warn_allday boolean not null default false;

create or replace function public.set_calendar_warn_allday(p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'ログインが必要です'; end if;
  update public.calendar_links set warn_allday = coalesce(p_on, false) where user_id = auth.uid();
end;
$$;
revoke all on function public.set_calendar_warn_allday(boolean) from public, anon;
grant execute on function public.set_calendar_warn_allday(boolean) to authenticated;

create or replace function public.my_calendar_link()
 returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare
  l record;
  pending int;
begin
  if auth.uid() is null then
    return null;
  end if;
  select * into l from public.calendar_links where user_id = auth.uid();
  if l.user_id is null then
    return jsonb_build_object('connected', false);
  end if;
  select count(*) into pending
    from public.schedule_events
   where owner_user_id = auth.uid()
     and google_synced_at is null
     and ends_on >= (now() at time zone 'Asia/Tokyo')::date - 1;
  return jsonb_build_object(
    'connected',         l.refresh_token_enc is not null,
    'google_email',      l.google_email,
    'calendar_id',       l.calendar_id,
    'busy_calendar_ids', to_jsonb(l.busy_calendar_ids),
    'push_account_id',   l.push_account_id,
    'sync_push',         l.sync_push,
    'sync_pull',         l.sync_pull,
    'warn_allday',       l.warn_allday,
    'connected_at',      l.connected_at,
    'last_sync_at',      l.last_sync_at,
    'last_sync_error',   l.last_sync_error,
    'pending',           pending,
    'google_busy_days',  (select count(*) from public.google_busy where user_id = auth.uid()),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id,
               'google_email', a.google_email,
               'busy_calendar_ids', to_jsonb(a.busy_calendar_ids),
               'connected_at', a.connected_at,
               'last_sync_error', a.last_sync_error
             ) order by a.connected_at)
        from public.calendar_accounts a
       where a.user_id = auth.uid()
    ), '[]'::jsonb)
  );
end;
$function$;
