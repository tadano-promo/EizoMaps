-- 086: 繰り返しの予定と、「◯日後」に続く予定（2026-11-29 翠くん）
--  ・繰り返し（毎週・2週間ごと・毎月）は、1回ずつの予定としてまとめて作る（1つずつ動かせる・Google にも1つずつ出る）
--  ・「◯日後」の予定（例：広告開始の3日後・5日後に初動チェック）は、もとの予定からの日数を覚えておき、もとの日を動かしたら一緒に動かせる
--  series_id   … まとめて作った予定に同じ番号を付ける
--  series_role … repeat（繰り返しの1回）／base（もとの予定）／follow（◯日後の予定）
--  series_offset … follow のとき、もとの予定の開始日から何日後か
alter table public.schedule_events
  add column if not exists series_id uuid,
  add column if not exists series_role text check (series_role is null or series_role in ('repeat','base','follow')),
  add column if not exists series_offset integer check (series_offset is null or (series_offset between 1 and 366));
create index if not exists idx_schedule_events_series on public.schedule_events (series_id) where series_id is not null;
grant insert (series_id, series_role, series_offset) on public.schedule_events to authenticated;
grant update (series_id, series_role, series_offset) on public.schedule_events to authenticated;
