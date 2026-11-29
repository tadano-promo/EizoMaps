-- =====================================================================
--  085: スケジュールを使いやすく（2026-11-29 翠くんが実際の案件で使ってみた感想から）
--  ・種別を増やす：企画・ロケハン・確認・投稿／公開・レポート（「その他」に偏らないように）
--  ・「その他」のときは、種別の名前を自由に入れられる（kind_label）
--  ・案件（大枠）に、期間と「終了日なし（継続）」を持たせる（継続の案件は終わりの日がない）
-- =====================================================================
alter table public.schedule_events drop constraint if exists schedule_events_kind_check;
alter table public.schedule_events add constraint schedule_events_kind_check
  check (kind in ('plan','scout','shoot','edit','review','delivery','publish','report','meeting','hold','other','private'));

alter table public.schedule_events add column if not exists kind_label text
  check (kind_label is null or char_length(kind_label) <= 20);
grant insert (kind_label) on public.schedule_events to authenticated;
grant update (kind_label) on public.schedule_events to authenticated;

alter table public.schedule_projects
  add column if not exists starts_on date,
  add column if not exists ends_on   date,
  add column if not exists ongoing   boolean not null default false;
alter table public.schedule_projects drop constraint if exists schedule_projects_range;
alter table public.schedule_projects add constraint schedule_projects_range
  check (ends_on is null or starts_on is null or ends_on >= starts_on);
grant insert (starts_on, ends_on, ongoing) on public.schedule_projects to authenticated;
grant update (starts_on, ends_on, ongoing) on public.schedule_projects to authenticated;
