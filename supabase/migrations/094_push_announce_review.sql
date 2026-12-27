-- =====================================================================
--  094 「運営からのお知らせ」と「評価」も、スマホの通知とバッジに出す（2026-12-27 翠くん）
--   ・運営からのお知らせ：公開したときに1回だけ。通知だけ（メールは送らない）。見出しを文に入れる
--     → 受け取るのは、通知をオンにして「運営からのお知らせと、おすすめの使い方」を止めていない人
--     → 小さな直しのときは、管理画面で「通知でも知らせる」を外せる
--   ・評価：運営が確かめて公開したときに、評価された人へ（メールと通知）。点数や中身は書かない
-- =====================================================================
alter table public.announcements add column if not exists send_push boolean not null default true;
-- いまあるお知らせは「もう知らせた」にしておく（あとで直したときに、昔のお知らせが届かないように）
alter table public.announcements add column if not exists pushed_at timestamptz default now();
alter table public.announcements alter column pushed_at drop default;
-- 書きこめる列は1つずつ許可する決まり（002）。pushed_at は自動で入るので、許可しない
grant insert (send_push), update (send_push) on public.announcements to authenticated;

create or replace function public.push_on_announcement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- 公開の日時がまだ先のものは送らない。1つのお知らせにつき1回だけ
  if new.is_published and new.send_push and new.pushed_at is null and new.published_at <= now() then
    insert into public.notify_queue (user_id, kind, subject, body, link, want_email, want_push)
    select x.id, 'announce', '運営からのお知らせ', new.title, '/#newsSection', false, true
      from public.users x
     where x.notify_tips and exists (select 1 from public.push_subscriptions s where s.user_id = x.id);
    new.pushed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.push_on_announcement() from public, anon, authenticated;
-- 名前の順に動く：公開日時を入れる trg_announcement_publish のあとに動かす
drop trigger if exists trg_announcement_push on public.announcements;
create trigger trg_announcement_push before insert or update on public.announcements
  for each row execute function public.push_on_announcement();

create or replace function public.notify_on_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status = 'pending') then
    perform public.notify_push(new.reviewee_id, 'review_published', '【Eizo Maps】あなたへの評価が公開されました',
      'あなたへの評価が公開されました。マイページの「評価」で読めます。',
      case when new.reviewer_role = 'creator' then '/mypage/client/#reviews' else '/mypage/#reviews' end);
  end if;
  return null;
end;
$$;
revoke all on function public.notify_on_review() from public, anon, authenticated;
drop trigger if exists trg_review_notify on public.reviews;
create trigger trg_review_notify after insert or update of status on public.reviews
  for each row execute function public.notify_on_review();

-- 通知の文にそのまま使ってよいのは、おすすめの使い方と、運営からのお知らせ（だれでも読める文）だけ
create or replace function public.push_take(p_limit integer default 100)
returns table (sub_id uuid, endpoint text, p256dh text, auth text, kind text, subject text, body text, link text)
language sql security definer set search_path = '' as $$
  with t as (
    update public.notify_queue q set push_done_at = now()
     where q.id in (select n.id from public.notify_queue n
                     where n.want_push and n.push_done_at is null and n.created_at > now() - interval '1 hour'
                     order by n.created_at limit greatest(1, least(p_limit, 200)) for update skip locked)
    returning q.user_id, q.kind, q.subject, q.body, q.link, q.created_at)
  select s.id, s.endpoint, s.p256dh, s.auth, t.kind,
         case when t.kind in ('tip', 'announce') then t.subject end, case when t.kind in ('tip', 'announce') then t.body end, t.link
    from t join public.push_subscriptions s on s.user_id = t.user_id
    join auth.users u on u.id = t.user_id
   where (u.banned_until is null or u.banned_until < now())
     and not exists (select 1 from public.account_withdrawals w where w.user_id = t.user_id and w.restored_at is null)
   order by t.created_at;
$$;
revoke all on function public.push_take(integer) from public, anon, authenticated;
grant execute on function public.push_take(integer) to service_role;
