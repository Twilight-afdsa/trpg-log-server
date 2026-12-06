-- TRPG Log 샘플 데이터: schema.sql 다음에 실행합니다.
-- 모든 데이터에는 주인(owner_id)이 필요하므로 샘플은 "첫 관리자"(가장 먼저 만든 활성 관리자 프로필)의 것으로 넣습니다.
-- 아래 두 조건을 모두 만족할 때만 카테고리 2개·세션 1개를 넣고, 아니면 아무것도 바꾸지 않습니다.
--   1) 활성 관리자 프로필이 있다 (npm run change-user-type -- <이메일> admin 으로 먼저 지정)
--   2) categories와 sessions 테이블이 모두 비어 있다 (이미 쓰고 있는 DB에는 넣지 않음)
-- 한 번 넣으면 테이블이 비어 있지 않으므로, 여러 번 실행해도 다시 넣지 않습니다.
begin;

-- 동시에 두 번 실행해도 "비어 있음" 확인과 넣기 사이에 다른 실행이 끼어들지 않도록 잠급니다.
lock table public.categories, public.sessions in share row exclusive mode;

do $$
declare
  v_admin uuid;
  v_category bigint;
begin
  select id into v_admin
    from public.profiles
    where user_type = 'admin' and is_active
    order by created_at, id
    limit 1;
  if v_admin is null then
    raise notice 'seed: 활성 관리자 프로필이 없어 샘플을 넣지 않습니다.';
    return;
  end if;
  if exists (select 1 from public.categories) or exists (select 1 from public.sessions) then
    raise notice 'seed: categories 또는 sessions에 이미 데이터가 있어 샘플을 넣지 않습니다.';
    return;
  end if;

  insert into public.categories(owner_id, name, color)
    values (v_admin, '정기 캠페인', '#4F46E5')
    returning id into v_category;
  insert into public.categories(owner_id, name, color)
    values (v_admin, '단편 시나리오', '#F59E0B');
  insert into public.sessions(owner_id, title, rule_name, scenario_title, category_id)
    values (v_admin, '샘플 세션', 'CoC 7판', '샘플 시나리오', v_category);
  raise notice 'seed: 첫 관리자 계정에 카테고리 2개·세션 1개를 넣었습니다.';
end $$;

commit;
