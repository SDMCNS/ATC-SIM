"""Pydantic data models for Airspace, Scenarios, Simulation State, Comms, and Scoring."""

from __future__ import annotations
from enum import Enum
from typing import Dict, List, Optional, Tuple
from pydantic import BaseModel, Field


class SectorType(str, Enum):
    ENROUTE = "ENROUTE"
    TMA = "TMA"


class HandoffType(str, Enum):
    INTERNAL = "INTERNAL"
    FIR_BOUNDARY = "FIR_BOUNDARY"


class EntryExitMode(str, Enum):
    HORIZONTAL = "HORIZONTAL"
    VERTICAL = "VERTICAL"
    BOTH = "BOTH"


class ControlState(str, Enum):
    INBOUND = "INBOUND"         # Approaching sector, awaiting controller Accept
    CONTROLLED = "CONTROLLED"   # Assumed by player
    OUTBOUND = "OUTBOUND"       # Handed off to next sector/FIR
    EXITED = "EXITED"           # Left sector completely


class CommChannel(str, Enum):
    CPDLC = "CPDLC"
    VOICE = "VOICE"


class LatLon(BaseModel):
    lat: float
    lon: float


class CoordinationPoint(BaseModel):
    ident: str
    lat: float
    lon: float
    neighbor_id: str
    handoff_type: HandoffType


class Sector3D(BaseModel):
    sector_id: str
    fir_id: str
    name: str
    sector_type: SectorType
    min_fl: int
    max_fl: int
    polygon: List[LatLon]
    center: LatLon
    adjacent_internal: List[str] = Field(default_factory=list)
    adjacent_firs: List[str] = Field(default_factory=list)
    cops: List[CoordinationPoint] = Field(default_factory=list)
    airport_ident: Optional[str] = None
    runway_heading: Optional[float] = None


class SpecialUseAirspace(BaseModel):
    sua_id: str
    name: str
    min_fl: int
    max_fl: int
    polygon: List[LatLon]
    active: bool = True


class NavFix(BaseModel):
    ident: str
    lat: float
    lon: float
    kind: str = "FIX"  # FIX, VOR, NDB, AIRPORT


class AirwaySegment(BaseModel):
    route_id: str
    points: List[LatLon]


class AirspaceEnvironment(BaseModel):
    fir_id: str
    fir_polygon: List[LatLon]
    sectors: List[Sector3D]
    active_sector_id: str
    fixes: List[NavFix]
    airways: List[AirwaySegment]
    suas: List[SpecialUseAirspace] = Field(default_factory=list)


class RealismOptions(BaseModel):
    tier: int = 1
    voice_channel_blocking: bool = False
    voice_only_ratio: float = 0.0
    rvsm_enforced: bool = False
    loa_strict: bool = False
    wake_turbulence: bool = False
    aloft_wind: bool = False
    sua_active: bool = False
    weather_cells: bool = False
    callsign_confusion: bool = False
    pilot_requests: bool = False
    readback_error_prob: float = 0.05
    voice_rt_enabled: bool = False
    expert_voice_mode: bool = False


class ScenarioRequest(BaseModel):
    fir_id: str = "EGTTFIR"
    sector_id: Optional[str] = None
    tier: int = 1
    duration_min: int = 20
    seed: Optional[int] = None
    player_name: str = "Controller 1"
    realism: Optional[RealismOptions] = None


class SectorAssignment(BaseModel):
    sector_id: str
    sector_name: str
    owner_type: str = "AI"  # "HUMAN" | "AI"
    player_id: Optional[str] = None
    player_name: str = "AI Controller"
    ready: bool = True


class ABIMessage(BaseModel):
    abi_id: str
    flight_id: str
    callsign: str
    ac_type: str
    from_sector: str
    to_sector: str
    copn_fix: str
    entry_lat: float
    entry_lon: float
    eta_sec: int
    expected_fl: int
    entry_mode: EntryExitMode
    expected_path: List[LatLon] = Field(default_factory=list)
    exit_fix: str
    exit_fl: int


class ExitProposal(BaseModel):
    proposal_id: str
    flight_id: str
    callsign: str
    sector_id: str
    from_fir: str
    old_exit_fix: str
    new_exit_fix: str
    new_exit_lat: float
    new_exit_lon: float
    created_at: float
    status: str = "PENDING"  # "PENDING" | "ACCEPTED" | "DECLINED"


class Waypoint4D(BaseModel):
    lat: float
    lon: float
    fl: int
    time_sec: float


class ClearanceCommand(BaseModel):
    flight_id: str
    channel: CommChannel
    heading_deg: Optional[float] = None
    direct_fix: Optional[str] = None
    target_fl: Optional[int] = None
    target_ias: Optional[int] = None
    target_mach: Optional[float] = None
    hold_fix: Optional[str] = None
    resume_nav: bool = False


class PendingUplink(BaseModel):
    uplink_id: str
    flight_id: str
    callsign: str
    channel: CommChannel
    command: ClearanceCommand
    issued_at: float
    execute_at: float
    summary: str


class ReadbackEvent(BaseModel):
    readback_id: str
    flight_id: str
    callsign: str
    intended_summary: str
    spoken_summary: str
    is_error: bool
    intended_command: ClearanceCommand
    actual_command: ClearanceCommand
    created_at: float
    expires_at: float
    resolved: bool = False
    caught_by_controller: bool = False


class PilotRequest(BaseModel):
    request_id: str
    flight_id: str
    callsign: str
    request_type: str  # "DCT" | "STEP_CLIMB" | "WX_DEV"
    summary: str
    suggested_command: ClearanceCommand
    created_at: float
    resolved: bool = False


class WeatherCell(BaseModel):
    cell_id: str
    lat: float
    lon: float
    radius_nm: float
    top_fl: int
    vx_kts: float
    vy_kts: float


class FPLData(BaseModel):
    callsign: str
    ac_type: str
    wake_category: str
    operator: str = "ATC"
    registration: str = "SYNTH"
    flight_rules: str = "I"
    flight_type: str = "S"
    equipage: str = "SDE2E3FGIJ1RWY/LB1"
    rvsm_capable: bool = True
    cpdlc_capable: bool = True
    adep: str
    ades: str
    eobt: str = ""
    eta: str = ""
    rfl: int = 340
    planned_fl: int = 340
    assigned_fl: int = 340
    actual_fl: int = 340
    planned_exit_fl: int = 340
    copn_planned: str = ""
    copn_fl_planned: int = 340
    copn_actual: Optional[str] = None
    copn_fl_actual: Optional[int] = None
    copx_planned: str = ""
    copx_fl_planned: int = 340
    copx_actual: Optional[str] = None
    copx_fl_actual: Optional[int] = None
    planned_gs_kts: int = 440
    assigned_gs_label: str = "STD"
    actual_gs_kts: int = 440
    route_string: str = ""


class SimAircraft(BaseModel):
    flight_id: str
    ectrl_id: int
    callsign: str
    ac_type: str
    wake_category: str
    adep: str
    ades: str
    cpdlc_equipped: bool = True
    gnss_failure: bool = False
    failure_type: Optional[str] = None

    # Current 4D state
    lat: float
    lon: float
    fl: float
    heading_deg: float
    tas_kts: float
    gs_kts: float
    vs_fpm: float

    # Active clearances
    cleared_fl: int
    cleared_heading: Optional[float] = None
    cleared_direct_fix: Optional[str] = None
    cleared_ias: Optional[int] = None
    cleared_mach: Optional[float] = None
    holding_fix: Optional[str] = None

    # Sector & Handoff metadata
    control_state: ControlState = ControlState.INBOUND
    controller_sector_id: Optional[str] = None
    handover_status: str = "INBOUND"  # "ATTENTION" | "ON_COURSE" | "INBOUND"
    entry_mode: EntryExitMode = EntryExitMode.HORIZONTAL
    exit_mode: EntryExitMode = EntryExitMode.HORIZONTAL
    from_sector: str = "EXT"
    to_sector: str = "EXT"
    handoff_type: HandoffType = HandoffType.FIR_BOUNDARY
    entry_fix: str = "ENTRY"
    entry_fl: int = 300
    exit_fix: str = "EXIT"
    exit_lat: float = 0.0
    exit_lon: float = 0.0
    exit_fl: int = 300
    planned_route: List[Waypoint4D] = Field(default_factory=list)
    dct_options: List[str] = Field(default_factory=list)
    fpl: Optional[FPLData] = None

    # Efficiency tracking
    spawn_time_sec: float = 0.0
    enter_time_sec: Optional[float] = None
    exit_time_sec: Optional[float] = None
    distance_flown_nm: float = 0.0
    planned_sector_dist_nm: float = 0.0
    actual_sector_dist_nm: float = 0.0
    actual_sector_time_sec: float = 0.0
    trail: List[LatLon] = Field(default_factory=list)


class ConflictAlert(BaseModel):
    flight_a: str
    callsign_a: str
    flight_b: str
    callsign_b: str
    horizontal_nm: float
    vertical_ft: float
    time_to_cpa_sec: float
    severity: str  # "MTCD" | "STCA" | "VIOLATION"


class ScoreBreakdown(BaseModel):
    total_score: int = 0
    direct_routing_bonus: int = 0
    handoff_bonus: int = 0
    cpdlc_penalties: int = 0
    voice_penalties: int = 0
    late_accept_penalties: int = 0
    off_profile_penalties: int = 0
    missed_readback_penalties: int = 0
    separation_lost_penalties: int = 0
    separation_lost_count: int = 0
    coordination_bonus: int = 0
    coordination_penalties: int = 0
    player_total_nm: float = 0.0
    actual_benchmark_nm: float = 0.0
    planned_benchmark_nm: float = 0.0
    fuel_saved_kg: float = 0.0
    co2_saved_kg: float = 0.0
    efficiency_vs_actual_pct: float = 100.0
    flights_handled: int = 0
    cpdlc_count: int = 0
    voice_count: int = 0
    readback_errors_total: int = 0
    readback_errors_caught: int = 0


class SimStateSnapshot(BaseModel):
    sim_time_sec: float
    duration_sec: float = 1200.0
    paused: bool
    speed_multiplier: int
    session_started: bool = False
    speed_locked: bool = False
    lead_player_id: Optional[str] = None
    my_sector_id: Optional[str] = None
    max_per_sector: int = 5
    sector_roster: List[SectorAssignment] = Field(default_factory=list)
    abi_messages: List[ABIMessage] = Field(default_factory=list)
    exit_proposals: List[ExitProposal] = Field(default_factory=list)
    game_over: bool
    game_over_reason: Optional[str] = None
    separation_lost: bool = False
    scenario_complete: bool = False
    voice_busy_until: float = 0.0
    wind_dir_deg: float = 270.0
    wind_speed_kts: float = 0.0
    aircraft: List[SimAircraft]
    conflicts: List[ConflictAlert]
    pending_uplinks: List[PendingUplink]
    readback_queue: List[ReadbackEvent]
    pilot_requests: List[PilotRequest]
    weather_cells: List[WeatherCell]
    comms_log: List[str]
    score: ScoreBreakdown
