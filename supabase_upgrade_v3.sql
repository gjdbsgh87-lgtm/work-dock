-- 기존 데이터는 100% 유지하면서 업체 상세 필드 추가 및 중복 실행 오류를 방지합니다.
-- Supabase SQL Editor에 그대로 붙여넣고 Run 하세요.

create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  name text not null,
  region text default '',
  contact text default '',
  memo text default '',
  created_at timestamptz default now()
);

-- 업체 상세 관리 필드 추가 (상호명, 사업자번호, 사업자명, 주소, 대표번호, 핸드폰번호, 기타)
alter table companies add column if not exists biz_no text default '';
alter table companies add column if not exists owner_name text default '';
alter table companies add column if not exists address text default '';
alter table companies add column if not exists tel text default '';
alter table companies add column if not exists mobile text default '';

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

-- 이미 Realtime에 등록되어 있어도 에러 없이 통과하도록 예외 처리
do $$
begin
  alter publication supabase_realtime add table memos;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table work_logs;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table calendar_events;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table companies;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table visit_logs;
exception when duplicate_object then null;
end $$;
