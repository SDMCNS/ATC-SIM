"""Deterministic algorithmic AI Sector Controller (non-LLM) for non-human sectors."""

from __future__ import annotations
from typing import Dict, List
from shapely.geometry import Point, Polygon

from .airspace import haversine_nm
from .models import ConflictAlert, ControlState, Sector3D, SectorAssignment, SimAircraft
from .performance import get_aircraft_perf


class AIController:
    """Rule-based automated controller managing all AI-assigned sectors in the FIR."""

    def __init__(self, sectors: List[Sector3D]) -> None:
        self.sector_map: Dict[str, Sector3D] = {s.sector_id: s for s in sectors}
        self.sector_polys: Dict[str, Polygon] = {
            s.sector_id: Polygon([(p.lon, p.lat) for p in s.polygon]) for s in sectors
        }
        self._last_run_sec: float = -10.0

    def step(
        self,
        sim_time: float,
        roster: Dict[str, SectorAssignment],
        aircraft: Dict[str, SimAircraft],
        conflicts: List[ConflictAlert],
    ) -> None:
        if sim_time - self._last_run_sec < 5.0:
            return
        self._last_run_sec = sim_time

        ai_sector_ids = {sid for sid, slot in roster.items() if slot.owner_type == "AI"}
        if not ai_sector_ids:
            return

        # 1. Auto-accept INBOUND flights entering an AI-owned sector
        for ac in aircraft.values():
            if ac.control_state == ControlState.INBOUND and ac.controller_sector_id in ai_sector_ids:
                sec = self.sector_map.get(ac.controller_sector_id)
                poly = self.sector_polys.get(ac.controller_sector_id)
                if sec and poly:
                    dist_entry = haversine_nm(ac.lat, ac.lon, ac.planned_route[0].lat, ac.planned_route[0].lon) if ac.planned_route else 999.0
                    if dist_entry <= 10.0 or poly.contains(Point(ac.lon, ac.lat)):
                        ac.control_state = ControlState.CONTROLLED
                        ac.cleared_direct_fix = ac.exit_fix
                        ac.cleared_fl = ac.exit_fl

        # 2. Deterministic conflict avoidance inside AI sectors
        for conf in conflicts:
            a = aircraft.get(conf.flight_a)
            b = aircraft.get(conf.flight_b)
            if not a or not b:
                continue
            if a.controller_sector_id in ai_sector_ids and a.control_state == ControlState.CONTROLLED:
                sec = self.sector_map[a.controller_sector_id]
                perf = get_aircraft_perf(a.ac_type)
                cand_fl = min(sec.max_fl, perf.ceiling_fl, int(round(a.fl / 10) * 10) + 20)
                if abs(cand_fl - b.fl) >= 15:
                    a.cleared_fl = cand_fl
                else:
                    a.cleared_heading = (a.heading_deg + 25.0) % 360.0
                    a.cleared_direct_fix = None

        # 3. Auto-handoff when approaching AI sector exit
        for ac in aircraft.values():
            if ac.control_state == ControlState.CONTROLLED and ac.controller_sector_id in ai_sector_ids:
                dist_exit = haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
                if dist_exit <= 10.0:
                    ac.control_state = ControlState.OUTBOUND
