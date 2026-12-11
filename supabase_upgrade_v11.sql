-- SideNote v5.0: 지도 통합 DB 업그레이드
-- 1) companies 테이블에 위경도 및 주소 상세 컬럼 추가
alter table public.companies add column if not exists lat double precision;
alter table public.companies add column if not exists lng double precision;
alter table public.companies add column if not exists is_precise boolean default false;
alter table public.companies add column if not exists sido text default '';
alter table public.companies add column if not exists road_addr text default '';
alter table public.companies add column if not exists jibun_addr text default '';
alter table public.companies add column if not exists detail_addr text default '';

create index if not exists idx_companies_lat_lng on public.companies (lat, lng) where lat is not null and lng is not null;

-- 2) 카톡/외부 공유용 경로 단축 링크 테이블 (로그인 없이도 공유 링크 열람 가능)
create table if not exists public.shared_routes (
  id text primary key,
  payload jsonb not null,
  created_at timestamptz default now()
);

alter table public.shared_routes enable row level security;

drop policy if exists "shared_routes_select_public" on public.shared_routes;
create policy "shared_routes_select_public"
  on public.shared_routes for select
  to anon, authenticated
  using (true);

drop policy if exists "shared_routes_insert_public" on public.shared_routes;
create policy "shared_routes_insert_public"
  on public.shared_routes for insert
  to anon, authenticated
  with check (true);
