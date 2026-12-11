-- SideNote v5.2: 장비 도감(DB) 테이블 및 기본 장비 시드
create table if not exists public.equipments (
  id uuid primary key default gen_random_uuid(),
  model_code text not null,
  aliases text[] default '{}',
  category text default '유선단말기',
  van_maker text default '',
  spec_memo text default '',
  photos jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create unique index if not exists idx_equipments_model_code on public.equipments (upper(model_code));

alter table public.equipments enable row level security;

drop policy if exists "equipments_auth_all" on public.equipments;
create policy "equipments_auth_all"
  on public.equipments for all
  to authenticated
  using (true)
  with check (true);

-- 자주 나오는 기본 장비 초안 등록 (이미 있으면 건너뜀)
insert into public.equipments (model_code, aliases, category, van_maker, spec_memo) values
  ('K-1000', array['K1000', '케이1000'], '유선단말기', 'KIS/NICE', '유선 카드단말기'),
  ('NC-5000', array['NC5000'], '유선단말기', 'NICE', '나이스 유선단말기'),
  ('NC-7000', array['NC7000'], '유선단말기', 'NICE', '나이스 유선단말기'),
  ('JT-2000', array['JT2000'], '유선단말기', 'JTNet', '제이티넷 유선단말기'),
  ('NPC-1000', array['NPC1000'], 'POS', 'NICE', '포스 장비 (시리얼 확인)'),
  ('NPM-4000', array['NPM4000'], 'POS', 'NICE', '포스/모니터 장비'),
  ('MS-261', array['MS261'], '서명패드', 'NICE', '멀티패드/서명패드'),
  ('TS-201', array['TS201'], 'POS', '기타', '포스 본체'),
  ('네이버 커넥트', array['네이버커넥트', '커넥트'], '커넥트/키오스크', '네이버', '네이버 페이 커넥트 단말기'),
  ('토스 프론트2', array['프론트2', '토스프론트2'], '커넥트/키오스크', '토스', '토스 플레이스 프론트2')
on conflict do nothing;

-- SideNote v5.4: 가맹점별 설치 장비 목록 & 지원 이력 컬럼 추가
alter table public.companies add column if not exists installed_equipments jsonb default '[]'::jsonb;
alter table public.companies add column if not exists support_history jsonb default '[]'::jsonb;
