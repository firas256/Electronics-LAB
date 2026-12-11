import importlib
import os

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ELAB_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("ELAB_DIST", str(tmp_path / "no-dist"))
    import app.main as main
    importlib.reload(main)
    return TestClient(main.app)


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ok"] is True


def test_progress_keeps_best(client):
    assert client.get("/api/progress").json() == {"levels": {}}
    assert client.put("/api/progress/hello", json={"stars": 2}).json()["stars"] == 2
    assert client.put("/api/progress/hello", json={"stars": 1}).json()["stars"] == 2
    assert client.put("/api/progress/hello", json={"stars": 3}).json()["stars"] == 3
    assert client.get("/api/progress").json() == {"levels": {"hello": 3}}
    assert client.put("/api/progress/hello", json={"stars": 7}).status_code == 422
    assert client.put("/api/progress/bad%20id", json={"stars": 1}).status_code == 400
    client.delete("/api/progress")
    assert client.get("/api/progress").json() == {"levels": {}}


def test_boards_roundtrip(client):
    assert client.get("/api/boards/hello").json()["data"] is None
    board = {"sim": {"cols": 30, "comps": [{"type": "led"}]}, "hints": 1}
    assert client.put("/api/boards/hello", json={"data": board}).status_code == 200
    assert client.get("/api/boards/hello").json()["data"] == board
    client.delete("/api/boards/hello")
    assert client.get("/api/boards/hello").json()["data"] is None


def test_designs_crud(client):
    d = client.post("/api/designs", json={"name": " Blinker ", "data": {"sim": {"comps": [1, 2, 3]}}}).json()
    assert d["name"] == "Blinker" and d["parts"] == 3
    assert [x["id"] for x in client.get("/api/designs").json()["designs"]] == [d["id"]]
    assert client.get(f"/api/designs/{d['id']}").json()["data"] == {"sim": {"comps": [1, 2, 3]}}
    up = client.put(f"/api/designs/{d['id']}", json={"name": "Two blinkers"}).json()
    assert up["name"] == "Two blinkers" and up["parts"] == 3
    assert client.delete(f"/api/designs/{d['id']}").status_code == 200
    assert client.get(f"/api/designs/{d['id']}").status_code == 404
    assert client.post("/api/designs", json={"name": "", "data": {}}).status_code == 422


def test_settings(client):
    client.put("/api/settings/sound", json={"value": False})
    client.put("/api/settings/lastLevel", json={"value": 4})
    assert client.get("/api/settings").json()["settings"] == {"sound": False, "lastLevel": 4}


def test_site_message_when_not_built(client):
    r = client.get("/")
    assert r.status_code == 200 and "not built" in r.text
