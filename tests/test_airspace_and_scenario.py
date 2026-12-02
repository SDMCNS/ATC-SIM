"""Tests for Phase 1: Data Loader, 3D Airspace Partitioning, and Scenario Generation."""

from shapely.geometry import Point, Polygon

from backend.airspace import build_airspace_environment, haversine_nm
from backend.models import ScenarioRequest
from backend.scenario import generate_scenario
from backend.sim_engine import SimEngine


def test_airspace_partitioning_egttfir():
    env = build_airspace_environment("EGTTFIR", include_sua=True)
    assert env.fir_id == "EGTTFIR"
    assert len(env.sectors) >= 4
    assert len(env.fixes) > 50
    assert len(env.airways) > 10
    assert len(env.suas) == 1
    tmas = [s for s in env.sectors if s.sector_type.value == "TMA"]
    assert len(tmas) >= 1


def test_scenario_generation_seeded():
    req = ScenarioRequest(fir_id="EHAAFIR", tier=2, seed=42)
    env, aircraft, realism = generate_scenario(req)
    assert env.fir_id == "EHAAFIR"
    assert len(aircraft) >= 5
    for ac in aircraft:
        assert ac.callsign
        assert ac.planned_sector_dist_nm >= 10.0
        assert ac.actual_sector_dist_nm > 0.0
        assert haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon) > 5.0


def test_scenario_entry_exit_not_inside_sua():
    req = ScenarioRequest(fir_id="EGTTFIR", tier=3, seed=123)
    env, aircraft, realism = generate_scenario(req)
    assert realism.sua_active is True
    sua_polys = [
        (s.min_fl, s.max_fl, Polygon([(p.lon, p.lat) for p in s.polygon]))
        for s in env.suas
        if s.active
    ]
    assert len(sua_polys) >= 1
    for ac in aircraft:
        for min_fl, max_fl, poly in sua_polys:
            if min_fl <= ac.fl <= max_fl:
                assert not poly.contains(Point(ac.lon, ac.lat))
            if min_fl <= ac.entry_fl <= max_fl:
                assert not poly.contains(Point(ac.planned_route[0].lon, ac.planned_route[0].lat))
            if min_fl <= ac.exit_fl <= max_fl:
                assert not poly.contains(Point(ac.exit_lon, ac.exit_lat))

    # Also verify no flight hits an SUA in its first 150s after spawn/accept
    for ac in aircraft:
        eng = SimEngine(env, [ac.model_copy(update={"spawn_time_sec": 0.0})], realism, seed=123)
        eng.accept_flight(ac.flight_id)
        for _ in range(150):
            eng.step(1.0)
            assert not (eng.game_over and "SUA PENETRATION" in (eng.game_over_reason or "")), (
                f"{ac.callsign} unavoidably hit SUA: {eng.game_over_reason}"
            )
