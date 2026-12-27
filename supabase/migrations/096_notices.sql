-- =====================================================================
--  096 お知らせの一覧（右上のベル・2026-12-27 翠くん「UIの右上とかに通知のストックみたいなの」）
--   ・送ったお知らせの列（notify_queue）を、本人が一覧で見返せるようにする（90日ぶん。それより前は今までどおり消える）
--   ・メールも通知も止めている人にも、一覧には必ず残す
--   ・運営からのお知らせ（announcements）も同じ一覧に混ぜて出す
-- =====================================================================
alter table public.notify_queue add column if not exists read_at timestamptz default now();  -- いままでの分は「読んだ」にしておく
alter table public.notify_queue alter column read_at drop default;
create index if not exists idx_notify_queue_user on public.notify_queue (user_id, created_at desc);
-- ベルを最後に開いた時刻。本人も直接は書けない（下の関数だけ）
alter table public.users add column if not exists notices_seen_at timestamptz not null default now();

-- メールも通知も止めている人の分も、列には入れる（一覧のため。どちらにも送らない印で）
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
  insert into public.notify_queue (user_id, kind, subject, body, link, group_key, want_email, want_push)
  values (p_user, p_kind, left(p_subject, 200), left(p_body, 4000), p_link, p_group, e, p);
end;
$$;
revoke all on function public.notify_push(uuid, text, text, text, text, text) from public, anon, authenticated;

-- 一覧。運営からのお知らせは元の表から出すので、列の 'announce' は除く。テストも出さない
create or replace function public.my_notices(p_before timestamptz default null, p_limit integer default 50)
returns table (id uuid, kind text, title text, body text, link text, at timestamptz, unread boolean)
language sql stable security definer set search_path = '' as $$
  with me as (select u.id, u.notices_seen_at from public.users u where u.id = (select auth.uid()))
  select * from (
    select q.id, q.kind, regexp_replace(q.subject, '^【Eizo Maps】', ''), left(q.body, 600), q.link, q.created_at, q.read_at is null
      from public.notify_queue q join me on q.user_id = me.id
     where q.kind not in ('test', 'announce') and q.created_at > now() - interval '90 days'
    union all
    select a.id, 'announce', a.title, left(a.body, 600), '/#newsSection', a.published_at, a.published_at > me.notices_seen_at
      from public.announcements a cross join me
     where a.is_published and a.published_at <= now() and a.published_at > now() - interval '90 days'
  ) x(id, kind, title, body, link, at, unread)
  where p_before is null or x.at < p_before
  order by x.at desc limit greatest(1, least(p_limit, 100));
$$;

-- ベルの数：前にベルを開いてから届いた、まだ読んでいないもの。
-- p_path：いま開いているページ。そのページへのお知らせは、もう見たので「読んだ」にする
create or replace function public.notices_count(p_path text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); seen timestamptz; n integer;
begin
  if me is null then return 0; end if;
  if p_path is not null then
    update public.notify_queue set read_at = now() where user_id = me and read_at is null and link = p_path;
  end if;
  select notices_seen_at into seen from public.users where id = me;
  if seen is null then return 0; end if;
  select (select count(*) from public.notify_queue q where q.user_id = me and q.read_at is null and q.created_at > seen and q.kind not in ('test', 'announce'))
       + (select count(*) from public.announcements a where a.is_published and a.published_at <= now() and a.published_at > seen)
    into n;
  return n;
end;
$$;
-- 一覧を開いた（ベルの数を0にする。1つずつの「まだ読んでいない」印は残る）
create or replace function public.notices_seen()
returns void language sql security definer set search_path = '' as $$
  update public.users set notices_seen_at = now() where id = (select auth.uid());
$$;
-- 1つ読んだ／p_id を空にすると全部読んだ
create or replace function public.notices_read(p_id uuid default null)
returns void language sql security definer set search_path = '' as $$
  update public.notify_queue set read_at = now()
   where user_id = (select auth.uid()) and read_at is null and (p_id is null or id = p_id);
$$;
revoke all on function public.my_notices(timestamptz, integer) from public, anon;
revoke all on function public.notices_count(text) from public, anon;
revoke all on function public.notices_seen() from public, anon;
revoke all on function public.notices_read(uuid) from public, anon;
grant execute on function public.my_notices(timestamptz, integer) to authenticated;
grant execute on function public.notices_count(text) to authenticated;
grant execute on function public.notices_seen() to authenticated;
grant execute on function public.notices_read(uuid) to authenticated;
