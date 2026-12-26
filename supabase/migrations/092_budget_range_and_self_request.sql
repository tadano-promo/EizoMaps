/* 092（2026-12-23）全体の見回りで見つけた直し
   1) 予算を幅（〜10万円 など）で選んだ依頼を「この内容で受ける」と、幅の下の額（〜10万円なら0円）で決まってしまうのを止める
   2) 自分のページに自分で依頼できないようにする
   3) 依頼を1回送ると、メールが2通（依頼・メッセージ）届いていたのを1通にする */

create or replace function public.budget_range_label(v numeric) returns text
language sql immutable set search_path = '' as $$
  select case v when 0 then '〜10万円' when 100000 then '10〜30万円' when 300000 then '30〜50万円'
                when 500000 then '50〜100万円' when 1000000 then '100〜300万円' when 3000000 then '300万円〜' end
$$;
revoke execute on function public.budget_range_label(numeric) from public, anon;
grant execute on function public.budget_range_label(numeric) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.project_respond(p_project uuid, p_action text, p_amount integer DEFAULT NULL::integer, p_due date DEFAULT NULL::date, p_note text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.projects;
  amt_txt text; due_txt text;
begin
  select * into p from public.projects where id = p_project for update;
  if not found then raise exception 'この案件は見つかりません'; end if;
  if public.project_my_role(p_project) is distinct from 'creator' then
    raise exception '返事ができるのは、依頼を受けたクリエイターだけです';
  end if;
  if p.status not in ('offered','proposed') then
    raise exception 'この案件には、もう返事ができません（いまの状態: %）', p.status;
  end if;
  p_note := nullif(btrim(coalesce(p_note, '')), '');

  if p_action = 'accept' then
    -- 依頼フォームの予算は幅で選ぶ（保存しているのは幅の下の額）。そのまま受けると「〜10万円」が0円になるので、金額を入れてもらう
    if p.budget_amount is null or public.budget_range_label(p.budget_amount) is not null then
      raise exception '金額が1つに決まっていない依頼なので、金額を入れて「条件を提案する」から返事をしてください';
    end if;
    update public.projects
       set status = 'proposed', terms_amount = p.budget_amount, terms_due_on = p.due_on,
           terms_note = p_note, terms_at = now()
     where id = p_project;
    p_amount := p.budget_amount; p_due := p.due_on;
  elsif p_action = 'propose' then
    if p_amount is null then
      raise exception '金額を入れてください（決めにくいときは、だいたいの金額と、中身の欄に「〇〇なら△△円」のように書いてください）';
    end if;
    if p_amount < 0 or p_amount > 1000000000 then raise exception '金額が正しくありません'; end if;
    if p_due is not null and p_due < current_date then raise exception '納期が過ぎた日になっています'; end if;
    update public.projects
       set status = 'proposed', terms_amount = p_amount, terms_due_on = p_due,
           terms_note = p_note, terms_at = now()
     where id = p_project;
  elsif p_action = 'decline' then
    update public.projects
       set status = 'declined', declined_reason = left(p_note, 500), declined_at = now()
     where id = p_project;
  else
    raise exception '使えない返事です';
  end if;

  amt_txt := coalesce(to_char(p_amount, 'FM999,999,999,999') || '円（税込）', '相談');
  due_txt := coalesce(to_char(p_due, 'YYYY/MM/DD'), '相談');
  insert into public.project_messages (project_id, sender_id, body)
  values (p_project, auth.uid(),
    case p_action
      when 'accept'  then '【返事】ご希望の条件のまま受けます。' || chr(10)
                          || '金額：' || amt_txt || chr(10) || '納期：' || due_txt
                          || coalesce(chr(10) || 'ひとこと：' || p_note, '') || chr(10)
                          || '→ クライアントさんが「この条件で始める」を押すと、仕事が始まります。'
      when 'propose' then '【条件の提案】' || chr(10)
                          || '金額：' || amt_txt
                          || case when p.budget_amount is null then '（ご予算：未定）'
                                  when p.budget_amount = p_amount and public.budget_range_label(p.budget_amount) is null then '（ご予算のまま）'
                                  when public.budget_range_label(p.budget_amount) is not null then '（ご予算：' || public.budget_range_label(p.budget_amount) || '）'
                                  else '（ご予算 ' || to_char(p.budget_amount, 'FM999,999,999,999') || '円から変更）' end || chr(10)
                          || '納期：' || due_txt
                          || case when p.due_on is null or p_due is null then ''
                                  when p.due_on = p_due then '（ご希望のまま）'
                                  else '（ご希望 ' || to_char(p.due_on, 'YYYY/MM/DD') || ' から変更）' end
                          || coalesce(chr(10) || '中身：' || p_note, '') || chr(10)
                          || '→ クライアントさんが「この条件で始める」を押すと、仕事が始まります。'
      else '【返事】今回はお断りします。' || coalesce(chr(10) || p_note, '')
    end);
  return (select status from public.projects where id = p_project);
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_on_project_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.projects; cu uuid; ku uuid; to_user uuid; from_name text;
begin
  if new.body like '【%' then return null; end if;
  select * into p from public.projects where id = new.project_id;
  -- 依頼を送ったときに自動で入る1通目は「依頼が届きました」のメールと重なるので、別のメールは送らない
  if new.body = p.description and new.created_at < p.created_at + interval '2 minutes'
     and not exists (select 1 from public.project_messages m where m.project_id = p.id and m.id <> new.id) then
    return null;
  end if;
  select user_id into cu from public.clients where id = p.client_id;
  select user_id into ku from public.creators where id = p.creator_id;
  if new.sender_id = cu then to_user := ku; from_name := public.notify_name_client(p.client_id);
  else to_user := cu; from_name := public.notify_name_creator(p.creator_id); end if;
  perform public.notify_push(to_user, 'project_message', '【Eizo Maps】' || from_name || ' さんからメッセージが届きました',
    from_name || ' さんから、案件「' || p.title || '」にメッセージが届きました。' || chr(10) || chr(10)
    || left(new.body, 300) || case when char_length(new.body) > 300 then '…' else '' end,
    '/projects/?id=' || p.id, 'pm:' || p.id);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_on_project()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cu uuid; ku uuid; cn text; kn text; link text;
begin
  select user_id into cu from public.clients where id = new.client_id;
  select user_id into ku from public.creators where id = new.creator_id;
  cn := public.notify_name_client(new.client_id);
  kn := public.notify_name_creator(new.creator_id);
  link := '/projects/?id=' || new.id;

  if tg_op = 'INSERT' then
    if new.status = 'offered' then
      perform public.notify_push(ku, 'project_offered', '【Eizo Maps】' || cn || ' さんから依頼が届きました',
        cn || ' さんから依頼が届きました。' || chr(10) || '案件：' || new.title || chr(10) || chr(10)
        || '案件のページで「条件を提案する」「お断りする」から返事をしてください。', link);
    elsif new.status = 'proposed' and new.origin = 'board' then
      perform public.notify_push(ku, 'job_chosen', '【Eizo Maps】あなたの提案が選ばれました',
        '募集「' || new.title || '」で、あなたの提案が選ばれました。' || chr(10) || chr(10)
        || 'クライアントさんが条件を確かめて「この条件で始める」を押すと、仕事が始まります。案件のページから、メッセージも送れます。', link);
    end if;
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'offered' then
    perform public.notify_push(ku, 'project_offered', '【Eizo Maps】' || cn || ' さんから依頼が届きました',
      cn || ' さんから依頼が届きました。' || chr(10) || '案件：' || new.title || chr(10) || chr(10)
      || '案件のページで返事をしてください。', link);
  elsif new.status = 'proposed' then
    perform public.notify_push(cu, 'project_proposed', '【Eizo Maps】' || kn || ' さんから返事が届きました',
      kn || ' さんから、依頼への返事（条件）が届きました。' || chr(10) || '案件：' || new.title || chr(10)
      || '金額：' || coalesce(to_char(new.terms_amount, 'FM999,999,999,999') || '円（税込）', '相談') || chr(10)
      || '納期：' || coalesce(to_char(new.terms_due_on, 'YYYY/MM/DD'), '相談') || chr(10) || chr(10)
      || 'この条件でよければ、案件のページで「この条件で始める」を押してください。', link);
  elsif new.status = 'declined' then
    perform public.notify_push(cu, 'project_declined', '【Eizo Maps】' || kn || ' さんから返事が届きました',
      kn || ' さんは、今回の依頼をお断りしました。' || chr(10) || '案件：' || new.title || chr(10) || chr(10)
      || 'ほかのクリエイターを探すか、募集を出すこともできます。', link);
  elsif new.status = 'in_progress' then
    perform public.notify_push(ku, 'project_started', '【Eizo Maps】仕事が始まりました',
      cn || ' さんが「この条件で始める」を押しました。仕事が始まります。' || chr(10) || '案件：' || new.title, link);
  elsif new.status = 'delivered' then
    perform public.notify_push(cu, 'project_delivered', '【Eizo Maps】' || kn || ' さんが納品済みにしました',
      kn || ' さんが「納品済み」にしました。' || chr(10) || '案件：' || new.title || chr(10) || chr(10)
      || '中身を確かめて、お支払いが済んだら「入金済みにする」を押してください。評価も書けるようになりました。', link);
  elsif new.status = 'paid' then
    perform public.notify_push(ku, 'project_paid', '【Eizo Maps】入金済みになりました',
      cn || ' さんが「入金済み」にしました。' || chr(10) || '案件：' || new.title || chr(10) || chr(10)
      || 'よければ、案件のページから相手を評価してください。', link);
  elsif new.status = 'cancelled' then
    perform public.notify_push(case when public.project_my_role(new.id) = 'client' then ku else cu end,
      'project_cancelled', '【Eizo Maps】案件がキャンセルされました',
      '案件「' || new.title || '」がキャンセルされました。', link);
  end if;
  return null;
end;
$function$;

drop policy if exists projects_insert_client on public.projects;
create policy projects_insert_client on public.projects for insert to authenticated
  with check (client_id = public.my_client_id() and public.creator_is_published(creator_id)
              and creator_id is distinct from public.my_creator_id());
