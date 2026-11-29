-- 088: Google の予定の取り込み／当日のお知らせ（2026-11-29 翠くん）
--  ・google_import_state … pending（取り込み中。Google へは書き出さない）／imported（Google の予定を取り込んだもの）
--      取り込んだ予定は、Eizo Maps で消しても Google のもとの予定は消さない。
--  ・notify_day … その予定の当日の朝（日本時間8:00）に、メールで知らせる。予定ごとに入り切りを選べる。
--      同じ日の分は、1人につき1通にまとめる。メールを止めている人には送らない（notify_push が見る）。
alter table public.schedule_events
  add column if not exists google_import_state text check (google_import_state is null or google_import_state in ('pending','imported')),
  add column if not exists notify_day boolean not null default false;

grant insert (notify_day, google_import_state) on public.schedule_events to authenticated;
grant update (notify_day) on public.schedule_events to authenticated;

-- 取り込んだ予定を Eizo Maps で消しても、Google のもとの予定は消さない
create or replace function public.queue_google_delete()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if old.google_event_id is not null and coalesce(old.google_import_state, '') <> 'imported' then
    insert into public.google_delete_queue (user_id, google_event_id, calendar_id, account_id)
    select old.owner_user_id, old.google_event_id,
           coalesce(old.google_calendar_id, l.calendar_id, 'primary'),
           old.google_account_id
      from public.calendar_links l
     where l.user_id = old.owner_user_id;
  end if;
  return old;
end;
$function$;

-- 当日の朝のお知らせ（1人1通にまとめる）
create or replace function public.schedule_day_notify()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Tokyo')::date;
  r record;
  n integer := 0;
  grp text;
begin
  for r in
    select e.owner_user_id as uid,
           count(*) as cnt,
           string_agg(
             '・' || case when e.start_time is null then '終日' else to_char(e.start_time, 'HH24:MI') end
             || '　[' || case e.kind
                  when 'plan' then '企画' when 'scout' then 'ロケハン' when 'shoot' then '撮影' when 'edit' then '編集'
                  when 'review' then '確認' when 'delivery' then '納品' when 'publish' then '投稿・公開' when 'report' then 'レポート'
                  when 'meeting' then '打合せ' when 'hold' then '仮押さえ'
                  when 'other' then coalesce(nullif(btrim(e.kind_label), ''), 'その他')
                  else '予定' end
             || '] ' || coalesce(nullif(btrim(e.title), ''), '（件名なし）')
             || case when nullif(btrim(coalesce(e.location, '')), '') is not null then E'\n　' || left(btrim(e.location), 120) else '' end,
             E'\n' order by e.start_time nulls first, e.created_at) as lines
      from public.schedule_events e
     where e.notify_day and e.starts_on = today
     group by e.owner_user_id
  loop
    grp := 'sched-day:' || to_char(today, 'YYYY-MM-DD');
    if exists (select 1 from public.notify_queue q where q.user_id = r.uid and q.group_key = grp) then continue; end if;
    perform public.notify_push(
      r.uid, 'schedule_today',
      '今日の予定（' || to_char(today, 'FMMM/FMDD') || '・' || r.cnt || '件）',
      '今日の予定です。' || E'\n\n' || r.lines || E'\n\n' || 'お知らせは、予定ごとに入り切りを選べます（予定の編集画面）。',
      '/schedule/', grp);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.schedule_day_notify() from public, anon, authenticated;
grant execute on function public.schedule_day_notify() to service_role;

-- 毎朝8:00（日本時間）= 前日23:00（UTC）
select cron.unschedule('schedule-day-notify') where exists (select 1 from cron.job where jobname = 'schedule-day-notify');
select cron.schedule('schedule-day-notify', '0 23 * * *', $$select public.schedule_day_notify()$$);
