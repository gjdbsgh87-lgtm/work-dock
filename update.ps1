$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$downloads = Join-Path $env:USERPROFILE "Downloads"
$latest = Get-ChildItem -Path $downloads -Filter "sidenote-*.zip" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if ($latest) {
  Write-Host "========================================" -ForegroundColor Cyan
  Write-Host " 최신 패치 발견: $($latest.Name)" -ForegroundColor Green
  Write-Host " 수정 시각: $($latest.LastWriteTime)" -ForegroundColor Gray
  Write-Host "========================================" -ForegroundColor Cyan
  $ans = Read-Host "이 파일을 C:\work-dock 에 덮어쓰고 배포할까요? (Y/n)"
  if ($ans -eq "" -or $ans -match "^[Yy]") {
    Expand-Archive -Path $latest.FullName -DestinationPath $PSScriptRoot -Force
    Write-Host "[1/3] 압축 해제 완료" -ForegroundColor Green
  }
} else {
  Write-Host "다운로드 폴더에 sidenote-*.zip 이 없어 현재 코드로 바로 빌드/배포합니다." -ForegroundColor Yellow
}

Write-Host "[2/3] 로컬 빌드 테스트 (npm run build)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) {
  Write-Host "빌드 오류가 발생해 배포를 중단했습니다." -ForegroundColor Red
  exit 1
}

Write-Host "[3/3] Vercel 프로덕션 배포 중..." -ForegroundColor Cyan
npx -y vercel --prod --yes
if ($LASTEXITCODE -eq 0) {
  Write-Host "배포 완료! 웹/모바일/PC독 모두 자동 반영됩니다." -ForegroundColor Green
}
