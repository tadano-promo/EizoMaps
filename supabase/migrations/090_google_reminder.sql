-- 090: 当日のお知らせを、メールではなく Google カレンダーの通知にする（2026-11-29 翠くん）
--  g_reminder … Google カレンダーに書き出すときの通知
--    null      … Google の初期設定のまま（今までどおり）
--    'none'    … 通知しない
--    '10' '30' '60' … 何分前
--    'morning' … 当日の朝（時間のある予定は 8:00。終日の予定は当日 0:00）
--    'eve'     … 前日の夜 21:00
--  メールの「当日の朝のお知らせ」（088）はやめる。notify_day の列は残すが使わない。
alter table public.schedule_events
  add column if not exists g_reminder text check (g_reminder is null or g_reminder in ('none','10','30','60','morning','eve'));
grant insert (g_reminder) on public.schedule_events to authenticated;
grant update (g_reminder) on public.schedule_events to authenticated;

-- 通知を変えたら、Google にもう一度書き出す
create or replace function public.mark_schedule_unsynced()
 returns trigger language plpgsql set search_path to ''
as $function$
begin
  if (new.title, new.note, new.location, new.starts_on, new.ends_on,
      new.start_time, new.end_time, new.kind, new.g_reminder)
     is distinct from
     (old.title, old.note, old.location, old.starts_on, old.ends_on,
      old.start_time, old.end_time, old.kind, old.g_reminder) then
    new.google_synced_at := null;
  end if;
  return new;
end;
$function$;

-- メールでの当日のお知らせは止める
select cron.unschedule('schedule-day-notify') where exists (select 1 from cron.job where jobname = 'schedule-day-notify');
update public.schedule_events set notify_day = false where notify_day;
