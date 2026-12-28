-- 099 「いまの星」と「これまでの評価」を分ける（2026-12-28 翠くんOK：見本の形）
-- ・いまの星：直近1年の評価の平均。古い評価が外れるのは 1月・4月・7月・10月の1日（日本時間）。3件そろうまでは数字を出さない
-- ・これまでの評価：公開中の評価すべての平均と件数。消えない
-- ・クリエイターへの評価には、項目ごとの星（仕上がり・段取り・連絡）を足せる（任意）

create or replace function public.star_since(p_at timestamptz default now())
returns timestamptz language sql stable set search_path to '' as $$
  select (date_trunc('quarter', p_at at time zone 'Asia/Tokyo') - interval '1 year') at time zone 'Asia/Tokyo'
$$;
revoke all on function public.star_since(timestamptz) from public;
grant execute on function public.star_since(timestamptz) to anon, authenticated;

alter table public.reviews
  add column if not exists score_quality numeric(2,1),
  add column if not exists score_process numeric(2,1),
  add column if not exists score_contact numeric(2,1);
alter table public.reviews drop constraint if exists reviews_items_check;
alter table public.reviews add constraint reviews_items_check check (
  (score_quality is null or score_quality between 1 and 5) and
  (score_process is null or score_process between 1 and 5) and
  (score_contact is null or score_contact between 1 and 5) and
  (reviewer_role = 'client' or (score_quality is null and score_process is null and score_contact is null)));
grant insert (score_quality, score_process, score_contact) on public.reviews to authenticated;
grant update (score_quality, score_process, score_contact) on public.reviews to authenticated;

create or replace view public.public_reviews with (security_barrier = true) as
 select id, reviewee_id, reviewer_role, score, comment, published_at, source,
    exists (select 1 from public.review_objections o where o.review_id = r.id and o.status = 'open') as objected,
    exists (select 1 from public.review_objections o where o.review_id = r.id and o.status = 'kept') as objection_kept,
    score_quality, score_process, score_contact
   from public.reviews r
  where status = 'published' and (reviewer_role = 'creator' or exists (
    select 1 from public.creators c where c.user_id = r.reviewee_id and c.is_published and c.approved and not c.suspended));

-- クリエイターとしての評価だけを数える（会社として受けた評価は混ぜない）
create or replace view public.creator_rating_stats with (security_barrier = true) as
 select r.reviewee_id as user_id,
    round(avg(r.score), 1) as avg_score,
    count(*)::integer as rated_count,
    case when count(*) filter (where r.published_at >= public.star_since()) >= 3
         then round(avg(r.score) filter (where r.published_at >= public.star_since()), 1) end as now_score,
    (count(*) filter (where r.published_at >= public.star_since()))::integer as now_count
   from public.reviews r
  where r.status = 'published' and r.reviewer_role = 'client'
  group by r.reviewee_id;

drop function if exists public.public_companies();
create function public.public_companies()
returns table(id uuid, company text, area_pref text, rated_count integer, avg_score numeric, last_review_at timestamptz, search_visible boolean, now_score numeric, now_count integer)
language sql stable security definer set search_path to '' as $$
  select cl.id, btrim(cl.company), cl.area_pref,
         count(r.id)::int, round(avg(r.score)::numeric, 1), max(r.published_at), cl.search_visible,
         case when count(r.id) filter (where r.published_at >= public.star_since()) >= 3
              then round(avg(r.score) filter (where r.published_at >= public.star_since()), 1) end,
         (count(r.id) filter (where r.published_at >= public.star_since()))::int
    from public.clients cl
    join public.reviews r on r.reviewee_id = cl.user_id and r.reviewer_role = 'creator' and r.status = 'published'
   where public.company_is_listed(cl.id)
   group by cl.id, cl.company, cl.area_pref, cl.search_visible
   order by max(r.published_at) desc
   limit 500;
$$;
revoke all on function public.public_companies() from public;
grant execute on function public.public_companies() to anon, authenticated;
