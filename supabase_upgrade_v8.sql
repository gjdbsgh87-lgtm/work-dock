-- SideNote v3.0 업그레이드 SQL
-- 기존 데이터는 100% 유지되며 중복 실행해도 오류가 나지 않습니다.

-- 1. 사진 첨부 컬럼 추가 (JSON 배열: [{url, label}])
alter table memos add column if not exists photos jsonb default '[]'::jsonb;
alter table companies add column if not exists photos jsonb default '[]'::jsonb;
alter table visit_logs add column if not exists photos jsonb default '[]'::jsonb;

-- 2. 업무구분 추가 (방문 / 전화 / 원격 / 기타)
alter table visit_logs add column if not exists work_type text default '방문';

-- 3. 달력: 기념일/중요일정, 반복규칙(none/weekly/monthly/yearly), 하루전 오전(10시)/오후(16시) 알림
alter table calendar_events add column if not exists event_kind text default '일반';
alter table calendar_events add column if not exists repeat_rule text default 'none';
alter table calendar_events add column if not exists pre_alert_am boolean default false;
alter table calendar_events add column if not exists pre_alert_pm boolean default false;

-- 4. 사진 저장용 Storage 버킷 생성 (무료 1GB, 자동 WebP 압축으로 수천 장 저장 가능)
insert into storage.buckets (id, name, public)
values ('sidenote-photos', 'sidenote-photos', true)
on conflict (id) do nothing;

drop policy if exists "sidenote_photos_select" on storage.objects;
drop policy if exists "sidenote_photos_insert" on storage.objects;
drop policy if exists "sidenote_photos_delete" on storage.objects;

create policy "sidenote_photos_select" on storage.objects
  for select using (bucket_id = 'sidenote-photos');

create policy "sidenote_photos_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'sidenote-photos');

create policy "sidenote_photos_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'sidenote-photos');
