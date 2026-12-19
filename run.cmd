@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "program=%~dp0analyze.py"
set "report=%~dp0result\report.html"
set "runtime=py.exe"
set "opt=-3"
py.exe -3 -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul
if not errorlevel 1 goto run
set "opt="
set "runtime=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if exist "%runtime%" goto run
set "runtime=python.exe"
python.exe -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>nul
if not errorlevel 1 goto run
echo Требуется Python 3.9 или новее.
goto failed

:run
if "%~1"=="" (
  "%runtime%" %opt% "%program%"
) else (
  "%runtime%" %opt% "%program%" "%~1"
)
if errorlevel 1 goto failed
if defined TAKE_TWO_NO_OPEN exit /b 0
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%report%"
) else if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%report%"
) else (
  start "" "%report%"
)
exit /b 0

:failed
echo Анализ прерван. Подробности указаны выше.
if not defined TAKE_TWO_NO_OPEN pause
exit /b 1
