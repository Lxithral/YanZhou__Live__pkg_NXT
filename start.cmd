@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
rem 默认开放局域网访问；传入 local 参数时仅监听本机 127.0.0.1。
if /i "%~1"=="local" set "HOST=127.0.0.1"
if /i "%~1"=="local" (
  echo 正在启动烟洲直播包装服务：仅本机模式，包装输出和控制都在这台电脑上完成。
) else (
  echo 正在启动烟洲直播包装服务：本机为 OBS 显示端，启动完成后会给出控制电脑要填的链接。
)
echo.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start-windows.ps1"
set "launch_status=%errorlevel%"
if not "%launch_status%"=="0" pause
exit /b %launch_status%
