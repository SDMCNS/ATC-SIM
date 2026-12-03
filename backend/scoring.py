"""Scoring and efficiency benchmarking against flights_actual.parquet."""

from __future__ import annotations
from typing import List

from .config import DIRECT_ROUTING_PTS_PER_NM
from .models import ControlState, ScoreBreakdown, SimAircraft
from .performance import get_aircraft_perf


def recompute_score(score: ScoreBreakdown, aircraft: List[SimAircraft]) -> ScoreBreakdown:
    """Recalculate efficiency metrics, fuel/CO2 savings, and total score across all flights."""
    exited = [a for a in aircraft if a.control_state == ControlState.EXITED]
    score.flights_handled = len(exited)

    if exited:
        player_nm = sum(a.distance_flown_nm for a in exited)
        actual_nm = sum(a.actual_sector_dist_nm for a in exited)
        planned_nm = sum(a.planned_sector_dist_nm for a in exited)
        score.player_total_nm = round(player_nm, 2)
        score.actual_benchmark_nm = round(actual_nm, 2)
        score.planned_benchmark_nm = round(planned_nm, 2)
        score.efficiency_vs_actual_pct = round((actual_nm / max(0.1, player_nm)) * 100.0, 1)
        nm_saved = max(0.0, actual_nm - player_nm)
        score.direct_routing_bonus = int(round(nm_saved * DIRECT_ROUTING_PTS_PER_NM))

        fuel_saved = 0.0
        for a in exited:
            perf = get_aircraft_perf(a.ac_type)
            saved_i = a.actual_sector_dist_nm - a.distance_flown_nm
            # Approximate kg/NM burn from OpenAP fuel_c1 (~3.5-8.5 kg/NM)
            kg_per_nm = max(2.5, min(14.0, perf.fuel_c1 * 4.8))
            fuel_saved += saved_i * kg_per_nm
        score.fuel_saved_kg = round(fuel_saved, 1)
        score.co2_saved_kg = round(fuel_saved * 3.16, 1)
    else:
        score.player_total_nm = 0.0
        score.actual_benchmark_nm = 0.0
        score.planned_benchmark_nm = 0.0
        score.fuel_saved_kg = 0.0
        score.co2_saved_kg = 0.0
        score.efficiency_vs_actual_pct = 100.0
        score.direct_routing_bonus = 0

    penalties = (
        score.cpdlc_penalties
        + score.voice_penalties
        + score.late_accept_penalties
        + score.off_profile_penalties
        + score.missed_readback_penalties
        + score.separation_lost_penalties
        + score.coordination_penalties
    )
    score.total_score = (
        score.direct_routing_bonus
        + score.handoff_bonus
        + score.coordination_bonus
        - penalties
    )
    return score
