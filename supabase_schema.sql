-- Supabase SQL Editor에 그대로 붙여넣고 Run 하세요.

-- 1. 빠른 메모
create table if not exists memos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  content text not null,
  pinned boolean default false,
  updated_at timestamptz default now()
);

-- 2. 가벼운 업무일지 (날짜당 1개)
create table if not exists work_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  log_date date not null,
  done text default '',
  todo text default '',
  notes text default '',
  updated_at timestamptz default now(),
  unique (user_id, log_date)
);

-- 3. 공통 달력 일정
create table if not exists calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  event_date date not null,
  title text not null,
  memo text default '',
  created_at timestamptz default now()
);

-- 본인 데이터만 읽고 쓰도록 RLS 설정
alter table memos enable row level security;
alter table work_logs enable row level security;
alter table calendar_events enable row level security;

drop policy if exists "own_memos" on memos;
drop policy if exists "own_logs" on work_logs;
drop policy if exists "own_events" on calendar_events;

create policy "own_memos" on memos
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_logs" on work_logs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own_events" on calendar_events
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 실시간 동기화 활성화
alter publication supabase_realtime add table memos, work_logs, calendar_events;
