-- =====================================================================
--  095 お知らせを、たまるのを待たずにすぐ送る（2026-12-27 翠くん「通知までの時間が長くて待ってる時間が長い」）
--   ・今までは1分ごとの予約だけ → 最大1分待っていた。列に入ったら、その場で関数を呼ぶ（数秒で届く）
--   ・1分ごとの予約は、呼び出しが失敗したときの控えとして残す
--   ・2回呼ばれても、同じものは1回しか送らない（push_take・notify_take が取った時点で印を付ける）
-- =====================================================================
create or replace function public.notify_kick()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  -- 呼び方（住所と鍵）は1分ごとの予約と同じものを使う。2か所に書かない。送るものがないときは何もしない
  select command into c from cron.job where jobname = 'email-notify' and active;
  if c is not null then execute c; end if;
  return null;
exception when others then
  return null;   -- ここで失敗しても、依頼やメッセージの保存は止めない（1分ごとの予約が拾う）
end;
$$;
revoke all on function public.notify_kick() from public, anon, authenticated;
drop trigger if exists trg_notify_kick on public.notify_queue;
create trigger trg_notify_kick after insert on public.notify_queue
  for each statement execute function public.notify_kick();
