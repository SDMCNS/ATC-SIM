"""End-to-end API integration tests for ATC-SIM FastAPI backend."""

from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)


def test_health_and_reference_endpoints():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    firs = client.get("/api/firs").json()["firs"]
    assert len(firs) >= 8

    secs = client.get("/api/firs/EGTTFIR/sectors").json()["sectors"]
    assert len(secs) >= 4

    tiers = client.get("/api/tiers").json()["tiers"]
    assert "1" in tiers or 1 in tiers


def test_scenario_lifecycle_api():
    start = client.post(
        "/api/scenario/start",
        json={"fir_id": "EHAAFIR", "tier": 1, "seed": 42},
    )
    assert start.status_code == 200
    data = start.json()
    sid = data["session_id"]
    snap = data["snapshot"]
    assert len(snap["aircraft"]) >= 1

    inbound_ac = next(a for a in snap["aircraft"] if a["control_state"] == "INBOUND")
    fid = inbound_ac["flight_id"]
    acc = client.post(f"/api/sim/{sid}/accept/{fid}")
    assert acc.status_code == 200
    assert acc.json()["ok"] is True

    clr = client.post(
        f"/api/sim/{sid}/clearance",
        json={"flight_id": fid, "channel": "CPDLC", "target_fl": 330},
    )
    assert clr.status_code == 200
    assert clr.json()["ok"] is True

    ctrl = client.post(f"/api/sim/{sid}/control", json={"speed_multiplier": 2})
    assert ctrl.status_code == 200
    assert ctrl.json()["snapshot"]["speed_multiplier"] == 2
