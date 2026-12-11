-- SideNote v3.9 업그레이드: V-ZON 가맹점 상세정보 컬럼 추가 (VAN사, TID수, 사업자상태, 업태/종목 등)
-- 기존 데이터와 방문 이력은 100% 유지됩니다.

alter table companies add column if not exists vzon_id text default '';
alter table companies add column if not exists van text default '';
alter table companies add column if not exists merchant_count int default 1;
alter table companies add column if not exists tid_count int default 1;
alter table companies add column if not exists biz_type text default '';
alter table companies add column if not exists corp_name text default '';
alter table companies add column if not exists corp_no text default '';
alter table companies add column if not exists biz_category text default '';
alter table companies add column if not exists biz_item text default '';
alter table companies add column if not exists biz_status text default '';
alter table companies add column if not exists tax_type text default '';
alter table companies add column if not exists open_date text default '';
alter table companies add column if not exists close_date text default '';
