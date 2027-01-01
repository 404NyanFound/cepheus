$ErrorActionPreference = 'Stop'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'

Write-Host "==> Building React + Three.js Cartography UI..." -ForegroundColor Cyan
npm --prefix src\cepheus-ui run build

Write-Host "==> Syncing UI bundle into Cepheus.Server/wwwroot..." -ForegroundColor Cyan
if (Test-Path src\Cepheus.Server\wwwroot) { Remove-Item -Recurse -Force src\Cepheus.Server\wwwroot }
Copy-Item -Recurse -Force src\cepheus-ui\dist src\Cepheus.Server\wwwroot

Write-Host "==> Building .NET 11 Desktop & Server Solution..." -ForegroundColor Cyan
dotnet build Cepheus.sln -c Release --nologo

Write-Host "==> Done! Launch desktop app at: src\Cepheus.Desktop\bin\Release\net11.0-windows\Cepheus.exe" -ForegroundColor Green
