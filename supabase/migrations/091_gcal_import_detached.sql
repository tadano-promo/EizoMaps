-- 091: 取り込んだ予定の「つながりを切った」状態（2026-12-16 翠くん）
--  追加の Google アカウントを外したとき、そのアカウントから取り込んだ予定（もともと Google にあった予定）は
--  Google から消さず、Eizo Maps の予定として残してつながりだけ切る。
--  detached … つながりを切った取り込み予定。Google へは書き出さない（同期の対象は null と imported だけ）
alter table public.schedule_events drop constraint if exists schedule_events_google_import_state_check;
alter table public.schedule_events add constraint schedule_events_google_import_state_check
  check (google_import_state is null or google_import_state in ('pending','imported','detached'));

-- 「未同期の予定」の数に、つながりを切った予定（detached）は入れない（ずっと未同期のまま数えられないように）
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
     and coalesce(google_import_state, '') <> 'detached'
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
