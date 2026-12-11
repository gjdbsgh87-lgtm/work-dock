$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
$curVer = $pkg.version
Write-Host "현재 버전: v$curVer" -ForegroundColor Cyan
$newVer = Read-Host "새 버전 번호 입력 (예: 5.5.1, 엔터 시 현재 버전 $curVer 사용)"
if ([string]::IsNullOrWhiteSpace($newVer)) { $newVer = $curVer }
$newVer = $newVer.TrimStart('v')

# package.json & src/lib/theme.ts 버전 동기화
(Get-Content "package.json" -Raw) -replace '"version":\s*"[^"]+"', "`"version`": `"$newVer`"" | Set-Content "package.json" -Encoding UTF8
if (Test-Path "src/lib/theme.ts") {
  (Get-Content "src/lib/theme.ts" -Raw) -replace "APP_VERSION = '[^']+'", "APP_VERSION = 'v$newVer'" | Set-Content "src/lib/theme.ts" -Encoding UTF8
}

Write-Host "[1/3] 로컬 빌드 테스트..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "[2/3] Git 커밋 및 태그(v$newVer) 생성..." -ForegroundColor Cyan
git add -A
git commit -m "release: v$newVer" 2>$null
git tag -f "v$newVer"

Write-Host "[3/3] GitHub 푸시 (Vercel 웹 + GitHub Actions .exe 자동 빌드 시작)..." -ForegroundColor Cyan
git push origin HEAD
git push origin "v$newVer" --force

Write-Host "완료! GitHub Actions에서 .exe 자동 빌드가 시작됩니다." -ForegroundColor Green
