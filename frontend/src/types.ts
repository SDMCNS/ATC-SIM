export type SectorType = "ENROUTE" | "TMA";
export type HandoffType = "INTERNAL" | "FIR_BOUNDARY";
export type EntryExitMode = "HORIZONTAL" | "VERTICAL" | "BOTH";
export type ControlState = "INBOUND" | "CONTROLLED" | "OUTBOUND" | "EXITED";
export type CommChannel = "CPDLC" | "VOICE";
export type ContrastScheme = "normal" | "high" | "low";
export type TextSize = "sm" | "md" | "lg";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Sector3D {
  sector_id: string;
  fir_id: string;
  name: string;
  sector_type: SectorType;
  min_fl: number;
  max_fl: number;
  polygon: LatLon[];
  center: LatLon;
  adjacent_internal: string[];
  adjacent_firs: string[];
  airport_ident?: string | null;
  runway_heading?: number | null;
}

export interface SpecialUseAirspace {
  sua_id: string;
  name: string;
  min_fl: number;
  max_fl: number;
  polygon: LatLon[];
  active: boolean;
}

export interface NavFix {
  ident: string;
  lat: number;
  lon: number;
  kind: string;
}

export interface AirwaySegment {
  route_id: string;
  points: LatLon[];
}

export interface AirspaceEnvironment {
  fir_id: string;
  fir_polygon: LatLon[];
  sectors: Sector3D[];
  active_sector_id: string;
  fixes: NavFix[];
  airways: AirwaySegment[];
  suas: SpecialUseAirspace[];
}

export interface RealismOptions {
  tier: number;
  voice_channel_blocking: boolean;
  voice_only_ratio: number;
  rvsm_enforced: boolean;
  loa_strict: boolean;
  wake_turbulence: boolean;
  aloft_wind: boolean;
  sua_active: boolean;
  weather_cells: boolean;
  callsign_confusion: boolean;
  pilot_requests: boolean;
  readback_error_prob: number;
  voice_rt_enabled?: boolean;
  expert_voice_mode?: boolean;
}

export interface FPLData {
  callsign: string;
  ac_type: string;
  wake_category: string;
  operator: string;
  registration: string;
  flight_rules: string;
  flight_type: string;
  equipage: string;
  rvsm_capable: boolean;
  cpdlc_capable: boolean;
  adep: string;
  ades: string;
  eobt: string;
  eta: string;
  rfl: number;
  planned_fl: number;
  assigned_fl: number;
  actual_fl: number;
  planned_exit_fl: number;
  copn_planned: string;
  copn_fl_planned: number;
  copn_actual?: string | null;
  copn_fl_actual?: number | null;
  copx_planned: string;
  copx_fl_planned: number;
  copx_actual?: string | null;
  copx_fl_actual?: number | null;
  planned_gs_kts?: number;
  assigned_gs_label?: string;
  actual_gs_kts?: number;
  route_string: string;
}

export interface SimAircraft {
  flight_id: string;
  ectrl_id: number;
  callsign: string;
  ac_type: string;
  wake_category: string;
  adep: string;
  ades: string;
  cpdlc_equipped: boolean;
  gnss_failure?: boolean;
  failure_type?: string | null;
  lat: number;
  lon: number;
  fl: number;
  heading_deg: number;
  tas_kts: number;
  gs_kts: number;
  vs_fpm: number;
  cleared_fl: number;
  cleared_heading?: number | null;
  cleared_direct_fix?: string | null;
  cleared_ias?: number | null;
  cleared_mach?: number | null;
  holding_fix?: string | null;
  control_state: ControlState;
  controller_sector_id?: string | null;
  handover_status?: "ATTENTION" | "ON_COURSE" | "INBOUND";
  entry_mode: EntryExitMode;
  exit_mode: EntryExitMode;
  from_sector: string;
  to_sector: string;
  handoff_type: HandoffType;
  entry_fix: string;
  entry_fl: number;
  exit_fix: string;
  exit_lat: number;
  exit_lon: number;
  exit_fl: number;
  distance_flown_nm: number;
  planned_sector_dist_nm: number;
  actual_sector_dist_nm: number;
  exit_time_sec?: number | null;
  planned_route?: { lat: number; lon: number; fl: number; time_sec: number }[];
  dct_options?: string[];
  fpl?: FPLData | null;
  trail: LatLon[];
}

export interface ConflictAlert {
  flight_a: string;
  callsign_a: string;
  flight_b: string;
  callsign_b: string;
  horizontal_nm: number;
  vertical_ft: number;
  time_to_cpa_sec: number;
  severity: "MTCD" | "STCA" | "VIOLATION";
}

export interface PendingUplink {
  uplink_id: string;
  flight_id: string;
  callsign: string;
  channel: CommChannel;
  issued_at: number;
  execute_at: number;
  summary: string;
}

export interface ReadbackEvent {
  readback_id: string;
  flight_id: string;
  callsign: string;
  intended_summary: string;
  spoken_summary: string;
  is_error: boolean;
  created_at: number;
  expires_at: number;
}

export interface PilotRequest {
  request_id: string;
  flight_id: string;
  callsign: string;
  request_type: string;
  summary: string;
  suggested_command?: {
    flight_id: string;
    channel: CommChannel;
    heading_deg?: number | null;
    direct_fix?: string | null;
    target_fl?: number | null;
    target_ias?: number | null;
    target_mach?: number | null;
  };
  created_at: number;
}

export interface WeatherCell {
  cell_id: string;
  lat: number;
  lon: number;
  radius_nm: number;
  top_fl: number;
}

export interface SectorAssignment {
  sector_id: string;
  sector_name: string;
  owner_type: "HUMAN" | "AI";
  player_id?: string | null;
  player_name: string;
  ready: boolean;
}

export interface ABIMessage {
  abi_id: string;
  flight_id: string;
  callsign: string;
  ac_type: string;
  from_sector: string;
  to_sector: string;
  copn_fix: string;
  entry_lat: number;
  entry_lon: number;
  eta_sec: number;
  expected_fl: number;
  entry_mode: EntryExitMode;
  expected_path: LatLon[];
  exit_fix: string;
  exit_fl: number;
}

export interface ExitProposal {
  proposal_id: string;
  flight_id: string;
  callsign: string;
  sector_id: string;
  from_fir: string;
  old_exit_fix: string;
  new_exit_fix: string;
  new_exit_lat: number;
  new_exit_lon: number;
  created_at: number;
  status: string;
}

export interface WhatIfClearance {
  flight_id: string;
  heading_deg?: number;
  direct_fix?: string;
  target_fl?: number;
}

export interface ScoreBreakdown {
  total_score: number;
  direct_routing_bonus: number;
  handoff_bonus: number;
  cpdlc_penalties: number;
  voice_penalties: number;
  late_accept_penalties: number;
  off_profile_penalties: number;
  missed_readback_penalties: number;
  separation_lost_penalties: number;
  separation_lost_count: number;
  coordination_bonus?: number;
  coordination_penalties?: number;
  player_total_nm: number;
  actual_benchmark_nm: number;
  planned_benchmark_nm: number;
  fuel_saved_kg?: number;
  co2_saved_kg?: number;
  efficiency_vs_actual_pct: number;
  flights_handled: number;
  cpdlc_count: number;
  voice_count: number;
  readback_errors_total: number;
  readback_errors_caught: number;
}

export interface SimStateSnapshot {
  sim_time_sec: number;
  duration_sec: number;
  paused: boolean;
  speed_multiplier: number;
  session_started?: boolean;
  speed_locked?: boolean;
  lead_player_id?: string | null;
  my_sector_id?: string | null;
  sector_roster?: SectorAssignment[];
  abi_messages?: ABIMessage[];
  exit_proposals?: ExitProposal[];
  game_over: boolean;
  game_over_reason?: string | null;
  separation_lost: boolean;
  scenario_complete: boolean;
  voice_busy_until: number;
  wind_dir_deg: number;
  wind_speed_kts: number;
  aircraft: SimAircraft[];
  conflicts: ConflictAlert[];
  pending_uplinks: PendingUplink[];
  readback_queue: ReadbackEvent[];
  pilot_requests: PilotRequest[];
  weather_cells: WeatherCell[];
  comms_log: string[];
  score: ScoreBreakdown;
}
