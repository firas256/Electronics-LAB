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


def test_designs_are_kept_per_lab(client):
    e = client.post("/api/designs", json={"name": "Blinker", "data": {"sim": {"comps": [1]}}}).json()
    m = client.post("/api/designs", json={"name": "Gearbox", "kind": "mechanics", "data": {"parts": [1, 2]}}).json()
    r = client.post("/api/designs", json={"name": "Arm", "kind": "robotics", "data": {"devices": [1, 2, 3]}}).json()
    assert (e["kind"], m["kind"], r["kind"]) == ("electronics", "mechanics", "robotics")
    assert (e["parts"], m["parts"], r["parts"]) == (1, 2, 3)
    assert [d["id"] for d in client.get("/api/designs").json()["designs"]] == [e["id"]]
    assert [d["id"] for d in client.get("/api/designs?kind=robotics").json()["designs"]] == [r["id"]]
    assert len(client.get("/api/designs?kind=all").json()["designs"]) == 3
    assert client.post("/api/designs", json={"name": "x", "kind": "chemistry", "data": {}}).status_code == 422


def test_design_names_are_trimmed_and_never_blank(client):
    d = client.post("/api/designs", json={"name": "  Robot   arm ", "kind": "robotics", "data": {"devices": []}})
    assert d.status_code == 201 and d.json()["name"] == "Robot arm"
    assert client.post("/api/designs", json={"name": "   ", "kind": "robotics", "data": {}}).status_code == 422
    assert client.put(f"/api/designs/{d.json()['id']}", json={"name": " \t "}).status_code == 422
    assert client.get(f"/api/designs/{d.json()['id']}").json()["name"] == "Robot arm"


def test_save_over_a_design_replaces_its_data_and_moves_it_to_the_top(client):
    a = client.post("/api/designs", json={"name": "Arm", "kind": "robotics", "data": {"devices": [1]}}).json()
    b = client.post("/api/designs", json={"name": "Car", "kind": "robotics", "data": {"devices": [1, 2]}}).json()
    assert [d["id"] for d in client.get("/api/designs?kind=robotics").json()["designs"]] == [b["id"], a["id"]]
    up = client.put(f"/api/designs/{a['id']}", json={"data": {"devices": [1, 2, 3, 4]}}).json()
    assert up["name"] == "Arm" and up["parts"] == 4 and up["updated"] >= a["updated"] and up["created"] == a["created"]
    assert client.get(f"/api/designs/{a['id']}").json()["data"] == {"devices": [1, 2, 3, 4]}
    assert [d["id"] for d in client.get("/api/designs?kind=robotics").json()["designs"]] == [a["id"], b["id"]]
    both = client.put(f"/api/designs/{b['id']}", json={"name": "Fast car", "data": {"devices": []}}).json()
    assert (both["name"], both["parts"], both["kind"]) == ("Fast car", 0, "robotics")
    assert client.put("/api/designs/9999", json={"name": "x"}).status_code == 404
    assert client.put(f"/api/designs/{a['id']}", json={"name": "x" * 81}).status_code == 422


def test_too_large_a_design_is_refused_with_a_clear_reason(client, monkeypatch):
    import app.main as main
    monkeypatch.setattr(main, "MAX_JSON", 100)
    r = client.post("/api/designs", json={"name": "Big", "kind": "robotics", "data": {"devices": ["x" * 200]}})
    assert r.status_code == 413 and "too large" in r.json()["detail"]
    assert client.get("/api/designs?kind=robotics").json()["designs"] == []
