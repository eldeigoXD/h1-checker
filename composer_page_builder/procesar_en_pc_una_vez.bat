@echo off
TITLE DDC Composer Builder - Procesar 1 vez en PC (Ollama)
cd /d "%~dp0"
echo ============================================================
echo   PROCESADOR ON-DEMAND EN PC (Ollama + image_bank.db)
echo   (Se ejecuta UNA sola vez y termina - NO queda escuchando)
echo ============================================================
echo.
..\venv\Scripts\python.exe pc_process_once.py %1
echo.
pause
