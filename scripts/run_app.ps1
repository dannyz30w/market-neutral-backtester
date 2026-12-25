<#
.SYNOPSIS
  Start the Orthogon Market-Neutral L/S Backtester FastAPI server and React/Vite dashboard.
#>
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$backend = Start-Process -FilePath "$Root\.venv\Scripts\uvicorn.exe" `
  -ArgumentList "api.main:app", "--host", "127.0.0.1", "--port", "8000" `
  -WorkingDirectory $Root -PassThru

Write-Host "Starting React/Vite research terminal on http://127.0.0.1:5173 ..." -ForegroundColor Green
try {
  Push-Location "$Root\web"
  npm run dev
} finally {
  Pop-Location
  if ($backend -and !$backend.HasExited) {
    Write-Host "Stopping FastAPI backend..." -ForegroundColor Yellow
    Stop-Process -Id $backend.Id -Force -ErrorAction SilentlyContinue
  }
}
