"""Tests for Phase 2: 3D Simulation Engine, CPDLC/Voice Comms, Readback Errors, and Separation."""

from backend.models import (
    AirspaceEnvironment,
    ClearanceCommand,
    CommChannel,
    ControlState,
    LatLon,
    RealismOptions,
    Sector3D,
    SectorType,
    SimAircraft,
)
from backend.sim_engine import SimEngine


def _make_test_env() -> AirspaceEnvironment:
    poly = [
        LatLon(lat=51.0, lon=0.0),
        LatLon(lat=51.0, lon=3.0),
        LatLon(lat=53.0, lon=3.0),
        LatLon(lat=53.0, lon=0.0),
        LatLon(lat=51.0, lon=0.0),
    ]
    sec = Sector3D(
        sector_id="TEST_SEC",
        fir_id="TESTFIR",
        name="Test Sector",
        sector_type=SectorType.ENROUTE,
        min_fl=100,
        max_fl=400,
        polygon=poly,
        center=LatLon(lat=52.0, lon=1.5),
    )
    return AirspaceEnvironment(
        fir_id="TESTFIR",
        fir_polygon=poly,
        sectors=[sec],
        active_sector_id="TEST_SEC",
        fixes=[],
        airways=[],
    )


def _make_ac(fid: str, cs: str, lat: float, lon: float, fl: float, hdg: float) -> SimAircraft:
    return SimAircraft(
        flight_id=fid,
        ectrl_id=1001,
        callsign=cs,
        ac_type="A320",
        wake_category="M",
        adep="EGLL",
        ades="EHAM",
        lat=lat,
        lon=lon,
        fl=fl,
        heading_deg=hdg,
        tas_kts=440.0,
        gs_kts=440.0,
        vs_fpm=0.0,
        cleared_fl=int(fl),
        control_state=ControlState.CONTROLLED,
        exit_lat=52.0,
        exit_lon=2.9,
        exit_fl=int(fl),
    )


def test_cpdlc_vs_voice_and_readback_error_missed():
    env = _make_test_env()
    ac = _make_ac("F1", "BAW123", 52.0, 0.5, 300.0, 90.0)
    realism = RealismOptions(tier=2, readback_error_prob=1.0)
    eng = SimEngine(env, [ac], realism, seed=7)

    # CPDLC has lower penalty and delayed execution
    ok, _ = eng.issue_clearance(
        ClearanceCommand(flight_id="F1", channel=CommChannel.CPDLC, target_fl=320)
    )
    assert ok
    assert eng.score.cpdlc_penalties == 5
    assert eng.aircraft["F1"].cleared_fl == 300  # Not yet executed

    # Voice with 100% readback error probability
    ok, _ = eng.issue_clearance(
        ClearanceCommand(flight_id="F1", channel=CommChannel.VOICE, target_fl=340)
    )
    assert ok
    assert eng.score.voice_penalties == 15
    assert len(eng.comms.readback_queue) == 1

    # Let readback window expire without catching it
    eng.paused = False
    for _ in range(25):
        eng.step(1.0)
    assert eng.score.missed_readback_penalties > 0
    assert eng.aircraft["F1"].cleared_fl != 340  # Wrong FL applied


def test_readback_error_caught_in_time():
    env = _make_test_env()
    ac = _make_ac("F1", "BAW123", 52.0, 0.5, 300.0, 90.0)
    realism = RealismOptions(tier=2, readback_error_prob=1.0)
    eng = SimEngine(env, [ac], realism, seed=7)

    eng.issue_clearance(ClearanceCommand(flight_id="F1", channel=CommChannel.VOICE, target_fl=340))
    rb_id = eng.comms.readback_queue[0].readback_id
    ok, _ = eng.correct_readback(rb_id)
    assert ok
    assert eng.aircraft["F1"].cleared_fl == 340
    assert eng.score.readback_errors_caught == 1
    assert eng.score.missed_readback_penalties == 0


def test_loss_of_separation_deducts_points_and_flags_separation_lost():
    env = _make_test_env()
    ac1 = _make_ac("F1", "BAW101", 52.0, 1.50, 320.0, 90.0)
    ac2 = _make_ac("F2", "DLH202", 52.0, 1.53, 320.0, 270.0)  # ~1.1 NM apart, same FL
    eng = SimEngine(env, [ac1, ac2], RealismOptions(tier=1), seed=1)
    assert eng.paused is True  # Starts paused for shift handover
    eng.paused = False

    eng.step(1.0)
    assert eng.game_over is False
    snap = eng.snapshot()
    assert snap.separation_lost is True
    assert snap.score.separation_lost_count == 1
    assert snap.score.separation_lost_penalties == 500


def test_mtcd_5_minute_lookahead():
    env = _make_test_env()
    # Two head-on aircraft ~40 NM apart at 440 kts each -> ~880 kts closing -> CPA in ~164s (MTCD, <= 300s)
    ac1 = _make_ac("F1", "BAW101", 52.0, 1.00, 320.0, 90.0)
    ac2 = _make_ac("F2", "DLH202", 52.0, 2.08, 320.0, 270.0)
    eng = SimEngine(env, [ac1, ac2], RealismOptions(tier=1), seed=1)
    eng.paused = False

    eng.step(1.0)
    assert eng.game_over is False
    assert any(c.severity == "MTCD" and c.time_to_cpa_sec <= 300.0 for c in eng.conflicts)


def test_no_false_conflict_when_climbing_to_safe_cleared_fl():
    env = _make_test_env()
    # A is at FL300 climbing to FL320; B is level at FL350 directly ahead.
    # Clamped to cleared_fl=320, vertical sep stays >= 3000 ft -> NO conflict.
    ac1 = _make_ac("F1", "BAW101", 52.0, 1.00, 300.0, 90.0)
    ac1.cleared_fl = 320
    ac1.vs_fpm = 1800.0
    ac2 = _make_ac("F2", "DLH202", 52.0, 1.40, 350.0, 270.0)
    eng = SimEngine(env, [ac1, ac2], RealismOptions(tier=1), seed=1)
    eng.paused = False

    eng.step(1.0)
    assert eng.game_over is False
    assert len(eng.conflicts) == 0


def test_mtcd_ten_percent_buffer():
    env = _make_test_env()
    # Parallel tracks ~5.2 NM apart (lat diff 0.087 deg) and 1050 ft apart (within 5.5 NM & 1100 ft -> MTCD, not STCA)
    ac1 = _make_ac("F1", "BAW101", 52.000, 1.00, 320.0, 90.0)
    ac2 = _make_ac("F2", "DLH202", 52.087, 1.40, 330.5, 270.0)
    eng = SimEngine(env, [ac1, ac2], RealismOptions(tier=1), seed=1)
    eng.paused = False

    eng.step(1.0)
    assert eng.game_over is False
    assert any(c.severity == "MTCD" for c in eng.conflicts)
    assert not any(c.severity == "STCA" for c in eng.conflicts)
