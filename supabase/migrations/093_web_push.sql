-- =====================================================================
--  093 スマホの通知（ホーム画面に置くアプリ型・2026-12-27 翠くん）
--   ・メールのほかに、スマホの画面にもお知らせを出せるようにする（本人が「オンにする」を押した端末だけ）
--   ・通知の文には、相手の名前・金額・本文を入れない（鍵のかかった画面で他の人に見えるため）。文は関数 notify が種類ごとに決める
--   ・おすすめの使い方を、2週間に1回まで、通知をオンにした人だけに送る（メールでは送らない・本人が止められる）
--   ・送る間かくを5分 → 1分にする。送るものがあるときだけ関数を呼ぶ
-- =====================================================================

-- ---- 端末ごとの送り先 ----
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique check (char_length(endpoint) <= 1000),
  p256dh      text not null check (char_length(p256dh) between 80 and 100),
  auth        text not null check (char_length(auth) between 20 and 30),
  device      text check (char_length(device) <= 40),
  created_at  timestamptz not null default now(),
  seen_at     timestamptz not null default now(),
  fails       smallint not null default 0
);
alter table public.push_subscriptions enable row level security;
alter table public.push_subscriptions force row level security;
revoke all on public.push_subscriptions from anon, authenticated;
create index if not exists idx_push_subscriptions_user on public.push_subscriptions (user_id);

-- 送り先として認めるのは、Apple・Google・Mozilla・Microsoft の通知の窓口だけ（ほかの住所へ送らせないため）
create or replace function public.push_endpoint_ok(p text)
returns boolean language sql immutable set search_path = '' as $$
  select p ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[^\s]+$';
$$;
revoke all on function public.push_endpoint_ok(text) from public, anon, authenticated;

-- この端末を登録する。同じ端末で別の人がログインしたら、その人のものに付け替える（前の人のお知らせが出ないように）
create or replace function public.push_register(p_endpoint text, p_p256dh text, p_auth text, p_device text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'ログインしてください'; end if;
  if not coalesce(public.push_endpoint_ok(p_endpoint), false) then raise exception 'この端末には通知を送れません'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (me, p_endpoint, p_p256dh, p_auth, left(p_device, 40))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    device = excluded.device, seen_at = now(), fails = 0;
  -- 1人10台まで（古いものから外す）
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where user_id = me order by seen_at desc, id offset 10);
end;
$$;
create or replace function public.push_unregister(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = (select auth.uid());
$$;
revoke all on function public.push_register(text, text, text, text) from public, anon;
revoke all on function public.push_unregister(text) from public, anon;
grant execute on function public.push_register(text, text, text, text) to authenticated;
grant execute on function public.push_unregister(text) to authenticated;

-- 関数が、作った鍵をしまえるようにする
grant select, insert on public.app_internal to service_role;

-- 通知の鍵の「公開してよい側」。鍵そのものは関数 notify が最初に動いたときに自分で作り、app_internal にしまう（人は見ない）
create or replace function public.push_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select value::json ->> 'pub' from public.app_internal where key = 'vapid';
$$;
revoke all on function public.push_public_key() from public, anon;
grant execute on function public.push_public_key() to authenticated;

-- ---- おすすめの使い方を受け取るか ----
alter table public.users add column if not exists notify_tips boolean not null default true;
grant update (notify_tips) on public.users to authenticated;

-- ---- 送る列（メールと通知を別々に数える） ----
alter table public.notify_queue add column if not exists want_email   boolean not null default true;
alter table public.notify_queue add column if not exists want_push    boolean not null default false;
alter table public.notify_queue add column if not exists push_done_at timestamptz;
alter table public.notify_queue add column if not exists last_try_at  timestamptz;
drop index if exists public.idx_notify_queue_unsent;
create index if not exists idx_notify_queue_mail_wait on public.notify_queue (created_at) where want_email and sent_at is null;
create index if not exists idx_notify_queue_push_wait on public.notify_queue (created_at) where want_push and push_done_at is null;

-- 1通入れる。メールは今までどおり（止めていれば送らない・同じやり取りは30分に1通）。
-- 通知は、オンにした端末があれば毎回出す（同じやり取りの通知は、画面の上では1つにまとまる）
create or replace function public.notify_push(p_user uuid, p_kind text, p_subject text, p_body text, p_link text, p_group text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e boolean; p boolean;
begin
  if p_user is null then return; end if;
  e := not exists (select 1 from public.users where id = p_user and notify_email = false);
  p := exists (select 1 from public.push_subscriptions where user_id = p_user);
  if e and p_group is not null and exists (
       select 1 from public.notify_queue where group_key = p_group and user_id = p_user and want_email and created_at > now() - interval '30 minutes') then
    e := false;
  end if;
  if not e and not p then return; end if;
  insert into public.notify_queue (user_id, kind, subject, body, link, group_key, want_email, want_push)
  values (p_user, p_kind, left(p_subject, 200), left(p_body, 4000), p_link, p_group, e, p);
end;
$$;
revoke all on function public.notify_push(uuid, text, text, text, text, text) from public, anon, authenticated;

-- メール：まだのものを取る（1分ごとになったので、失敗したものは前に試してから5分以上あけてやり直す。
-- 送っている途中のものを次の回が取って、同じメールが2通届くのも防ぐ）
create or replace function public.notify_take(p_limit integer default 50)
returns table (id uuid, user_id uuid, kind text, subject text, body text, link text)
language sql security definer set search_path = '' as $$
  update public.notify_queue q set tries = q.tries + 1, last_try_at = now()
   where q.id in (select n.id from public.notify_queue n
                   where n.want_email and n.sent_at is null and n.tries < 5
                     and (n.last_try_at is null or n.last_try_at < now() - interval '5 minutes')
                   order by n.created_at limit greatest(1, least(p_limit, 200)) for update skip locked)
  returning q.id, q.user_id, q.kind, q.subject, q.body, q.link;
$$;
revoke all on function public.notify_take(integer) from public, anon, authenticated;
grant execute on function public.notify_take(integer) to service_role;

-- 通知：まだのものを取る（取った時点で「済み」にする＝同じ通知を2回出さない）。1時間より古いものは出さない。
-- 退会の手続き中・ログインを止めた人には出さない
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
         case when t.kind = 'tip' then t.subject end, case when t.kind = 'tip' then t.body end, t.link
    from t join public.push_subscriptions s on s.user_id = t.user_id
    join auth.users u on u.id = t.user_id
   where (u.banned_until is null or u.banned_until < now())
     and not exists (select 1 from public.account_withdrawals w where w.user_id = t.user_id and w.restored_at is null)
   order by t.created_at;
$$;
-- 送った結果。端末から消えていたら送り先も消す。続けて10回失敗したものも消す
create or replace function public.push_result(p_sub uuid, p_result text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_result = 'ok' then update public.push_subscriptions set fails = 0 where id = p_sub;
  elsif p_result = 'gone' then delete from public.push_subscriptions where id = p_sub;
  else
    update public.push_subscriptions set fails = fails + 1 where id = p_sub;
    delete from public.push_subscriptions where id = p_sub and fails >= 10;
  end if;
end;
$$;
revoke all on function public.push_take(integer) from public, anon, authenticated;
revoke all on function public.push_result(uuid, text) from public, anon, authenticated;
grant execute on function public.push_take(integer) to service_role;
grant execute on function public.push_result(uuid, text) to service_role;

-- 「ためしに1通送る」（1分に1回まで・自分の端末だけ）
create or replace function public.push_test()
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'ログインしてください'; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = me) then raise exception '先に「お知らせをオンにする」を押してください'; end if;
  if exists (select 1 from public.notify_queue where user_id = me and kind = 'test' and created_at > now() - interval '1 minute') then
    raise exception '1分ほど待ってから、もう一度押してください'; end if;
  insert into public.notify_queue (user_id, kind, subject, body, link, want_email, want_push)
  values (me, 'test', 'テスト', 'テスト', '/app/', false, true);
end;
$$;
revoke all on function public.push_test() from public, anon;
grant execute on function public.push_test() to authenticated;

-- ---- おすすめの使い方 ----
create table if not exists public.push_tips (
  id        text primary key,
  audience  text not null check (audience in ('creator', 'client')),
  sort      smallint not null,
  title     text not null check (char_length(title) <= 40),
  body      text not null check (char_length(body) <= 120),
  link      text not null check (link ~ '^/'),
  active    boolean not null default true
);
create table if not exists public.push_tip_log (
  user_id  uuid not null references auth.users(id) on delete cascade,
  tip_id   text not null references public.push_tips(id) on delete cascade,
  sent_at  timestamptz not null default now(),
  primary key (user_id, tip_id)
);
alter table public.push_tips enable row level security;     alter table public.push_tips force row level security;
alter table public.push_tip_log enable row level security;  alter table public.push_tip_log force row level security;
revoke all on public.push_tips, public.push_tip_log from anon, authenticated;

insert into public.push_tips (id, audience, sort, title, body, link) values
  ('cr_work',     'creator', 1, '作品を1つ載せてみませんか', 'YouTube などの URL を貼るだけで、ポートフォリオができます。', '/mypage/portfolio.html'),
  ('cr_schedule', 'creator', 2, '次の撮影日を入れておきませんか', 'スケジュールに入れておくと、納期や予定をホームですぐ確かめられます。', '/schedule/'),
  ('cr_stock',    'creator', 3, '営業先ごとに、見せる作品を変えられます', 'ストックページを使うと、相手に合わせた作品だけを1つのリンクで送れます。', '/mypage/stock.html'),
  ('cr_check',    'creator', 4, '見積もりを送る前に、抜けを確かめられます', '修正の回数や素材の使える範囲など、書き忘れやすい項目を調べます。', '/estimate/check/'),
  ('cr_jobs',     'creator', 5, '募集をのぞいてみませんか', '気になる募集があれば、金額と納期をつけて提案を送れます。', '/jobs/'),
  ('cl_quick',    'client',  1, 'まず、予算の目安を出してみませんか', 'つくりたい動画を選ぶだけで、だいたいの金額がわかります。', '/estimate/quick/'),
  ('cl_post',     'client',  2, 'だれに頼むか決まっていなくても大丈夫です', '募集を出すと、クリエイターから金額と納期つきで提案が届きます。', '/jobs/new.html'),
  ('cl_check',    'client',  3, '届いた見積もりの抜けを確かめられます', '修正の回数や素材の使える範囲など、あとでもめやすい項目を調べます。', '/estimate/check/?as=receive')
on conflict (id) do nothing;

-- もう使っている機能のおすすめは送らない
create or replace function public.push_tip_done(p_user uuid, p_tip text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case p_tip
    when 'cr_work'     then exists (select 1 from public.portfolios x join public.creators c on c.id = x.creator_id where c.user_id = p_user)
    when 'cr_schedule' then exists (select 1 from public.schedule_events x where x.owner_user_id = p_user)
    when 'cl_post'     then exists (select 1 from public.job_posts x join public.clients c on c.id = x.client_id where c.user_id = p_user)
    else false end;
$$;
revoke all on function public.push_tip_done(uuid, text) from public, anon, authenticated;

-- 1人に1つだけ入れる。登録から3日たった人・前のおすすめから13日たった人だけ。全部送り終わったら、もう送らない
create or replace function public.push_tips_enqueue()
returns integer language plpgsql security definer set search_path = '' as $$
declare u record; t public.push_tips; n integer := 0;
begin
  for u in
    select x.id, x.account_type from public.users x
     where x.notify_tips and x.created_at < now() - interval '3 days'
       and exists (select 1 from public.push_subscriptions s where s.user_id = x.id)
       and not exists (select 1 from public.push_tip_log l where l.user_id = x.id and l.sent_at > now() - interval '13 days')
  loop
    select p.* into t from public.push_tips p
     where p.active and (u.account_type::text = 'both' or p.audience = u.account_type::text)
       and not exists (select 1 from public.push_tip_log l where l.user_id = u.id and l.tip_id = p.id)
       and not public.push_tip_done(u.id, p.id)
     order by p.sort, p.audience desc limit 1;
    if not found then continue; end if;
    insert into public.push_tip_log (user_id, tip_id) values (u.id, t.id);
    insert into public.notify_queue (user_id, kind, subject, body, link, want_email, want_push)
    values (u.id, 'tip', t.title, t.body, t.link, false, true);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.push_tips_enqueue() from public, anon, authenticated;

-- ---- 予約実行 ----
-- 1分ごと。送るものがあるとき（または、まだ鍵がないとき）だけ関数を呼ぶ
select cron.schedule('email-notify', '* * * * *', $cron$
  select net.http_post(
    url     := 'https://buquisjkkwvekoyuuxjx.supabase.co/functions/v1/notify',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ1cXVpc2pra3d2ZWtveXV1eGp4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODkyMTU2NjQsImV4cCI6MjEwNDc5MTY2NH0.jPkr8vQycg3ICajTPVcY8ltfb8evK26fYHvfb-FrU3c',
      'x-cron-key',    (select value from public.app_internal where key = 'notify_cron')
    ),
    body    := '{"action":"cron"}'::jsonb,
    timeout_milliseconds := 60000
  )
  where not exists (select 1 from public.app_internal where key = 'vapid')
     or exists (select 1 from public.notify_queue where want_email and sent_at is null and tries < 5
                  and (last_try_at is null or last_try_at < now() - interval '5 minutes'))
     or exists (select 1 from public.notify_queue where want_push and push_done_at is null and created_at > now() - interval '1 hour');
$cron$);
-- 片付け（前は関数 notify の中でしていた。送るものが無い時間は関数を呼ばなくなったので、ここで動かす）
select cron.schedule('notify-cleanup', '41 18 * * *', $cron$ select public.notify_cleanup(); $cron$);
-- おすすめの使い方：毎週火曜の昼 12:17（日本時間）に見て、前から2週間たった人にだけ送る
select cron.schedule('push-tips', '17 3 * * 2', $cron$ select public.push_tips_enqueue(); $cron$);
