-- 기존 데이터는 그대로 유지하면서 방문업체/방문기록 테이블만 추가합니다.
-- Supabase SQL Editor에 붙여넣고 Run 하세요.

create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  name text not null,
  region text default '',
  contact text default '',
  memo text default '',
  created_at timestamptz default now()
);

create table if not exists visit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  company_id uuid references companies(id) on delete cascade not null,
  visit_date date not null,
  summary text default '',
  created_at timestamptz default now()
);

alter table companies enable row level security;
alter table visit_logs enable row level security;

drop policy if exists "own_companies" on companies;
drop policy if exists "own_visit_logs" on visit_logs;

create policy "own_companies" on companies
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_visit_logs" on visit_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter publication supabase_realtime add table companies, visit_logs;
