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


def test_multiplayer_join_ready_gate_and_speed_lock():
    start = client.post(
        "/api/scenario/start",
        json={"fir_id": "EHAAFIR", "tier": 1, "seed": 42, "player_name": "Lead"},
    )
    assert start.status_code == 200
    d = start.json()
    sid = d["session_id"]
    lead_id = d["player_id"]
    roster = d["snapshot"]["sector_roster"]
    ai_slot = next(s for s in roster if s["owner_type"] == "AI")

    # Join second player into an AI sector
    j = client.post(
        f"/api/session/{sid}/join",
        json={"sector_id": ai_slot["sector_id"], "player_name": "Wingman"},
    )
    assert j.status_code == 200
    p2_id = j.json()["player_id"]
    p2_sector_flights = [
        a for a in j.json()["snapshot"]["aircraft"]
        if a["controller_sector_id"] == ai_slot["sector_id"]
    ]
    assert len(p2_sector_flights) >= 1

    # Cannot unpause before all human players are ready
    blocked = client.post(f"/api/sim/{sid}/control", json={"paused": False, "player_id": lead_id})
    assert blocked.status_code == 400

    # Both players mark ready
    assert client.post(f"/api/session/{sid}/ready", json={"player_id": lead_id, "ready": True}).status_code == 200
    assert client.post(f"/api/session/{sid}/ready", json={"player_id": p2_id, "ready": True}).status_code == 200

    # Non-lead cannot start
    non_lead = client.post(f"/api/sim/{sid}/control", json={"paused": False, "player_id": p2_id})
    assert non_lead.status_code == 403

    # Lead starts session -> speed becomes locked
    started = client.post(f"/api/sim/{sid}/control", json={"paused": False, "player_id": lead_id})
    assert started.status_code == 200
    assert started.json()["snapshot"]["speed_locked"] is True

    # Speed change rejected after start
    spd = client.post(f"/api/sim/{sid}/control", json={"speed_multiplier": 4, "player_id": lead_id})
    assert spd.status_code == 400
