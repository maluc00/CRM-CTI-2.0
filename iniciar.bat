@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

title CTI Pro CRM - Central Local-First

set "APP_PORT=%PORT%"
if "%APP_PORT%"=="" set "APP_PORT=3000"

set "ARG=%~1"
set "NO_PAUSE=0"

rem Sub-rotina interna acionada em paralelo para aguardar servidor e abrir janela
if /i "%ARG%"=="__launch" goto internal_launch

if not "%ARG%"=="" (
  set "NO_PAUSE=1"
  if /i "%ARG%"=="app" goto opt_app
  if /i "%ARG%"=="desktop" goto opt_app
  if /i "%ARG%"=="web" goto opt_web
  if /i "%ARG%"=="browser" goto opt_web
  if /i "%ARG%"=="server" goto opt_server
  if /i "%ARG%"=="headless" goto opt_server
  if /i "%ARG%"=="test" goto opt_test
  if /i "%ARG%"=="audit" goto opt_test
  if /i "%ARG%"=="release" goto opt_release
  if /i "%ARG%"=="build" goto opt_release
  if /i "%ARG%"=="zip" goto opt_release
  if /i "%ARG%"=="backups" goto opt_backups
  if /i "%ARG%"=="restart" goto opt_restart
  if /i "%ARG%"=="reiniciar" goto opt_restart
  echo [ERRO] Argumento desconhecido: "%ARG%"
  echo Uso: iniciar.bat [app ^| web ^| server ^| restart ^| test ^| release ^| backups]
  exit /b 1
)

:menu
cls
echo ====================================================================
echo   CTI PRO CRM - OFICINA DE PRECISAO OPTICA (LOCAL-FIRST + LAN)
echo ====================================================================
echo.
echo   [1] Abrir em Janela Propria (Modo App - Sem Barra de Navegador)
echo   [2] Abrir no Navegador Padrao + Servidor LAN
echo   [3] Servidor Silencioso (Headless - apenas celulares/tablets Wi-Fi)
echo   [4] Auditoria Modular + Suite Completa de Testes
echo   [5] Gerar Pacote Oficial de Release ZIP (releases\)
echo   [6] Abrir Pasta de Backups / Cofre
echo   [7] Reiniciar Servidor na Porta %APP_PORT% (Aplicar Alteracoes)
echo   [0] Sair
echo.
echo   Dica: crie um atalho "iniciar.bat app" para abrir direto no balcao.
echo.
set "OPT="
set /p "OPT=Escolha uma opcao: "

if "%OPT%"=="1" goto opt_app
if "%OPT%"=="2" goto opt_web
if "%OPT%"=="3" goto opt_server
if "%OPT%"=="4" goto opt_test
if "%OPT%"=="5" goto opt_release
if "%OPT%"=="6" goto opt_backups
if "%OPT%"=="7" goto opt_restart
if "%OPT%"=="0" exit /b 0
echo Opcao invalida.
timeout /t 2 >nul
goto menu

:ensure_runtime
where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado no PATH do sistema.
  echo Instale o Node.js 22 LTS ou superior e tente novamente.
  exit /b 1
)
if not exist "node_modules" (
  echo [INFO] Instalando dependencias iniciais ^(npm install --omit=optional^)...
  call npm install --omit=optional
  if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias npm.
    exit /b 1
  )
)
exit /b 0

:check_port_busy
set "PORT_BUSY=0"
netstat -ano | findstr /R /C:":%APP_PORT% .*LISTENING" >nul 2>nul
if not errorlevel 1 set "PORT_BUSY=1"
exit /b 0

:stop_port_server
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:":%APP_PORT% .*LISTENING"') do (
  if not "%%P"=="0" (
    echo [INFO] Encerrando servidor antigo na porta %APP_PORT% ^(PID %%P^)...
    taskkill /PID %%P /F >nul 2>nul
  )
)
timeout /t 1 /nobreak >nul
exit /b 0

:find_app_browser
set "BROWSER_APP="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_APP=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_APP if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_APP=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_APP if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER_APP=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_APP if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER_APP=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_APP if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER_APP=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_APP (
  for /f "delims=" %%B in ('where msedge 2^>nul') do if not defined BROWSER_APP set "BROWSER_APP=%%B"
)
if not defined BROWSER_APP (
  for /f "delims=" %%B in ('where chrome 2^>nul') do if not defined BROWSER_APP set "BROWSER_APP=%%B"
)
exit /b 0

:open_window_now
set "TARGET_MODE=%~1"
set "TARGET_URL=http://localhost:%APP_PORT%"
if /i "%TARGET_MODE%"=="app" (
  call :find_app_browser
  if defined BROWSER_APP (
    set "APP_PROFILE=%LocalAppData%\CTI-Pro-CRM\AppProfile"
    if not exist "!APP_PROFILE!" mkdir "!APP_PROFILE!" >nul 2>nul
    start "" "!BROWSER_APP!" --app="!TARGET_URL!" --user-data-dir="!APP_PROFILE!" --no-first-run --disable-extensions
    exit /b 0
  )
  echo [AVISO] Edge/Chrome nao encontrado; abrindo no navegador padrao.
)
start "" "%TARGET_URL%"
exit /b 0

:internal_launch
set "LAUNCH_MODE=%~2"
if "%LAUNCH_MODE%"=="" set "LAUNCH_MODE=app"
if not "%~3"=="" set "APP_PORT=%~3"
for /l %%I in (1,1,25) do (
  netstat -ano | findstr /R /C:":%APP_PORT% .*LISTENING" >nul 2>nul
  if not errorlevel 1 (
    call :open_window_now "%LAUNCH_MODE%"
    exit /b 0
  )
  timeout /t 1 /nobreak >nul
)
call :open_window_now "%LAUNCH_MODE%"
exit /b 0

:opt_restart
call :ensure_runtime
if errorlevel 1 goto fail
echo.
call :stop_port_server
goto opt_app

:opt_app
call :ensure_runtime
if errorlevel 1 goto fail
call :check_port_busy
if "%PORT_BUSY%"=="1" (
  echo [INFO] Servidor ja esta ativo na porta %APP_PORT%. Abrindo Janela App...
  call :open_window_now app
  goto end_ok
)
echo.
echo [INFO] Iniciando servidor na porta %APP_PORT% e abrindo Janela App...
echo [INFO] Mantenha esta janela minimizada enquanto usa a oficina.
start "" /min cmd /c call "%~f0" __launch app %APP_PORT%
goto server_loop

:opt_web
call :ensure_runtime
if errorlevel 1 goto fail
call :check_port_busy
if "%PORT_BUSY%"=="1" (
  echo [INFO] Servidor ja esta ativo na porta %APP_PORT%. Abrindo navegador...
  call :open_window_now web
  goto end_ok
)
echo.
echo [INFO] Iniciando servidor na porta %APP_PORT% e abrindo navegador...
start "" /min cmd /c call "%~f0" __launch web %APP_PORT%
goto server_loop

:opt_server
call :ensure_runtime
if errorlevel 1 goto fail
call :check_port_busy
if "%PORT_BUSY%"=="1" (
  echo [INFO] Um servidor ja esta escutando na porta %APP_PORT%.
  goto end_ok
)
echo.
echo [INFO] Servidor iniciado em modo silencioso na porta %APP_PORT%.
goto server_loop

:server_loop
node server.js
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="75" (
  echo.
  echo [INFO] Reiniciando servidor apos atualizacao segura ^(codigo 75^)...
  timeout /t 1 /nobreak >nul
  goto server_loop
)
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERRO] O servidor foi encerrado com falha ^(codigo %EXIT_CODE%^).
  goto fail
)
goto end_ok

:opt_test
call :ensure_runtime
if errorlevel 1 goto fail
echo.
echo [1/2] Executando auditoria de linhas e integridade ^(npm run audit^)...
call npm run audit
if errorlevel 1 goto fail
echo.
echo [2/2] Executando suite completa de testes ^(npm test^)...
call npm test
if errorlevel 1 goto fail
goto success_cmd

:opt_release
call :ensure_runtime
if errorlevel 1 goto fail
echo.
echo [1/3] Executando auditoria modular ^(npm run audit^)...
call npm run audit
if errorlevel 1 goto fail
echo.
echo [2/3] Executando suite de testes ^(npm test^)...
call npm test
if errorlevel 1 goto fail
echo.
echo [3/3] Gerando pacote ZIP e manifest.json em releases\...
call npm run release:zip
if errorlevel 1 goto fail
echo.
if exist "releases" (
  echo Arquivos gerados em releases\:
  dir /b "releases\*.zip" "releases\manifest.json" 2>nul
)
goto success_cmd

:opt_backups
if not exist "data\backups" mkdir "data\backups" >nul 2>nul
start "" explorer.exe "%cd%\data\backups"
goto end_ok

:success_cmd
echo.
echo ====================================================================
echo   PROCESSO CONCLUIDO COM SUCESSO!
echo ====================================================================
echo.
if "%NO_PAUSE%"=="1" exit /b 0
pause
goto menu

:fail
echo.
echo ====================================================================
echo   [FALHA] O processo foi interrompido com erro.
echo ====================================================================
echo.
if "%NO_PAUSE%"=="1" exit /b 1
pause
goto menu

:end_ok
if "%NO_PAUSE%"=="1" exit /b 0
goto menu
