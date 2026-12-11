$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host " SideNote 무인 원클릭 패치 & 자동 배포 (웹 + .exe)" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan

# 1) 다운로드 폴더에서 최신 sidenote-*.zip 자동 탐색 후 바로 압축 해제
$downloads = Join-Path $env:USERPROFILE "Downloads"
$latestZip = Get-ChildItem -Path $downloads -Filter "sidenote-*.zip" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if ($latestZip) {
  Write-Host "[1/4] 최신 패치 자동 적용: $($latestZip.Name)" -ForegroundColor Green
  Expand-Archive -Path $latestZip.FullName -DestinationPath $PSScriptRoot -Force
} else {
  Write-Host "[1/4] 다운로드 폴더에 새 패치 ZIP 없음 — 현재 코드로 진행" -ForegroundColor Yellow
}

# 2) package.json 버전 자동 읽기 (UTF-8 안전)
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$pkgPath = Join-Path $PSScriptRoot "package.json"
$pkgText = [System.IO.File]::ReadAllText($pkgPath, $utf8NoBom)
$pkg = $pkgText | ConvertFrom-Json
$newVer = $pkg.version.TrimStart('v')

# 3) 로컬 빌드 확인
Write-Host "[2/4] v$newVer 로컬 빌드 확인 (npm run build)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) {
  Write-Host "빌드 오류가 발생해 배포를 중단했습니다." -ForegroundColor Red
  exit 1
}

# 4) GitHub 푸시 + 태그 (.exe 자동 빌드 & 자동 업데이트)
Write-Host "[3/4] GitHub 커밋 및 태그(v$newVer) 푸시..." -ForegroundColor Cyan
git add -A
git commit -m "release: SideNote v$newVer" 2>$null
git tag -f "v$newVer"
git push origin HEAD
git push origin "v$newVer" --force

# 5) Vercel 웹 즉시 배포
Write-Host "[4/4] Vercel 웹 즉시 배포..." -ForegroundColor Cyan
npx -y vercel --prod --yes

Write-Host ""
Write-Host "완료! v$newVer 웹 즉시 반영, PC .exe는 약 2~3분 뒤 자동 업데이트됩니다." -ForegroundColor Green
