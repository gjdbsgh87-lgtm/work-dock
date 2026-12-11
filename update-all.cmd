@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================
echo  Work Dock PC(.exe) + 모바일(Vercel) 동시 배포
echo ==========================================

echo.
echo [1/2] PC WorkDock.exe 빌드 중...
call npm run build:exe
if errorlevel 1 (
  echo [오류] WorkDock.exe 빌드 실패. 실행 중인 WorkDock.exe를 트레이에서 종료한 뒤 다시 시도하세요.
  pause
  exit /b 1
)

echo.
echo [2/2] 모바일 웹(Vercel) 배포 중...
call npx vercel --prod
if errorlevel 1 (
  echo [오류] Vercel 배포 실패.
  pause
  exit /b 1
)

echo.
echo [완료] PC WorkDock.exe 와 모바일 웹이 모두 최신 버전으로 업데이트되었습니다!
