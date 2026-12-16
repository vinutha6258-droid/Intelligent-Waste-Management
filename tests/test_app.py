
import os
import tempfile
import pytest

from app import create_app


@pytest.fixture()
def client():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)

    app = create_app({
        "TESTING": True,
        "DATABASE": path
    })

    with app.test_client() as client:
        # Log in as the seeded admin account.
        response = client.post(
            "/login",
            json={
                "username": "admin",
                "password": "EcoTrack@123"
            }
        )

        assert response.status_code == 200

        token = response.get_json()["token"]

        # Authenticate all subsequent requests as admin.
        client.environ_base["HTTP_AUTHORIZATION"] = f"Bearer {token}"

        yield client

    # Close SQLite connections before deleting the temporary database.
    with app.app_context():
        from database import get_db
        db = get_db()
        db.close()

    if os.path.exists(path):
        os.unlink(path)


def test_dashboard_and_seed_data(client):
    assert client.get("/").status_code == 302

    bins = client.get("/api/bins").get_json()
    assert len(bins) == 4


def test_manual_reading(client):
    response = client.put(
        "/api/bins/1/reading",
        json={"fill_level": 96}
    )

    assert response.status_code == 200

    bins = client.get("/api/bins").get_json()

    bin_one = next(b for b in bins if b["id"] == 1)
    assert bin_one["status"] == "Full"


def test_collection_flow(client):
    # Ensure bin 1 is sufficiently full for assignment.
    reading = client.put(
        "/api/bins/1/reading",
        json={"fill_level": 85}
    )
    assert reading.status_code == 200

    response = client.post(
        "/api/collections",
        json={
            "bin_id": 1,
            "worker_id": 1
        }
    )

    assert response.status_code == 201

    task_id = response.get_json()["id"]

    completed = client.put(
        f"/api/collections/{task_id}/complete"
    )

    assert completed.status_code == 200

    bins = client.get("/api/bins").get_json()
    bin_one = next(b for b in bins if b["id"] == 1)

    assert bin_one["fill_level"] == 0
