@echo off
rem Electronics Lab for Windows: install, build and start the local server.
cd /d "%~dp0"
where python >nul 2>nul || (echo Python 3.10+ is required: https://www.python.org/downloads/ & exit /b 1)
where npm >nul 2>nul || (echo Node.js 18+ is required: https://nodejs.org/ & exit /b 1)
if not exist backend\.venv python -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -q -r backend\requirements.txt
if not exist frontend\node_modules (cd frontend & call npm install --no-audit --no-fund & cd ..)
cd frontend & call npm run build & cd ..
echo Electronics Lab is running at http://127.0.0.1:8000  (Ctrl+C to stop)
cd backend & .venv\Scripts\python run.py --port 8000
