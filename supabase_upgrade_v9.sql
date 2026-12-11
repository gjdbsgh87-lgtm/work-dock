-- SideNote v3.1 업그레이드: 7일/3일/1일 전 알림 + 아이폰 Web Push 구독 테이블
-- 기존 데이터는 100% 유지되며 중복 실행해도 오류가 나지 않습니다.

alter table calendar_events add column if not exists alert_days jsonb default '[]'::jsonb;
alter table calendar_events add column if not exists alert_slot text default 'am';

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users not null default auth.uid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device_label text default '',
  created_at timestamptz default now()
);

alter table push_subscriptions enable row level security;

drop policy if exists "own_push_subs" on push_subscriptions;
create policy "own_push_subs" on push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
