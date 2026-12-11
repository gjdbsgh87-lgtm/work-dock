-- v5 업그레이드: 체크리스트 시간 알림(remind_time) 컬럼 추가
-- 기존 데이터는 100% 유지되며 중복 실행해도 오류가 나지 않습니다.

create table if not exists daily_todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  todo_date date not null,
  title text not null,
  done boolean default false,
  remind_time text default '',
  created_at timestamptz default now()
);

alter table daily_todos add column if not exists remind_time text default '';

alter table daily_todos enable row level security;

drop policy if exists "own_daily_todos" on daily_todos;
create policy "own_daily_todos" on daily_todos
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

do $$
begin
  alter publication supabase_realtime add table daily_todos;
exception when duplicate_object then null;
end $$;
