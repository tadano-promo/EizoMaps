-- 098 運営からのお知らせメールは、メールアドレスの確認が済んだ人だけに送る
--   （2026-12-28 登録の途中の1人にも送ってしまったため。退会した人の仮のアドレスにも送らない）
create or replace function public.push_on_announcement()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- 公開の日時がまだ先のものは送らない（その時刻に予約が動かす）。1つのお知らせにつき1回だけ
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
        from public.users x join auth.users a on a.id = x.id
       where x.notify_email and a.email_confirmed_at is not null and a.email not like '%withdrawn.invalid';
    end if;
    new.pushed_at := now();
  end if;
  return new;
end;
$$;
