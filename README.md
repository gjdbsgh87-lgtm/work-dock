# 업무 독 (Work Dock)

Windows 우측 바탕화면 슬림 독(Electron) + 모바일 웹(PWA) 공용 프로젝트입니다.

- **PC 전용**: 설정 지역 날씨 위젯 (Open-Meteo, API 키 불필요)
- **PC · 모바일 공통**: 빠른 메모, 날짜별 업무일지, 월간 달력 (Supabase 실시간 동기화)
- **단축키**: `Ctrl + Shift + Space` 로 독 펼치기/접기

## CMD 실행 순서

1. Supabase SQL Editor에서 `supabase_schema.sql` 실행
2. `.env` 파일에 `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` 입력
3. `deploy.cmd` 실행 (패키지 설치 + 빌드 + Vercel 모바일 웹 배포)
4. `run-dock.cmd` 실행 (Windows 우측 바탕화면 독 실행)
