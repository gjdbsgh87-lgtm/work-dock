$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host " SideNote GitHub + .exe 자동업데이트 최초 연결" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "Git이 설치되어 있지 않습니다. https://git-scm.com/download/win 에서 설치 후 다시 실행해 주세요." -ForegroundColor Red
  exit 1
}

$repoUrl = Read-Host "GitHub 저장소 URL 입력 (예: https://github.com/내아이디/work-dock.git)"
if ([string]::IsNullOrWhiteSpace($repoUrl)) {
  Write-Host "URL이 비어 있어 취소합니다." -ForegroundColor Yellow
  exit 1
}

if (-not (Test-Path ".git")) {
  git init
  git branch -M main
}

$existing = git remote get-url origin 2>$null
if ($existing) {
  git remote set-url origin $repoUrl
} else {
  git remote add origin $repoUrl
}

Write-Host "[1/3] 패키지 설치 및 빌드 확인..." -ForegroundColor Cyan
npm install
npm run build
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "[2/3] 첫 커밋 및 v5.6.0 태그 생성..." -ForegroundColor Cyan
git add -A
git commit -m "release: SideNote v5.6.0 (.exe auto-update)" 2>$null
git tag -f v5.6.0

Write-Host "[3/3] GitHub 푸시 (Actions에서 Windows .exe 자동 빌드 시작)..." -ForegroundColor Cyan
git push -u origin main
git push origin v5.6.0 --force

Write-Host ""
Write-Host "✅ 완료! GitHub 저장소의 [Actions] 탭에서 .exe 빌드가 진행됩니다 (약 2~3분 소요)." -ForegroundColor Green
Write-Host "   빌드가 끝나면 [Releases]에서 SideNote-Setup-5.6.0.exe 를 받아 1회 설치하세요." -ForegroundColor Green
Write-Host "   이후에는 .\release.ps1 만 실행하면 웹과 .exe 모두 자동 업데이트됩니다!" -ForegroundColor Green
