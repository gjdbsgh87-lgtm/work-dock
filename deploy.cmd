@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================
echo  Work Dock 설치 및 모바일 웹(Vercel) 배포
echo ==========================================

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo [안내] .env 파일이 생성되었습니다.
  echo Supabase URL과 ANON KEY를 입력하고 저장한 뒤 창을 닫아주세요.
  notepad ".env"
)

echo.
echo [1/3] 패키지 설치 중...
call npm install
if errorlevel 1 (
  echo [오류] npm install 실패. Node.js 설치 여부를 확인하세요.
  pause
  exit /b 1
)

echo.
echo [2/3] 프로덕션 빌드 중...
call npm run build
if errorlevel 1 (
  echo [오류] 빌드 실패.
  pause
  exit /b 1
)

echo.
echo [3/3] Vercel 모바일 웹 배포 시작...
call npx vercel --prod
if errorlevel 1 (
  echo [안내] Vercel 로그인이 필요하면 안내에 따라 로그인 후 다시 실행하세요.
)

echo.
echo 완료되었습니다! PC 바탕화면 독을 실행하려면 run-dock.cmd 를 실행하세요.
