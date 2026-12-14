-- SideNote v6.8.1: 기기 간 동기화 문자 템플릿(sms_templates) 테이블 생성
-- Supabase SQL Editor에서 1회 실행하세요 (PC · 휴대폰 · 달력 · 업체 · 지도 전체 자동 동기화)

create table if not exists public.sms_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  body text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_sms_templates_name_unique on public.sms_templates (name);

alter table public.sms_templates enable row level security;

drop policy if exists "sms_templates_auth_all" on public.sms_templates;
create policy "sms_templates_auth_all"
  on public.sms_templates for all
  to authenticated
  using (true)
  with check (true);
