-- =====================================================================
--  097 運営からのお知らせ：①公開日を先に決めたものも、その時刻に通知する ②大事なものはメールでも1回送れる
--   （2026-12-28 翠くん「お知らせみたいなものを配信して、できればなんか通知とかも送ってあげてみたいな」）
--   ・メールは、管理画面で「メールでも送る」にしたものだけ。メールのお知らせを止めている人には送らない
-- =====================================================================
alter table public.announcements add column if not exists send_email boolean not null default false;
grant insert (send_email), update (send_email) on public.announcements to authenticated;

create or replace function public.push_on_announcement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- 公開の日時がまだ先のものは送らない（その時刻に下の予約が動かす）。1つのお知らせにつき1回だけ
  if new.is_published and new.pushed_at is null and new.published_at <= now() and (new.send_push or new.send_email) then
    if new.send_push then
      insert into public.notify_queue (user_id, kind, subject, body, link, want_email, want_push)
      select x.id, 'announce', '運営からのお知らせ', new.title, '/#newsSection', false, true
        from public.users x
       where x.notify_tips and exists (select 1 from public.push_subscriptions s where s.user_id = x.id);
    end if;
    if new.send_email then
      insert into public.notify_queue (user_id, kind, subject, body, link, want_email, want_push)
      select x.id, 'announce_mail', '【Eizo Maps】' || new.title, coalesce(nullif(btrim(new.body), ''), new.title),
             case when new.link_url ~ '^https://eizo-maps\.com/' then substr(new.link_url, 22) else '/#newsSection' end, true, false
        from public.users x where x.notify_email;
    end if;
    new.pushed_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.push_on_announcement() from public, anon, authenticated;

-- 5分ごとに、公開の時刻になったものを1回だけ動かす（上のきっかけが送る）
select cron.schedule('announce-due', '*/5 * * * *', $cron$
  update public.announcements set pushed_at = null
   where is_published and pushed_at is null and (send_push or send_email)
     and published_at <= now() and published_at > now() - interval '1 day';
$cron$);
-- 094 で「もう知らせた」にしてしまった、まだ公開日の来ていないお知らせを戻す
update public.announcements set pushed_at = null where published_at > now();

-- 一覧と数：メール用の行は、元のお知らせと重なるので出さない
create or replace function public.my_notices(p_before timestamptz default null, p_limit integer default 50)
returns table (id uuid, kind text, title text, body text, link text, at timestamptz, unread boolean)
language sql stable security definer set search_path = '' as $$
  with me as (select u.id, u.notices_seen_at from public.users u where u.id = (select auth.uid()))
  select * from (
    select q.id, q.kind, regexp_replace(q.subject, '^【Eizo Maps】', ''), left(q.body, 600), q.link, q.created_at, q.read_at is null
      from public.notify_queue q join me on q.user_id = me.id
     where q.kind not in ('test', 'announce', 'announce_mail') and q.created_at > now() - interval '90 days'
    union all
    select a.id, 'announce', a.title, left(a.body, 600), '/#newsSection', a.published_at, a.published_at > me.notices_seen_at
      from public.announcements a cross join me
     where a.is_published and a.published_at <= now() and a.published_at > now() - interval '90 days'
  ) x(id, kind, title, body, link, at, unread)
  where p_before is null or x.at < p_before
  order by x.at desc limit greatest(1, least(p_limit, 100));
$$;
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
  select (select count(*) from public.notify_queue q where q.user_id = me and q.read_at is null and q.created_at > seen and q.kind not in ('test', 'announce', 'announce_mail'))
       + (select count(*) from public.announcements a where a.is_published and a.published_at <= now() and a.published_at > seen)
    into n;
  return n;
end;
$$;
