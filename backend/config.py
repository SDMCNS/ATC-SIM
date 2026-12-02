"""Configuration, constants, and difficulty tier presets for ATC-SIM."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data_lite" if (ROOT_DIR / "data_lite").exists() else ROOT_DIR / "data"

PARQUET_FILES = {
    "airports": DATA_DIR / "airports.parquet",
    "fir": DATA_DIR / "fir.parquet",
    "flights": DATA_DIR / "flights.parquet",
    "flights_actual": DATA_DIR / "flights_actual.parquet",
    "flights_planned": DATA_DIR / "flights_planned.parquet",
    "flight_firs_actual": DATA_DIR / "flight_firs_actual.parquet",
    "flight_firs_filed": DATA_DIR / "flight_firs_filed.parquet",
    "navaids": DATA_DIR / "navaids.parquet",
    "nav_fixes": DATA_DIR / "nav_fixes.parquet",
    "openap_aircraft": DATA_DIR / "openap_aircraft.parquet",
    "openap_wrap": DATA_DIR / "openap_wrap.parquet",
    "routes": DATA_DIR / "routes.parquet",
    "runways": DATA_DIR / "runways.parquet",
}

# Separation Minima
ENROUTE_H_SEP_NM = 5.0
TMA_H_SEP_NM = 3.0
VERTICAL_SEP_FT = 1000.0
NON_RVSM_VERTICAL_SEP_FT = 2000.0
STCA_LOOKAHEAD_SEC = 120.0
MTCD_LOOKAHEAD_SEC = 300.0

# Wake Turbulence Minima (NM) when trailing on same track/approach
WAKE_MINIMA_NM = {
    ("H", "H"): 4.0,
    ("H", "M"): 5.0,
    ("H", "L"): 6.0,
    ("M", "L"): 4.0,
}

# Comms Penalties & Timing
CPDLC_PENALTY_PTS = 5
VOICE_PENALTY_PTS = 15
CPDLC_MIN_DELAY_SEC = 15
CPDLC_MAX_DELAY_SEC = 60
VOICE_DELAY_SEC = 3
VOICE_CHANNEL_OCCUPANCY_SEC = 4
READBACK_WINDOW_SEC = 18

# Scoring
HANDOFF_PERFECT_PTS = 100
HANDOFF_OFF_PROFILE_PENALTY = 40
LATE_ACCEPT_PENALTY = 25
MISSED_READBACK_PENALTY = 60
SEPARATION_LOSS_PENALTY = 500
DIRECT_ROUTING_PTS_PER_NM = 8

# Default curated FIRs with rich traffic in Oct 2025
FEATURED_FIRS = [
    "EGTTFIR",
    "EGTTUIR",
    "EHAAFIR",
    "LFFFUIR",
    "EDGGFIR",
    "LOVVFIR",
    "EBURUIR",
    "LIMMUIR",
]

TIER_PRESETS = {
    1: {
        "name": "Tier 1 — Training / Light",
        "target_ac_count": 8,
        "duration_min": 25,
        "vertical_ratio": 0.2,
        "readback_error_prob": 0.05,
        "voice_only_ratio": 0.0,
        "voice_channel_blocking": False,
        "rvsm_enforced": False,
        "loa_strict": False,
        "wake_turbulence": False,
        "aloft_wind": False,
        "sua_active": False,
        "weather_cells": False,
        "callsign_confusion": False,
        "pilot_requests": False,
    },
    2: {
        "name": "Tier 2 — Moderate En-Route",
        "target_ac_count": 14,
        "duration_min": 25,
        "vertical_ratio": 0.45,
        "readback_error_prob": 0.10,
        "voice_only_ratio": 0.10,
        "voice_channel_blocking": True,
        "rvsm_enforced": True,
        "loa_strict": True,
        "wake_turbulence": False,
        "aloft_wind": True,
        "sua_active": False,
        "weather_cells": False,
        "callsign_confusion": False,
        "pilot_requests": True,
    },
    3: {
        "name": "Tier 3 — Busy Sector",
        "target_ac_count": 22,
        "duration_min": 25,
        "vertical_ratio": 0.65,
        "readback_error_prob": 0.15,
        "voice_only_ratio": 0.25,
        "voice_channel_blocking": True,
        "rvsm_enforced": True,
        "loa_strict": True,
        "wake_turbulence": True,
        "aloft_wind": True,
        "sua_active": True,
        "weather_cells": False,
        "callsign_confusion": True,
        "pilot_requests": True,
    },
    4: {
        "name": "Tier 4 — Peak / TMA Interface",
        "target_ac_count": 30,
        "duration_min": 25,
        "vertical_ratio": 0.80,
        "readback_error_prob": 0.20,
        "voice_only_ratio": 0.30,
        "voice_channel_blocking": True,
        "rvsm_enforced": True,
        "loa_strict": True,
        "wake_turbulence": True,
        "aloft_wind": True,
        "sua_active": True,
        "weather_cells": True,
        "callsign_confusion": True,
        "pilot_requests": True,
    },
}
