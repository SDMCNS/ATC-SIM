"""OpenAP aircraft performance envelopes, speed/climb/descent profiles, and limit checks."""

from __future__ import annotations
from dataclasses import dataclass
from functools import lru_cache
from typing import Dict, Optional, Tuple
import math

from .data_loader import load_openap_aircraft, load_openap_wrap


@dataclass(frozen=True)
class AircraftPerf:
    ac_type: str
    wake_category: str          # H, M, L
    vmo_kts: float              # Max operating CAS
    mmo_mach: float             # Max operating Mach
    ceiling_fl: int             # Service ceiling in FL
    cruise_mach: float
    cruise_ias_kts: float
    climb_vs_fpm: float
    descent_vs_fpm: float
    turn_rate_dps: float        # deg/sec (standard rate ~1.5-3.0)
    fuel_c1: float
    fuel_c2: float
    fuel_c3: float


DEFAULT_PERF = AircraftPerf(
    ac_type="DEFAULT",
    wake_category="M",
    vmo_kts=340.0,
    mmo_mach=0.82,
    ceiling_fl=410,
    cruise_mach=0.78,
    cruise_ias_kts=290.0,
    climb_vs_fpm=1800.0,
    descent_vs_fpm=2000.0,
    turn_rate_dps=2.0,
    fuel_c1=0.9,
    fuel_c2=1.9,
    fuel_c3=1.3,
)


@lru_cache(maxsize=1)
def _build_perf_table() -> Dict[str, AircraftPerf]:
    ac_df = load_openap_aircraft()
    wrap_df = load_openap_wrap()

    wrap_map: Dict[Tuple[str, str], float] = {}
    for _, row in wrap_df.iterrows():
        key = (str(row["ac_type"]), str(row["variable"]))
        if row["opt_val"] is not None and not math.isnan(float(row["opt_val"])):
            wrap_map[key] = float(row["opt_val"])

    table: Dict[str, AircraftPerf] = {}
    for _, row in ac_df.iterrows():
        ac = str(row["ac_type"])
        canon = str(row["canonical_type"])
        ceiling_m = float(row["ceiling_m"] or 12500.0)
        ceiling_fl = int(round((ceiling_m * 3.28084) / 100.0))

        # WRAP stores vertical speeds in m/s and airspeeds in m/s
        cl_vs_ms = wrap_map.get((canon, "cl_vs_avg_cas_const"), 9.0)
        de_vs_ms = abs(wrap_map.get((canon, "de_vs_avg_cas_const"), -10.0))
        cr_cas_ms = wrap_map.get((canon, "cr_v_cas_mean"), 145.0)
        cr_mach = wrap_map.get((canon, "cr_v_mach_mean"), float(row["cruise_mach"] or 0.78))

        climb_fpm = max(800.0, min(3500.0, cl_vs_ms * 196.85))
        descent_fpm = max(1000.0, min(3800.0, de_vs_ms * 196.85))
        cruise_ias = max(210.0, min(340.0, cr_cas_ms * 1.94384))

        wake = str(row["wake_category"] or "M").upper()
        if wake not in ("H", "M", "L"):
            wake = "M"

        table[ac] = AircraftPerf(
            ac_type=ac,
            wake_category=wake,
            vmo_kts=float(row["vmo_kts"] or 340.0),
            mmo_mach=float(row["mmo_mach"] or 0.82),
            ceiling_fl=ceiling_fl,
            cruise_mach=float(cr_mach),
            cruise_ias_kts=cruise_ias,
            climb_vs_fpm=climb_fpm,
            descent_vs_fpm=descent_fpm,
            turn_rate_dps=1.8 if wake == "H" else 2.5,
            fuel_c1=float(row["fuel_c1"] or 0.9),
            fuel_c2=float(row["fuel_c2"] or 1.9),
            fuel_c3=float(row["fuel_c3"] or 1.3),
        )
    return table


def get_aircraft_perf(ac_type: str) -> AircraftPerf:
    table = _build_perf_table()
    return table.get(ac_type, DEFAULT_PERF)


def ias_mach_to_tas_kts(
    fl: float,
    target_ias: Optional[int],
    target_mach: Optional[float],
    perf: AircraftPerf,
) -> float:
    """Convert FL + IAS/Mach to approximate True Airspeed in knots."""
    alt_ft = fl * 100.0
    # Speed of sound drops from ~661 kts at sea level to ~573 kts at FL360+
    speed_of_sound_kts = max(573.0, 661.47 - (alt_ft / 1000.0) * 2.45)

    if target_mach is not None:
        return target_mach * speed_of_sound_kts

    ias = float(target_ias) if target_ias is not None else perf.cruise_ias_kts
    # Approximate TAS from IAS: +2% per 1000 ft, capped by cruise/MMO Mach above crossover
    tas = ias * (1.0 + 0.000018 * alt_ft)
    max_tas_mach = perf.mmo_mach * speed_of_sound_kts
    if fl >= 260 and target_ias is None:
        return min(tas, perf.cruise_mach * speed_of_sound_kts)
    return min(tas, max_tas_mach)


def validate_clearance_limits(
    perf: AircraftPerf,
    target_fl: Optional[int],
    target_ias: Optional[int],
    target_mach: Optional[float],
) -> Optional[str]:
    """Return an UNABLE reason string if clearance exceeds aircraft envelope, else None."""
    if target_fl is not None:
        if target_fl > perf.ceiling_fl:
            return f"UNABLE FL{target_fl:03d}, MAX CEILING FL{perf.ceiling_fl:03d}"
        if target_fl < 20:
            return f"UNABLE FL{target_fl:03d}, BELOW MINIMUM VECTORING ALTITUDE"
    if target_ias is not None:
        if target_ias > perf.vmo_kts:
            return f"UNABLE {target_ias} KTS, VMO {int(perf.vmo_kts)} KTS"
        if target_ias < 160:
            return f"UNABLE {target_ias} KTS, BELOW MINIMUM CLEAN SPEED"
    if target_mach is not None:
        if target_mach > perf.mmo_mach:
            return f"UNABLE M{target_mach:.2f}, MMO M{perf.mmo_mach:.2f}"
        if target_mach < 0.55:
            return f"UNABLE M{target_mach:.2f}, BELOW MIN MACH"
    return None
