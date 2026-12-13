"""Electronics Lab: local web server.

Serves the built React app (frontend/dist) and a small JSON API that keeps
level progress, saved boards, sandbox designs and settings in a SQLite file.
Everything stays on this computer.
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

VERSION = "1.0.0"
ROOT = Path(__file__).resolve().parents[2]
DIST = Path(os.environ.get("ELAB_DIST", ROOT / "frontend" / "dist"))
DB_PATH = Path(os.environ.get("ELAB_DB", ROOT / "backend" / "data" / "lab.db"))
MAX_JSON = 4_000_000  # bytes per saved board or design
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS progress (level_id TEXT PRIMARY KEY, stars INTEGER NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS boards (level_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS designs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, data TEXT NOT NULL,
  parts INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, updated REAL NOT NULL,
  kind TEXT NOT NULL DEFAULT 'electronics');
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    try:
        con.executescript(SCHEMA)
        cols = {r["name"] for r in con.execute("PRAGMA table_info(designs)")}
        if "kind" not in cols:  # databases created before the mechanics and robotics labs
            con.execute("ALTER TABLE designs ADD COLUMN kind TEXT NOT NULL DEFAULT 'electronics'")
        yield con
        con.commit()
    finally:
        con.close()


def check_id(value: str) -> str:
    if not ID_RE.match(value):
        raise HTTPException(status_code=400, detail="ids are 1-40 characters: letters, digits, - or _")
    return value


def dump(data: Any) -> str:
    text = json.dumps(data, separators=(",", ":"))
    if len(text) > MAX_JSON:
        raise HTTPException(status_code=413, detail="that is too large to save (the limit is 4 MB)")
    return text


KINDS = ("electronics", "mechanics", "robotics")


def count_parts(data: Any) -> int:
    for path in (("sim", "comps"), ("parts",), ("devices",)):
        try:
            node = data
            for key in path:
                node = node[key]
            return len(node)
        except (KeyError, TypeError, IndexError):
            continue
    return 0


class Stars(BaseModel):
    stars: int = Field(ge=0, le=3)


class Board(BaseModel):
    data: Any


def clean_name(value: str | None) -> str | None:
    """Design names are trimmed; one made only of spaces is no name at all."""
    if value is None:
        return None
    value = " ".join(value.split())
    if not value:
        raise ValueError("a design needs a name")
    return value


class DesignIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    data: Any
    kind: str = Field(default="electronics", pattern="^(electronics|mechanics|robotics)$")

    _name = field_validator("name")(clean_name)


class DesignPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    data: Any | None = None

    _name = field_validator("name")(clean_name)


class Setting(BaseModel):
    value: Any


app = FastAPI(title="Electronics Lab", version=VERSION)


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "version": VERSION, "frontend_built": (DIST / "index.html").exists()}


# ---------- progress ----------
@app.get("/api/progress")
def get_progress() -> dict:
    with db() as con:
        rows = con.execute("SELECT level_id, stars FROM progress").fetchall()
    return {"levels": {r["level_id"]: r["stars"] for r in rows}}


@app.put("/api/progress/{level_id}")
def put_progress(level_id: str, body: Stars) -> dict:
    check_id(level_id)
    with db() as con:
        row = con.execute("SELECT stars FROM progress WHERE level_id = ?", (level_id,)).fetchone()
        best = max(body.stars, row["stars"] if row else 0)
        con.execute(
            "INSERT INTO progress (level_id, stars, updated) VALUES (?, ?, ?) "
            "ON CONFLICT(level_id) DO UPDATE SET stars = excluded.stars, updated = excluded.updated",
            (level_id, best, time.time()),
        )
    return {"level_id": level_id, "stars": best}


@app.delete("/api/progress")
def reset_progress() -> dict:
    with db() as con:
        con.execute("DELETE FROM progress")
    return {"ok": True}


# ---------- boards (one autosave per level) ----------
@app.get("/api/boards/{level_id}")
def get_board(level_id: str) -> dict:
    check_id(level_id)
    with db() as con:
        row = con.execute("SELECT data, updated FROM boards WHERE level_id = ?", (level_id,)).fetchone()
    if not row:
        return {"level_id": level_id, "data": None, "updated": None}
    return {"level_id": level_id, "data": json.loads(row["data"]), "updated": row["updated"]}


@app.put("/api/boards/{level_id}")
def put_board(level_id: str, body: Board) -> dict:
    check_id(level_id)
    text = dump(body.data)
    now = time.time()
    with db() as con:
        con.execute(
            "INSERT INTO boards (level_id, data, updated) VALUES (?, ?, ?) "
            "ON CONFLICT(level_id) DO UPDATE SET data = excluded.data, updated = excluded.updated",
            (level_id, text, now),
        )
    return {"level_id": level_id, "updated": now}


@app.delete("/api/boards/{level_id}")
def delete_board(level_id: str) -> dict:
    check_id(level_id)
    with db() as con:
        con.execute("DELETE FROM boards WHERE level_id = ?", (level_id,))
    return {"ok": True}


# ---------- sandbox designs ----------
def design_row(r: sqlite3.Row, with_data: bool = False) -> dict:
    out = {"id": r["id"], "name": r["name"], "kind": r["kind"], "parts": r["parts"], "created": r["created"], "updated": r["updated"]}
    if with_data:
        out["data"] = json.loads(r["data"])
    return out


@app.get("/api/designs")
def list_designs(kind: str = Query(default="electronics", pattern="^(electronics|mechanics|robotics|all)$")) -> dict:
    with db() as con:
        sql = "SELECT id, name, kind, parts, created, updated FROM designs"
        args: tuple = ()
        if kind != "all":
            sql, args = sql + " WHERE kind = ?", (kind,)
        rows = con.execute(sql + " ORDER BY updated DESC", args).fetchall()
    return {"designs": [design_row(r) for r in rows]}


@app.post("/api/designs", status_code=201)
def create_design(body: DesignIn) -> dict:
    text, now = dump(body.data), time.time()
    with db() as con:
        cur = con.execute(
            "INSERT INTO designs (name, data, parts, created, updated, kind) VALUES (?, ?, ?, ?, ?, ?)",
            (body.name, text, count_parts(body.data), now, now, body.kind),
        )
        row = con.execute("SELECT * FROM designs WHERE id = ?", (cur.lastrowid,)).fetchone()
    return design_row(row)


@app.get("/api/designs/{design_id}")
def get_design(design_id: int) -> dict:
    with db() as con:
        row = con.execute("SELECT * FROM designs WHERE id = ?", (design_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="design not found")
    return design_row(row, with_data=True)


@app.put("/api/designs/{design_id}")
def update_design(design_id: int, body: DesignPatch) -> dict:
    with db() as con:
        row = con.execute("SELECT * FROM designs WHERE id = ?", (design_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="design not found")
        name = body.name or row["name"]
        data = dump(body.data) if body.data is not None else row["data"]
        parts = count_parts(body.data) if body.data is not None else row["parts"]
        con.execute("UPDATE designs SET name = ?, data = ?, parts = ?, updated = ? WHERE id = ?",
                    (name, data, parts, time.time(), design_id))
        row = con.execute("SELECT * FROM designs WHERE id = ?", (design_id,)).fetchone()
    return design_row(row)


@app.delete("/api/designs/{design_id}")
def delete_design(design_id: int) -> dict:
    with db() as con:
        cur = con.execute("DELETE FROM designs WHERE id = ?", (design_id,))
    if not cur.rowcount:
        raise HTTPException(status_code=404, detail="design not found")
    return {"ok": True}


# ---------- settings ----------
@app.get("/api/settings")
def get_settings() -> dict:
    with db() as con:
        rows = con.execute("SELECT key, value FROM settings").fetchall()
    return {"settings": {r["key"]: json.loads(r["value"]) for r in rows}}


@app.put("/api/settings/{key}")
def put_setting(key: str, body: Setting) -> dict:
    check_id(key)
    with db() as con:
        con.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, dump(body.value)),
        )
    return {"key": key, "value": body.value}


# ---------- the React app ----------
if (DIST / "index.html").exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="site")
else:
    @app.get("/", response_class=HTMLResponse)
    def not_built() -> str:
        return (
            "<!doctype html><title>Electronics Lab</title><body style='font:16px system-ui;padding:40px'>"
            "<h1>The site is not built yet</h1><p>Run <code>npm install</code> and <code>npm run build</code> "
            "in the <code>frontend</code> folder, then restart this server. Or use <code>./start.sh</code>.</p>"
        )
