$ErrorActionPreference = 'Stop'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'

Write-Host "==> Building React + Three.js Cartography UI..." -ForegroundColor Cyan
npm --prefix src\edgps-ui run build

Write-Host "==> Syncing UI bundle into EdGps.Server/wwwroot..." -ForegroundColor Cyan
if (Test-Path src\EdGps.Server\wwwroot) { Remove-Item -Recurse -Force src\EdGps.Server\wwwroot }
Copy-Item -Recurse -Force src\edgps-ui\dist src\EdGps.Server\wwwroot

Write-Host "==> Building .NET 11 Desktop & Server Solution..." -ForegroundColor Cyan
dotnet build EdGps.sln -c Release --nologo

Write-Host "==> Done! Launch desktop app at: src\EdGps.Desktop\bin\Release\net11.0-windows\Cepheus.exe" -ForegroundColor Green
