#!/usr/bin/env bash
# Electronics Lab: install what is missing, build the site, start the local server.
# Usage: ./start.sh [--port 8000] [--rebuild] [--no-browser]
set -euo pipefail
cd "$(dirname "$0")"
PORT=8000; REBUILD=0; EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --rebuild) REBUILD=1; shift ;;
    --no-browser) EXTRA+=(--no-browser); shift ;;
    *) echo "unknown option $1"; exit 1 ;;
  esac
done
command -v python3 >/dev/null || { echo "Python 3.10+ is required: https://www.python.org/downloads/"; exit 1; }
command -v npm >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org/"; exit 1; }

if [ ! -d backend/.venv ]; then
  echo "› Creating the Python environment"
  python3 -m venv backend/.venv
fi
backend/.venv/bin/python -m pip install -q -r backend/requirements.txt

if [ ! -d frontend/node_modules ]; then
  echo "› Installing the React app's packages"
  (cd frontend && npm install --no-audit --no-fund)
fi
if [ "$REBUILD" = 1 ] || [ ! -f frontend/dist/index.html ] || [ -n "$(find frontend/src frontend/index.html -newer frontend/dist/index.html 2>/dev/null | head -1)" ]; then
  echo "› Building the site"
  (cd frontend && npm run build)
fi
echo "› Electronics Lab is running at http://127.0.0.1:$PORT  (Ctrl+C to stop)"
cd backend && exec .venv/bin/python run.py --port "$PORT" ${EXTRA[@]+"${EXTRA[@]}"}
