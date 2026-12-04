@echo off
title DDC Composer Page Builder
cd /d "%~dp0"
echo ========================================================
echo   INICIANDO DDC COMPOSER PAGE BUILDER (PORT 5005)
echo ========================================================
echo.
echo Para conexion directa con el navegador, asegurate de tener
echo Helium/Chrome abierto con lanzar_helium_sesion.bat
echo.
..\venv\Scripts\python.exe app.py
pause
