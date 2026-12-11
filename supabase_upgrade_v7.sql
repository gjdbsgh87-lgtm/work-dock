-- v7 업그레이드: 달력 중심 구조 (일정 완료/알림 + 업체 선택형 업무기록)
-- 기존 데이터는 100% 유지되며 중복 실행해도 오류가 나지 않습니다.

-- 1. 일정 테이블에 완료 체크 및 알림 시간 컬럼 추가
alter table calendar_events add column if not exists done boolean default false;
alter table calendar_events add column if not exists remind_time text default '';

-- 2. 업무기록(visit_logs)에서 방문업체를 선택 사항으로 변경 (일반 업무기록 + 업체 방문기록 통합)
alter table visit_logs alter column company_id drop not null;
