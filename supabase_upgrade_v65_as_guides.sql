-- SideNote v6.5: A/S 대응 & 현장 치트시트(as_guides) 테이블 생성
-- (개인 계정/비밀번호가 포함된 데이터 시드는 별도 파일 sidenote_v65_as_guides_seed.sql에서 실행하세요)

create table if not exists public.as_guides (
  id uuid primary key default gen_random_uuid(),
  slug text unique,
  category text not null default '유선/무선단말기',
  equipment_tags text[] not null default '{}',
  title text not null,
  symptom text not null default '',
  resolution text not null default '',
  resolve_mode text not null default '전화/원격',
  source text not null default '브이존',
  pinned boolean not null default false,
  links jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_as_guides_category on public.as_guides (category);
create index if not exists idx_as_guides_pinned_updated on public.as_guides (pinned desc, updated_at desc);

alter table public.as_guides enable row level security;

drop policy if exists "as_guides_auth_all" on public.as_guides;
create policy "as_guides_auth_all"
  on public.as_guides for all
  to authenticated
  using (true)
  with check (true);
