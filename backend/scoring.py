"""Scoring and efficiency benchmarking against flights_actual.parquet."""

from __future__ import annotations
from typing import List

from .config import DIRECT_ROUTING_PTS_PER_NM
from .models import ControlState, ScoreBreakdown, SimAircraft


def recompute_score(score: ScoreBreakdown, aircraft: List[SimAircraft]) -> ScoreBreakdown:
    """Recalculate efficiency metrics and total score across all flights."""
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
    else:
        score.player_total_nm = 0.0
        score.actual_benchmark_nm = 0.0
        score.planned_benchmark_nm = 0.0
        score.efficiency_vs_actual_pct = 100.0
        score.direct_routing_bonus = 0

    penalties = (
        score.cpdlc_penalties
        + score.voice_penalties
        + score.late_accept_penalties
        + score.off_profile_penalties
        + score.missed_readback_penalties
        + score.separation_lost_penalties
    )
    score.total_score = score.direct_routing_bonus + score.handoff_bonus - penalties
    return score
