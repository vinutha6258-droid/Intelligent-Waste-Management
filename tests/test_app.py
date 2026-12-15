import os
import tempfile
import pytest
from app import create_app

@pytest.fixture()
def client():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    app = create_app({"TESTING": True, "DATABASE": path})
    with app.test_client() as client:
        yield client
    os.unlink(path)

def test_dashboard_and_seed_data(client):
    assert client.get("/").status_code == 200
    bins = client.get("/api/bins").get_json()
    assert len(bins) == 4

def test_manual_reading(client):
    response = client.put("/api/bins/1/reading", json={"fill_level": 96})
    assert response.status_code == 200
    bins = client.get("/api/bins").get_json()
    assert next(b for b in bins if b["id"] == 1)["status"] == "Full"

def test_collection_flow(client):
    response = client.post("/api/collections", json={"bin_id": 1, "worker_id": 1})
    assert response.status_code == 201
    task_id = response.get_json()["id"]
    completed = client.put(f"/api/collections/{task_id}/complete")
    assert completed.status_code == 200
    bin_one = next(b for b in client.get("/api/bins").get_json() if b["id"] == 1)
    assert bin_one["fill_level"] == 0
