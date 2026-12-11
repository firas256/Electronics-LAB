"""Start the Electronics Lab server: python run.py [--port 8000] [--host 127.0.0.1] [--reload]"""
import argparse
import webbrowser
import threading

import uvicorn

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Run Electronics Lab locally")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--reload", action="store_true", help="restart when Python files change")
    ap.add_argument("--no-browser", action="store_true", help="don't open a browser tab")
    a = ap.parse_args()
    if not a.no_browser:
        threading.Timer(1.2, lambda: webbrowser.open(f"http://{a.host}:{a.port}/")).start()
    uvicorn.run("app.main:app", host=a.host, port=a.port, reload=a.reload)
