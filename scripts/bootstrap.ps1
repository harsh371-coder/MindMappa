# Bootstrap Academic Intelligence locally (PowerShell)
$ErrorActionPreference = "Stop"

function New-RandomHex([int]$bytes = 32) {
  $buf = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  return -join ($buf | ForEach-Object { $_.ToString("x2") })
}

if (-not (Test-Path ".env")) {
  $pgPw = New-RandomHex 16
  $appPw = New-RandomHex 16
  $sessionSecret = New-RandomHex 32
  $fieldKey = New-RandomHex 32
  $minioKey = "ai_" + (New-RandomHex 8)
  $minioSecret = New-RandomHex 20

  @"
NODE_ENV=development
PORT=3000
APP_ORIGIN=http://localhost:3000
DEMO_MODE=true
DEMO_CLOCK_ISO=
POSTGRES_PASSWORD=$pgPw
APP_DB_PASSWORD=$appPw
DATABASE_URL=postgresql://ai_app:${appPw}@localhost:5432/academic_intelligence
DATABASE_ADMIN_URL=postgresql://postgres:${pgPw}@localhost:5432/academic_intelligence
SESSION_SECRET=$sessionSecret
FIELD_ENCRYPTION_KEY=$fieldKey
AI_MODE=fixed
AI_MOCK_DELAY_MS=250
AI_MOCK_COST_RUPEES=0.12
AI_DAILY_LIMIT_INR=50
STORAGE_ENDPOINT=http://localhost:9000
STORAGE_BUCKET=academic-evidence-private
STORAGE_REGION=ap-south-1
STORAGE_ACCESS_KEY=$minioKey
STORAGE_SECRET_KEY=$minioSecret
SCANNER_HOST=localhost
SCANNER_PORT=3310
SCANNER_MODE=mock
"@ | Set-Content -Path ".env" -Encoding UTF8
  Write-Host "Generated local .env with random secrets (gitignored)." -ForegroundColor Green
} else {
  Write-Host "Using existing .env file." -ForegroundColor Yellow
}

Write-Host "Building and starting containers..."
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Write-Error "docker compose up failed."; exit $LASTEXITCODE }
docker compose --profile seed run --rm seed
if ($LASTEXITCODE -ne 0) { Write-Error "seed failed."; exit $LASTEXITCODE }

Write-Host "Waiting for readiness check..."
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $res = Invoke-RestMethod -Uri "http://localhost:3000/health/ready" -TimeoutSec 3
    if ($res.status -eq "ok") { $ready = $true; break }
  } catch {}
  Start-Sleep -Seconds 2
}

if ($ready) {
  Write-Host ""
  Write-Host "Academic Intelligence is ready at http://localhost:3000" -ForegroundColor Green
  Write-Host "Check container logs for generated demo credentials, or run:"
  Write-Host "  docker compose run --rm app npm run seed"
} else {
  Write-Error "Application did not become ready in time. Check 'docker compose logs app'."
}
