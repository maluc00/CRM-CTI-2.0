@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

title CTI Pro CRM - Servidor Local

echo ====================================================================
echo   CTI PRO CRM - OFICINA DE PRECISAO OPTICA
echo   Inicializador Local-First (Servidor HTTP + LAN + SQLite)
echo ====================================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado no PATH do sistema.
  echo Instale o Node.js v20+ e tente novamente.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Instalando dependencias iniciais...
  call npm install --omit=optional
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias npm.
    pause
    exit /b 1
  )
)

set "APP_PORT=%PORT%"
if "%APP_PORT%"=="" set "APP_PORT=3000"

set "PORT_BUSY=0"
netstat -ano | findstr /R /C:":%APP_PORT% .*LISTENING" >nul 2>nul
if not errorlevel 1 set "PORT_BUSY=1"

if "%PORT_BUSY%"=="1" (
  echo [INFO] A porta %APP_PORT% ja possui um servidor ativo. Abrindo navegador...
  start "" http://localhost:%APP_PORT%
  exit /b 0
)

echo [INFO] Iniciando servidor na porta %APP_PORT%...
echo [INFO] Navegador local abrira em http://localhost:%APP_PORT%
echo [INFO] Use o QR Code no topo da tela para conectar celulares na rede Wi-Fi.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:%APP_PORT%"

:SERVER_LOOP
node server.js
set "EXIT_CODE=%ERRORLEVEL%"

if "%EXIT_CODE%"=="75" (
  echo.
  echo [INFO] Reiniciando servidor apos atualizacao segura...
  timeout /t 1 /nobreak >nul
  goto SERVER_LOOP
)

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERRO] O servidor foi encerrado com falha (codigo %EXIT_CODE%).
  pause
  exit /b %EXIT_CODE%
)

endlocal
