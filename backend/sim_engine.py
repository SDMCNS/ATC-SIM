"""Core 1Hz 3D ATC Simulation Engine: kinematics, separation/STCA/MTCD, handoffs, and weather."""

from __future__ import annotations
import math
import random
from typing import Dict, List, Optional, Tuple
import uuid
from shapely.geometry import Point, Polygon

from .ai_controller import AIController
from .airspace import destination_point, haversine_nm, initial_bearing_deg
from .comms import CommsManager
from .config import (
    ENROUTE_H_SEP_NM,
    HANDOFF_OFF_PROFILE_PENALTY,
    HANDOFF_PERFECT_PTS,
    LATE_ACCEPT_PENALTY,
    MTCD_LOOKAHEAD_SEC,
    NON_RVSM_VERTICAL_SEP_FT,
    SEPARATION_LOSS_PENALTY,
    STCA_LOOKAHEAD_SEC,
    TIER_PRESETS,
    TMA_H_SEP_NM,
    VERTICAL_SEP_FT,
    WAKE_MINIMA_NM,
)
from .models import (
    ABIMessage,
    AirspaceEnvironment,
    ClearanceCommand,
    CommChannel,
    ConflictAlert,
    ControlState,
    ExitProposal,
    LatLon,
    NavFix,
    PilotRequest,
    RealismOptions,
    ScoreBreakdown,
    Sector3D,
    SectorAssignment,
    SectorType,
    SimAircraft,
    SimStateSnapshot,
    WeatherCell,
)
from .performance import get_aircraft_perf, ias_mach_to_tas_kts
from .scoring import recompute_score


def _angle_diff_deg(target: float, current: float) -> float:
    return (target - current + 540.0) % 360.0 - 180.0


class SimEngine:
    """Stateful 3D ATC simulation engine."""

    def __init__(
        self,
        env: AirspaceEnvironment,
        scenario_aircraft: List[SimAircraft],
        realism: RealismOptions,
        duration_min: int = 20,
        seed: Optional[int] = None,
        lead_player_id: Optional[str] = None,
        lead_player_name: str = "Controller 1",
    ) -> None:
        self.rng = random.Random(seed)
        self.env = env
        self.active_sector: Sector3D = next(
            s for s in env.sectors if s.sector_id == env.active_sector_id
        )
        self.sector_map: Dict[str, Sector3D] = {s.sector_id: s for s in env.sectors}
        self.sector_polys: Dict[str, Polygon] = {
            s.sector_id: Polygon([(p.lon, p.lat) for p in s.polygon]) for s in env.sectors
        }
        self.sector_poly = self.sector_polys[self.active_sector.sector_id]
        self.lead_player_id = lead_player_id
        self.sector_roster: Dict[str, SectorAssignment] = {}
        for sec in env.sectors:
            if lead_player_id and sec.sector_id == self.active_sector.sector_id:
                self.sector_roster[sec.sector_id] = SectorAssignment(
                    sector_id=sec.sector_id,
                    sector_name=sec.name,
                    owner_type="HUMAN",
                    player_id=lead_player_id,
                    player_name=lead_player_name,
                    ready=False,
                )
            else:
                self.sector_roster[sec.sector_id] = SectorAssignment(
                    sector_id=sec.sector_id,
                    sector_name=sec.name,
                    owner_type="AI",
                    player_id=None,
                    player_name="AI Controller",
                    ready=True,
                )
        self.ai_controller = AIController(env.sectors)
        self.sua_polys: List[Tuple[int, int, Polygon]] = [
            (s.min_fl, s.max_fl, Polygon([(p.lon, p.lat) for p in s.polygon]))
            for s in env.suas
            if s.active
        ]
        self.fix_lookup: Dict[str, NavFix] = {f.ident: f for f in env.fixes}
        self.realism = realism

        self.pending_spawns: List[SimAircraft] = [a for a in scenario_aircraft if a.spawn_time_sec < 999000]
        self.reserve_pool: Dict[str, List[SimAircraft]] = {s.sector_id: [] for s in env.sectors}
        for a in scenario_aircraft:
            if a.spawn_time_sec >= 999000:
                sid = a.controller_sector_id or self.active_sector.sector_id
                self.reserve_pool.setdefault(sid, []).append(a)
        preset = TIER_PRESETS.get(realism.tier, TIER_PRESETS[1])
        self.max_per_sector: int = max(3, min(10, preset["target_ac_count"] // 2))
        self.aircraft: Dict[str, SimAircraft] = {}
        self.comms = CommsManager(rng=self.rng)
        self.score = ScoreBreakdown()
        self.conflicts: List[ConflictAlert] = []
        self.pilot_requests: List[PilotRequest] = []
        self.weather_cells: List[WeatherCell] = []

        self.sim_time_sec: float = 0.0
        self.duration_sec: float = float(max(300, duration_min * 60))
        self.paused: bool = True
        self.speed_multiplier: int = 1
        self.session_started: bool = False
        self.speed_locked: bool = False
        self.game_over: bool = False
        self.game_over_reason: Optional[str] = None
        self.scenario_complete: bool = False
        self._late_penalized: set[str] = set()
        self._active_violation_pairs: set[Tuple[str, str]] = set()
        self._active_sua_violations: set[str] = set()
        self._next_req_time: float = 45.0
        self._next_failure_check: float = 90.0
        self._failures_triggered: int = 0
        self._next_proposal_time: float = 75.0
        self.abi_messages: List[ABIMessage] = []
        self._abi_sent: set[str] = set()
        self.exit_proposals: List[ExitProposal] = []
        self._accepted_proposals: Dict[str, ExitProposal] = {}

        # Wind
        if realism.aloft_wind:
            self.wind_dir_deg = float(self.rng.choice([240, 260, 280, 300, 90]))
            self.wind_speed_kts = float(self.rng.randint(25, 55))
        else:
            self.wind_dir_deg = 270.0
            self.wind_speed_kts = 0.0

        # Weather cells
        if realism.weather_cells:
            for i in range(2):
                self.weather_cells.append(
                    WeatherCell(
                        cell_id=f"WX{i+1}",
                        lat=self.active_sector.center.lat + self.rng.uniform(-0.35, 0.35),
                        lon=self.active_sector.center.lon + self.rng.uniform(-0.45, 0.45),
                        radius_nm=self.rng.uniform(7.0, 12.0),
                        top_fl=self.rng.randint(280, 390),
                        vx_kts=self.rng.uniform(10.0, 22.0),
                        vy_kts=self.rng.uniform(-8.0, 8.0),
                    )
                )

        # Spawn t=0 aircraft immediately and emit initial ABIs
        self._spawn_due_aircraft()
        self._emit_abi_messages()

    def _spawn_due_aircraft(self) -> None:
        still_waiting: List[SimAircraft] = []
        for ac in self.pending_spawns:
            if self.sim_time_sec >= ac.spawn_time_sec:
                self.aircraft[ac.flight_id] = ac
                self.comms.log(
                    self.sim_time_sec,
                    f"INBOUND {ac.callsign} ({ac.ac_type}) via {ac.entry_fix} FL{ac.entry_fl:03d} [{ac.entry_mode.value}]",
                )
            else:
                still_waiting.append(ac)
        self.pending_spawns = still_waiting

    def accept_flight(self, flight_id: str) -> Tuple[bool, str]:
        ac = self.aircraft.get(flight_id)
        if not ac:
            return False, "Flight not found"
        if ac.control_state != ControlState.INBOUND:
            return False, "Flight already assumed or exited"
        ac.control_state = ControlState.CONTROLLED
        self.comms.log(self.sim_time_sec, f"ASSUMED {ac.callsign} -> EXIT {ac.exit_fix} FL{ac.exit_fl:03d}")
        return True, "Accepted"

    def handoff_flight(self, flight_id: str) -> Tuple[bool, str]:
        ac = self.aircraft.get(flight_id)
        if not ac:
            return False, "Flight not found"
        if ac.control_state != ControlState.CONTROLLED:
            return False, "Flight not under your control"

        dist_to_exit = haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
        fl_diff = abs(ac.fl - ac.exit_fl)

        if self.realism.loa_strict and (dist_to_exit > 35.0 or fl_diff > 25.0):
            self.score.off_profile_penalties += HANDOFF_OFF_PROFILE_PENALTY
            self.comms.log(
                self.sim_time_sec,
                f"HANDOFF WARNING {ac.callsign} to {ac.to_sector}: OFF-PROFILE (dist {dist_to_exit:.0f}NM, ΔFL {fl_diff:.0f}) (-{HANDOFF_OFF_PROFILE_PENALTY} pts)",
            )
        else:
            self.score.handoff_bonus += HANDOFF_PERFECT_PTS
            self.comms.log(
                self.sim_time_sec,
                f"HANDOFF {ac.callsign} -> {ac.to_sector} [{ac.handoff_type.value}] (+{HANDOFF_PERFECT_PTS} pts)",
            )

        ac.control_state = ControlState.OUTBOUND
        return True, "Handed off"

    def issue_clearance(self, cmd: ClearanceCommand) -> Tuple[bool, str]:
        ac = self.aircraft.get(cmd.flight_id)
        if not ac:
            return False, "Flight not found"
        if ac.control_state not in (ControlState.CONTROLLED, ControlState.INBOUND):
            return False, "Flight not controllable"
        return self.comms.issue_clearance(
            self.sim_time_sec,
            ac,
            cmd,
            self.realism,
            self.env.fixes,
            self.score,
        )

    def correct_readback(self, readback_id: str) -> Tuple[bool, str]:
        cmd = self.comms.correct_readback(self.sim_time_sec, readback_id, self.score)
        if not cmd:
            return False, "Readback not found or already resolved"
        ac = self.aircraft.get(cmd.flight_id)
        if ac:
            self._apply_command(ac, cmd)
        return True, "Readback corrected"

    def resolve_pilot_request(self, request_id: str, approve: bool) -> Tuple[bool, str]:
        for req in self.pilot_requests:
            if req.request_id == request_id and not req.resolved:
                req.resolved = True
                if approve:
                    ac = self.aircraft.get(req.flight_id)
                    if ac:
                        self._apply_command(ac, req.suggested_command)
                        self.comms.log(self.sim_time_sec, f"APPROVED REQ {req.callsign}: {req.summary}")
                else:
                    self.comms.log(self.sim_time_sec, f"UNABLE REQ {req.callsign}: {req.summary}")
                return True, "Request resolved"
        return False, "Request not found"

    def _apply_command(self, ac: SimAircraft, cmd: ClearanceCommand) -> None:
        if cmd.resume_nav:
            ac.cleared_heading = None
            ac.cleared_direct_fix = ac.exit_fix
            ac.holding_fix = None
        if cmd.direct_fix:
            ac.cleared_direct_fix = cmd.direct_fix
            ac.cleared_heading = None
            ac.holding_fix = None
        if cmd.heading_deg is not None:
            ac.cleared_heading = cmd.heading_deg % 360.0
            ac.cleared_direct_fix = None
            ac.holding_fix = None
        if cmd.target_fl is not None:
            ac.cleared_fl = cmd.target_fl
        if cmd.target_ias is not None:
            ac.cleared_ias = cmd.target_ias
            ac.cleared_mach = None
        if cmd.target_mach is not None:
            ac.cleared_mach = cmd.target_mach
            ac.cleared_ias = None
        if cmd.hold_fix:
            ac.holding_fix = cmd.hold_fix

    def step(self, dt_sec: float = 1.0) -> None:
        if self.paused or self.game_over or self.scenario_complete:
            return

        self.sim_time_sec += dt_sec
        self._replenish_sectors()
        self._spawn_due_aircraft()
        self._emit_abi_messages()

        # Run deterministic AI controllers for AI-owned sectors
        self.ai_controller.step(self.sim_time_sec, self.sector_roster, self.aircraft, self.conflicts)

        # Process comms
        due_cmds = self.comms.tick(self.sim_time_sec, self.aircraft, self.score)
        for fid, cmd in due_cmds:
            ac = self.aircraft.get(fid)
            if ac:
                self._apply_command(ac, cmd)

        # Move weather cells
        for cell in self.weather_cells:
            d_nm = math.hypot(cell.vx_kts, cell.vy_kts) * (dt_sec / 3600.0)
            if d_nm > 0:
                brg = (math.degrees(math.atan2(cell.vx_kts, cell.vy_kts)) + 360.0) % 360.0
                cell.lat, cell.lon = destination_point(cell.lat, cell.lon, brg, d_nm)

        # Advance aircraft kinematics (keep EXITED aircraft flying for 60s fade-out)
        for ac in self.aircraft.values():
            if ac.control_state == ControlState.EXITED:
                if ac.exit_time_sec is not None and (self.sim_time_sec - ac.exit_time_sec) > 65.0:
                    continue
            self._advance_aircraft(ac, dt_sec)

        # Occasional pilot requests
        if self.realism.pilot_requests and self.sim_time_sec >= self._next_req_time:
            self._next_req_time = self.sim_time_sec + self.rng.uniform(75.0, 130.0)
            self._maybe_spawn_pilot_request()

        # Rare individual aircraft failure (e.g. GNSS / FMS nav loss)
        if self.sim_time_sec >= self._next_failure_check:
            self._next_failure_check = self.sim_time_sec + 60.0
            self._maybe_trigger_aircraft_failure()

        # Occasional external FIR exit-point change proposal
        if self.sim_time_sec >= self._next_proposal_time:
            self._next_proposal_time = self.sim_time_sec + 95.0
            self._maybe_spawn_exit_proposal()

        # Separation & STCA/MTCD
        self._check_separation_and_conflicts()
        recompute_score(self.score, list(self.aircraft.values()))

        # Check completion (timed session OR all flights exited)
        if self.sim_time_sec >= self.duration_sec or (
            not self.pending_spawns
            and all(a.control_state == ControlState.EXITED for a in self.aircraft.values())
        ):
            self.scenario_complete = True

    def _advance_aircraft(self, ac: SimAircraft, dt_sec: float) -> None:
        perf = get_aircraft_perf(ac.ac_type)

        # Lateral target heading (no circling: auto-sequence from intermediate DCT fix to exit)
        if ac.gnss_failure:
            target_hdg = ac.cleared_heading if ac.cleared_heading is not None else ac.heading_deg
        elif ac.cleared_heading is not None:
            target_hdg = ac.cleared_heading
        elif ac.cleared_direct_fix and ac.cleared_direct_fix in self.fix_lookup:
            fx = self.fix_lookup[ac.cleared_direct_fix]
            d_fix = haversine_nm(ac.lat, ac.lon, fx.lat, fx.lon)
            if ac.cleared_direct_fix != ac.exit_fix and d_fix <= 3.0:
                ac.cleared_direct_fix = ac.exit_fix
                target_hdg = initial_bearing_deg(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
            else:
                target_hdg = initial_bearing_deg(ac.lat, ac.lon, fx.lat, fx.lon)
        else:
            target_hdg = initial_bearing_deg(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)

        diff = _angle_diff_deg(target_hdg, ac.heading_deg)
        max_turn = perf.turn_rate_dps * dt_sec
        if abs(diff) <= max_turn:
            ac.heading_deg = target_hdg
        else:
            ac.heading_deg = (ac.heading_deg + math.copysign(max_turn, diff)) % 360.0

        # Vertical movement
        fl_diff = ac.cleared_fl - ac.fl
        if abs(fl_diff) < 0.1:
            ac.fl = float(ac.cleared_fl)
            ac.vs_fpm = 0.0
        elif fl_diff > 0:
            step_fl = (perf.climb_vs_fpm / 100.0) * (dt_sec / 60.0)
            ac.fl = min(float(ac.cleared_fl), ac.fl + step_fl)
            ac.vs_fpm = perf.climb_vs_fpm
        else:
            step_fl = (perf.descent_vs_fpm / 100.0) * (dt_sec / 60.0)
            ac.fl = max(float(ac.cleared_fl), ac.fl - step_fl)
            ac.vs_fpm = -perf.descent_vs_fpm

        # Speed & wind
        ac.tas_kts = ias_mach_to_tas_kts(ac.fl, ac.cleared_ias, ac.cleared_mach, perf)
        wind_to_deg = (self.wind_dir_deg + 180.0) % 360.0
        vx = ac.tas_kts * math.sin(math.radians(ac.heading_deg)) + self.wind_speed_kts * math.sin(math.radians(wind_to_deg))
        vy = ac.tas_kts * math.cos(math.radians(ac.heading_deg)) + self.wind_speed_kts * math.cos(math.radians(wind_to_deg))
        ac.gs_kts = max(100.0, math.hypot(vx, vy))
        track_deg = (math.degrees(math.atan2(vx, vy)) + 360.0) % 360.0

        step_nm = ac.gs_kts * (dt_sec / 3600.0)
        new_lat, new_lon = destination_point(ac.lat, ac.lon, track_deg, step_nm)

        ac_sec = self.sector_map.get(ac.controller_sector_id or "") or self.active_sector
        ac_poly = self.sector_polys.get(ac_sec.sector_id) or self.sector_poly
        in_3d = (
            ac_sec.min_fl <= ac.fl <= ac_sec.max_fl
            and ac_poly.contains(Point(new_lon, new_lat))
        )

        if in_3d and ac.enter_time_sec is None:
            ac.enter_time_sec = self.sim_time_sec
            if ac.fpl is not None:
                ac.fpl.copn_actual = self._nearest_fix(new_lat, new_lon, ac.entry_fix)
                ac.fpl.copn_fl_actual = int(round(ac.fl))
        if in_3d and ac.control_state != ControlState.EXITED:
            ac.distance_flown_nm += step_nm
            if ac.control_state == ControlState.INBOUND and ac.flight_id not in self._late_penalized:
                self._late_penalized.add(ac.flight_id)
                self.score.late_accept_penalties += LATE_ACCEPT_PENALTY
                self.comms.log(
                    self.sim_time_sec,
                    f"LATE ACCEPT: {ac.callsign} entered sector without assumption (-{LATE_ACCEPT_PENALTY} pts)",
                )

        ac.lat = new_lat
        ac.lon = new_lon
        if ac.fpl is not None and ac.control_state != ControlState.EXITED:
            ac.fpl.actual_fl = int(round(ac.fl))
            ac.fpl.assigned_fl = ac.cleared_fl
            ac.fpl.actual_gs_kts = int(round(ac.gs_kts))
            if ac.cleared_ias is not None:
                ac.fpl.assigned_gs_label = f"{ac.cleared_ias}kt"
            elif ac.cleared_mach is not None:
                ac.fpl.assigned_gs_label = f"M{ac.cleared_mach:.2f}"
            else:
                ac.fpl.assigned_gs_label = "STD"
        if int(self.sim_time_sec) % 10 == 0:
            ac.trail.append(LatLon(lat=round(new_lat, 4), lon=round(new_lon, 4)))
            if len(ac.trail) > 30:
                ac.trail = ac.trail[-30:]

        # Exit condition: only mark EXITED once the aircraft has actually left the 3D sector
        # (either laterally outside sector_poly OR vertically outside [min_fl, max_fl])
        if ac.control_state != ControlState.EXITED:
            dist_exit = haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
            if not in_3d and (ac.enter_time_sec is not None or dist_exit <= 8.0):
                ac.control_state = ControlState.EXITED
                ac.exit_time_sec = self.sim_time_sec
                if ac.fpl is not None:
                    ac.fpl.copx_actual = self._nearest_fix(ac.lat, ac.lon, ac.exit_fix)
                    ac.fpl.copx_fl_actual = int(round(ac.fl))
                if ac.flight_id in self._accepted_proposals:
                    prop = self._accepted_proposals[ac.flight_id]
                    d_new = haversine_nm(ac.lat, ac.lon, prop.new_exit_lat, prop.new_exit_lon)
                    if d_new > 12.0 and ac.cleared_direct_fix != prop.new_exit_fix:
                        self.score.coordination_penalties += 80
                        self.comms.log(
                            self.sim_time_sec,
                            f"COORDINATION FAILED: {ac.callsign} missed proposed exit {prop.new_exit_fix} (-80 pts)",
                        )
                self.comms.log(
                    self.sim_time_sec,
                    f"EXITED {ac.callsign} ({ac.distance_flown_nm:.1f} NM vs {ac.actual_sector_dist_nm:.1f} NM actual)",
                )

    def _nearest_fix(self, lat: float, lon: float, fallback: str) -> str:
        best = fallback
        best_d = 20.0
        for fx in self.env.fixes:
            d = haversine_nm(lat, lon, fx.lat, fx.lon)
            if d < best_d:
                best_d = d
                best = fx.ident
        return best

    def _maybe_spawn_pilot_request(self) -> None:
        controlled = [a for a in self.aircraft.values() if a.control_state == ControlState.CONTROLLED]
        if not controlled:
            return
        ac = self.rng.choice(controlled)
        if any(r.flight_id == ac.flight_id and not r.resolved for r in self.pilot_requests):
            return
        if ac.fpl and ac.fpl.rfl > ac.cleared_fl + 10 and ac.fpl.rfl <= self.active_sector.max_fl:
            req = PilotRequest(
                request_id=str(uuid.uuid4())[:8],
                flight_id=ac.flight_id,
                callsign=ac.callsign,
                request_type="STEP_CLIMB",
                summary=f"REQUEST RFL FL{ac.fpl.rfl:03d}",
                suggested_command=ClearanceCommand(
                    flight_id=ac.flight_id,
                    channel=CommChannel.VOICE,
                    target_fl=ac.fpl.rfl,
                ),
                created_at=self.sim_time_sec,
            )
        else:
            req = PilotRequest(
                request_id=str(uuid.uuid4())[:8],
                flight_id=ac.flight_id,
                callsign=ac.callsign,
                request_type="DCT",
                summary=f"REQUEST DIRECT {ac.exit_fix}",
                suggested_command=ClearanceCommand(
                    flight_id=ac.flight_id,
                    channel=CommChannel.VOICE,
                    direct_fix=ac.exit_fix,
                ),
                created_at=self.sim_time_sec,
            )
        self.pilot_requests.append(req)
        self.comms.log(self.sim_time_sec, f"PILOT REQ <- {ac.callsign}: {req.summary}")

    def _maybe_trigger_aircraft_failure(self) -> None:
        """Rarely trigger an individual aircraft failure (e.g., GNSS/FMS loss)."""
        if self._failures_triggered >= 2:
            return
        # ~12% chance per minute check after t=90s -> rare event
        if self.rng.random() > 0.12:
            return
        candidates = [
            a for a in self.aircraft.values()
            if a.control_state == ControlState.CONTROLLED and not a.gnss_failure
        ]
        if not candidates:
            return
        ac = self.rng.choice(candidates)
        ac.gnss_failure = True
        ac.failure_type = "GNSS_FAIL"
        ac.cleared_direct_fix = None
        if ac.cleared_heading is None:
            ac.cleared_heading = ac.heading_deg
        self._failures_triggered += 1
        self.comms.log(
            self.sim_time_sec,
            f"PAN-PAN {ac.callsign}: GNSS/FMS FAILURE — UNABLE WAYPOINTS, VECTOR VIA HEADING!",
        )

    def _replenish_sectors(self) -> None:
        """Match incoming aircraft pace to exiting aircraft pace per sector."""
        for sid in self.sector_roster:
            active_cnt = sum(
                1 for a in self.aircraft.values()
                if a.controller_sector_id == sid and a.control_state != ControlState.EXITED
            )
            queued_cnt = sum(
                1 for a in self.pending_spawns
                if a.controller_sector_id == sid
            )
            pool = self.reserve_pool.get(sid, [])
            while active_cnt + queued_cnt < self.max_per_sector and pool:
                nxt = pool.pop(0)
                nxt.spawn_time_sec = self.sim_time_sec + 45.0
                self.pending_spawns.append(nxt)
                queued_cnt += 1

    def _emit_abi_messages(self) -> None:
        """Emit Advance Boundary Information (ABI) 4 minutes before inbound aircraft enter."""
        updated: List[ABIMessage] = []
        for abi in self.abi_messages:
            if abi.flight_id not in self.aircraft:
                updated.append(abi)
        self.abi_messages = updated

        for ac in self.pending_spawns:
            if ac.flight_id in self._abi_sent:
                continue
            eta = ac.spawn_time_sec - self.sim_time_sec
            if 0 < eta <= 240.0:
                self._abi_sent.add(ac.flight_id)
                target_sec = ac.controller_sector_id or self.active_sector.sector_id
                self.abi_messages.append(
                    ABIMessage(
                        abi_id=str(uuid.uuid4())[:8],
                        flight_id=ac.flight_id,
                        callsign=ac.callsign,
                        ac_type=ac.ac_type,
                        from_sector=ac.from_sector,
                        to_sector=target_sec,
                        copn_fix=ac.entry_fix,
                        entry_lat=ac.planned_route[0].lat if ac.planned_route else ac.lat,
                        entry_lon=ac.planned_route[0].lon if ac.planned_route else ac.lon,
                        eta_sec=int(round(eta)),
                        expected_fl=ac.entry_fl,
                        entry_mode=ac.entry_mode,
                        expected_path=[LatLon(lat=w.lat, lon=w.lon) for w in ac.planned_route],
                        exit_fix=ac.exit_fix,
                        exit_fl=ac.exit_fl,
                    )
                )

    def _maybe_spawn_exit_proposal(self) -> None:
        """External FIR proposes an alternate exit point for a controlled flight."""
        controlled = [
            a for a in self.aircraft.values()
            if a.control_state == ControlState.CONTROLLED
            and not a.gnss_failure
            and len(a.dct_options) >= 2
            and a.flight_id not in self._accepted_proposals
            and not any(p.flight_id == a.flight_id and p.status == "PENDING" for p in self.exit_proposals)
        ]
        if not controlled:
            return
        ac = self.rng.choice(controlled)
        alt_fixes = [f for f in ac.dct_options if f != ac.exit_fix and f in self.fix_lookup]
        if not alt_fixes:
            return
        new_fix_ident = self.rng.choice(alt_fixes)
        new_fx = self.fix_lookup[new_fix_ident]
        prop = ExitProposal(
            proposal_id=str(uuid.uuid4())[:8],
            flight_id=ac.flight_id,
            callsign=ac.callsign,
            sector_id=ac.controller_sector_id or self.active_sector.sector_id,
            from_fir=ac.to_sector,
            old_exit_fix=ac.exit_fix,
            new_exit_fix=new_fix_ident,
            new_exit_lat=new_fx.lat,
            new_exit_lon=new_fx.lon,
            created_at=self.sim_time_sec,
        )
        self.exit_proposals.append(prop)
        self.comms.log(
            self.sim_time_sec,
            f"EXT FIR {ac.to_sector} PROPOSES: {ac.callsign} EXIT VIA {new_fix_ident} (WAS {ac.exit_fix})",
        )

    def resolve_exit_proposal(self, proposal_id: str, accept: bool) -> Tuple[bool, str]:
        for prop in self.exit_proposals:
            if prop.proposal_id == proposal_id and prop.status == "PENDING":
                if accept:
                    prop.status = "ACCEPTED"
                    self.score.coordination_bonus += 50
                    ac = self.aircraft.get(prop.flight_id)
                    if ac:
                        ac.exit_fix = prop.new_exit_fix
                        ac.exit_lat = prop.new_exit_lat
                        ac.exit_lon = prop.new_exit_lon
                        if ac.fpl:
                            ac.fpl.copx_planned = prop.new_exit_fix
                        self._accepted_proposals[ac.flight_id] = prop
                    self.comms.log(
                        self.sim_time_sec,
                        f"PROPOSAL ACCEPTED: {prop.callsign} -> NEW EXIT {prop.new_exit_fix} (+50 pts, route aircraft!)",
                    )
                else:
                    prop.status = "DECLINED"
                    self.score.coordination_penalties += 15
                    self.comms.log(
                        self.sim_time_sec,
                        f"PROPOSAL DECLINED: {prop.callsign} keeps {prop.old_exit_fix} (-15 pts)",
                    )
                return True, prop.status
        return False, "Proposal not found"

    def _check_separation_and_conflicts(self) -> None:
        active = [
            a for a in self.aircraft.values()
            if a.control_state in (ControlState.CONTROLLED, ControlState.OUTBOUND)
        ]
        alerts: List[ConflictAlert] = []
        base_h_min = TMA_H_SEP_NM if self.active_sector.sector_type == SectorType.TMA else ENROUTE_H_SEP_NM

        current_pairs: set[Tuple[str, str]] = set()
        current_suas: set[str] = set()

        for i in range(len(active)):
            a = active[i]
            # SUA violation check (serious penalty + SEPARATION LOST flag, no game over)
            for min_fl, max_fl, poly in self.sua_polys:
                if min_fl <= a.fl <= max_fl and poly.contains(Point(a.lon, a.lat)):
                    current_suas.add(a.flight_id)
                    if a.flight_id not in self._active_sua_violations:
                        self.score.separation_lost_count += 1
                        self.score.separation_lost_penalties += SEPARATION_LOSS_PENALTY
                        self.comms.log(
                            self.sim_time_sec,
                            f"SEPARATION LOST (SUA): {a.callsign} entered Danger Area at FL{int(a.fl):03d} (-{SEPARATION_LOSS_PENALTY} pts)",
                        )
                    break

            for j in range(i + 1, len(active)):
                b = active[j]
                h_dist = haversine_nm(a.lat, a.lon, b.lat, b.lon)
                v_dist = abs(a.fl - b.fl) * 100.0

                non_rvsm_pair = (
                    (a.fpl is not None and not a.fpl.rvsm_capable)
                    or (b.fpl is not None and not b.fpl.rvsm_capable)
                )
                v_min = (
                    NON_RVSM_VERTICAL_SEP_FT
                    if (
                        (not self.realism.rvsm_enforced and max(a.fl, b.fl) > 410)
                        or (non_rvsm_pair and 290 <= max(a.fl, b.fl) <= 410)
                        or max(a.fl, b.fl) > 410
                    )
                    else VERTICAL_SEP_FT
                )
                h_min = base_h_min
                if self.realism.wake_turbulence:
                    wake_pair = WAKE_MINIMA_NM.get((a.wake_category, b.wake_category)) or WAKE_MINIMA_NM.get((b.wake_category, a.wake_category))
                    if wake_pair:
                        h_min = max(h_min, wake_pair)

                if h_dist < h_min and v_dist < v_min:
                    pair_key = (min(a.flight_id, b.flight_id), max(a.flight_id, b.flight_id))
                    current_pairs.add(pair_key)
                    if pair_key not in self._active_violation_pairs:
                        self.score.separation_lost_count += 1
                        self.score.separation_lost_penalties += SEPARATION_LOSS_PENALTY
                        self.comms.log(
                            self.sim_time_sec,
                            f"SEPARATION LOST: {a.callsign} & {b.callsign} ({h_dist:.1f}NM, {int(v_dist)}ft) (-{SEPARATION_LOSS_PENALTY} pts)",
                        )
                    alerts.append(
                        ConflictAlert(
                            flight_a=a.flight_id,
                            callsign_a=a.callsign,
                            flight_b=b.flight_id,
                            callsign_b=b.callsign,
                            horizontal_nm=round(h_dist, 2),
                            vertical_ft=round(v_dist, 0),
                            time_to_cpa_sec=0.0,
                            severity="VIOLATION",
                        )
                    )
                    continue

                # Lookahead CPA (3D: STCA <= 2 min at exact minima; MTCD <= 5 min at minima + 10%)
                stca_hit = self._predict_conflict(a, b, STCA_LOOKAHEAD_SEC, h_min, v_min)
                if stca_hit is not None:
                    cpa_t, cpa_h, cpa_v = stca_hit
                    alerts.append(
                        ConflictAlert(
                            flight_a=a.flight_id,
                            callsign_a=a.callsign,
                            flight_b=b.flight_id,
                            callsign_b=b.callsign,
                            horizontal_nm=round(cpa_h, 2),
                            vertical_ft=round(cpa_v, 0),
                            time_to_cpa_sec=round(cpa_t, 1),
                            severity="STCA",
                        )
                    )
                else:
                    mtcd_hit = self._predict_conflict(
                        a, b, MTCD_LOOKAHEAD_SEC, h_min * 1.10, v_min * 1.10
                    )
                    if mtcd_hit is not None:
                        cpa_t, cpa_h, cpa_v = mtcd_hit
                        alerts.append(
                            ConflictAlert(
                                flight_a=a.flight_id,
                                callsign_a=a.callsign,
                                flight_b=b.flight_id,
                                callsign_b=b.callsign,
                                horizontal_nm=round(cpa_h, 2),
                                vertical_ft=round(cpa_v, 0),
                                time_to_cpa_sec=round(cpa_t, 1),
                                severity="MTCD",
                            )
                        )
        self._active_violation_pairs = current_pairs
        self._active_sua_violations = current_suas
        self.conflicts = alerts

    @staticmethod
    def _project_fl(ac: SimAircraft, t_sec: float) -> float:
        raw = ac.fl + (ac.vs_fpm / 100.0) * (t_sec / 60.0)
        if ac.vs_fpm > 0:
            return min(float(ac.cleared_fl), raw)
        if ac.vs_fpm < 0:
            return max(float(ac.cleared_fl), raw)
        return ac.fl

    def _predict_conflict(
        self,
        a: SimAircraft,
        b: SimAircraft,
        horizon_sec: float,
        h_limit: float,
        v_limit: float,
    ) -> Optional[Tuple[float, float, float]]:
        for t in range(15, int(horizon_sec) + 1, 15):
            alat, alon = destination_point(a.lat, a.lon, a.heading_deg, a.gs_kts * (t / 3600.0))
            blat, blon = destination_point(b.lat, b.lon, b.heading_deg, b.gs_kts * (t / 3600.0))
            h = haversine_nm(alat, alon, blat, blon)
            afl = self._project_fl(a, float(t))
            bfl = self._project_fl(b, float(t))
            v = abs(afl - bfl) * 100.0
            if h < h_limit and v < v_limit:
                return float(t), h, v
        return None

    def snapshot(self, for_player_id: Optional[str] = None) -> SimStateSnapshot:
        my_sector_id = self.active_sector.sector_id
        if for_player_id:
            for slot in self.sector_roster.values():
                if slot.player_id == for_player_id:
                    my_sector_id = slot.sector_id
                    break

        abis = [
            a for a in self.abi_messages
            if not for_player_id or a.to_sector == my_sector_id
        ]
        props = [
            p for p in self.exit_proposals
            if p.status == "PENDING" and (not for_player_id or p.sector_id == my_sector_id)
        ]

        return SimStateSnapshot(
            sim_time_sec=round(self.sim_time_sec, 1),
            duration_sec=self.duration_sec,
            paused=self.paused,
            speed_multiplier=self.speed_multiplier,
            session_started=self.session_started,
            speed_locked=self.speed_locked,
            lead_player_id=self.lead_player_id,
            my_sector_id=my_sector_id,
            max_per_sector=self.max_per_sector,
            sector_roster=list(self.sector_roster.values()),
            abi_messages=abis,
            exit_proposals=props,
            game_over=self.game_over,
            game_over_reason=self.game_over_reason,
            separation_lost=(len(self._active_violation_pairs) > 0 or len(self._active_sua_violations) > 0),
            scenario_complete=self.scenario_complete,
            voice_busy_until=round(self.comms.voice_busy_until, 1),
            wind_dir_deg=self.wind_dir_deg,
            wind_speed_kts=self.wind_speed_kts,
            aircraft=list(self.aircraft.values()),
            conflicts=self.conflicts,
            pending_uplinks=self.comms.pending_uplinks,
            readback_queue=[r for r in self.comms.readback_queue if not r.resolved],
            pilot_requests=[r for r in self.pilot_requests if not r.resolved],
            weather_cells=self.weather_cells,
            comms_log=self.comms.comms_log[-30:],
            score=self.score,
        )
