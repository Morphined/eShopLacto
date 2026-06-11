$ErrorActionPreference = "Stop"

$nodePath = "C:\Program Files\nodejs"
if (Test-Path $nodePath) {
  $env:Path = "$nodePath;$env:Path"
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host "Docker no está instalado. Instala Docker Desktop o corre PostgreSQL/Redis manualmente."
  exit 1
}

docker compose up -d postgres redis

Copy-Item -Path ".\apps\backend\.env.local.example" -Destination ".\apps\backend\.env" -Force

npm install
npm run build -- --filter=@dtc/backend
npm --workspace apps/backend exec medusa db:setup
npm --workspace apps/backend exec medusa exec ./src/migration-scripts/initial-data-seed.ts

Write-Host "Backend local listo. Ejecuta: npm run backend:dev"
