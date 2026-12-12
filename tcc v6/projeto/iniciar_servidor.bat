@echo off
setlocal
cd /d "%~dp0"

py -3.12 -c "import flask, pyodbc" >nul 2>&1
if errorlevel 1 (
    echo Python 3.12 com Flask e pyodbc nao foi encontrado.
    echo Verifique a instalacao do Python e das dependencias.
    pause
    exit /b 1
)

start "Servidor Flask - Animais" /D "%~dp0" cmd /k py -3.12 app.py

powershell -NoProfile -Command "$url = 'http://127.0.0.1:5000'; $limite = (Get-Date).AddSeconds(30); do { try { $null = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2; Start-Process $url; exit 0 } catch { Start-Sleep -Milliseconds 500 } } while ((Get-Date) -lt $limite); Write-Error 'O servidor Flask nao respondeu em 30 segundos.'; exit 1"
if errorlevel 1 (
    echo O servidor nao iniciou. Veja a janela do Flask para conferir o erro.
    pause
    exit /b 1
)
