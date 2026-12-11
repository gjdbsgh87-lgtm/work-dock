$ErrorActionPreference = "Continue"
Set-Location $PSScriptRoot

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host " SideNote 원클릭 패치 & 자동 배포 (웹 + .exe)" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan

# 1) 다운로드 폴더에서 최신 sidenote-*.zip 자동 탐색 후 압축 해제
$downloads = Join-Path $env:USERPROFILE "Downloads"
$latestZip = Get-ChildItem -Path $downloads -Filter "sidenote-*.zip" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1

if ($latestZip) {
  Write-Host "최신 패치 ZIP 발견: $($latestZip.Name) ($($latestZip.LastWriteTime))" -ForegroundColor Green
  $ans = Read-Host "이 ZIP을 C:\work-dock 에 자동으로 풀고 진행할까요? (엔터=예 / n=건너뛰기)"
  if ($ans -eq "" -or $ans -match "^[Yy]") {
    Expand-Archive -Path $latestZip.FullName -DestinationPath $PSScriptRoot -Force
    Write-Host "[1/4] ZIP 압축 해제 완료!" -ForegroundColor Green
  }
} else {
  Write-Host "[1/4] 다운로드 폴더에 새 sidenote-*.zip 이 없어 현재 코드로 진행합니다." -ForegroundColor Yellow
}

# 2) package.json 버전 확인 (UTF-8 안전 읽기/쓰기)
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$pkgPath = Join-Path $PSScriptRoot "package.json"
$pkgText = [System.IO.File]::ReadAllText($pkgPath, $utf8NoBom)
$pkg = $pkgText | ConvertFrom-Json
$curVer = $pkg.version

$newVer = Read-Host "릴리스 버전 (엔터 시 v$curVer 그대로 사용)"
if ([string]::IsNullOrWhiteSpace($newVer)) { $newVer = $curVer }
$newVer = $newVer.TrimStart('v')

if ($newVer -ne $curVer) {
  $pkgText = $pkgText -replace '"version":\s*"[^"]+"', "`"version`": `"$newVer`""
  [System.IO.File]::WriteAllText($pkgPath, $pkgText, $utf8NoBom)
  $themePath = Join-Path $PSScriptRoot "src\lib\theme.ts"
  if (Test-Path $themePath) {
    $themeText = [System.IO.File]::ReadAllText($themePath, $utf8NoBom)
    $themeText = $themeText -replace "APP_VERSION = '[^']+'", "APP_VERSION = 'v$newVer'"
    [System.IO.File]::WriteAllText($themePath, $themeText, $utf8NoBom)
  }
}

# 3) 로컬 빌드 확인
Write-Host "[2/4] 로컬 빌드 확인 (npm run build)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) {
  Write-Host "빌드 오류가 발생해 배포를 중단했습니다." -ForegroundColor Red
  exit 1
}

# 4) GitHub 푸시 + 태그 (Vercel 웹 + GitHub Actions .exe 자동 빌드 & 자동 업데이트)
Write-Host "[3/4] GitHub 커밋 및 태그(v$newVer) 푸시..." -ForegroundColor Cyan
git add -A
git commit -m "release: SideNote v$newVer" 2>$null
git tag -f "v$newVer"
git push origin HEAD
git push origin "v$newVer" --force

Write-Host "[4/4] Vercel 웹 즉시 배포..." -ForegroundColor Cyan
npx -y vercel --prod --yes

Write-Host ""
Write-Host "✅ v$newVer 배포 완료! 웹은 즉시 반영, PC .exe는 약 2~3분 뒤 자동 업데이트됩니다." -ForegroundColor Green
