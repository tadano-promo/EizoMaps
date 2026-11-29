-- 087: 予定の「場所」に、オンライン会議のURLも入れられるように（2026-11-29 翠くん）
--  Zoom などのURLは 120 文字をこえることがあるので、500 文字までに広げる
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.schedule_events'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%char_length(location)%'
  loop
    execute format('alter table public.schedule_events drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.schedule_events add constraint schedule_events_location_check
  check (location is null or char_length(location) <= 500);
