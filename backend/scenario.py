"""Scenario generator: samples real planned flights, computes 3D sector entry/exit, and extracts actual-flight benchmarks."""

from __future__ import annotations
from datetime import datetime, timedelta
import random
from typing import Dict, List, Optional, Tuple
from shapely.geometry import Point, Polygon

from .airspace import (
    build_airspace_environment,
    destination_point,
    haversine_nm,
    initial_bearing_deg,
)
from .config import DATA_DIR, TIER_PRESETS
from .data_loader import query_fir_flights_in_window, query_trajectories_for_ids
from .models import (
    AirspaceEnvironment,
    ControlState,
    EntryExitMode,
    FPLData,
    HandoffType,
    LatLon,
    NavFix,
    RealismOptions,
    ScenarioRequest,
    Sector3D,
    SimAircraft,
    Waypoint4D,
)
from .performance import get_aircraft_perf, ias_mach_to_tas_kts


def resolve_realism(tier: int, override: Optional[RealismOptions]) -> RealismOptions:
    if override is not None:
        return override
    preset = TIER_PRESETS.get(tier, TIER_PRESETS[1])
    return RealismOptions(
        tier=tier,
        voice_channel_blocking=preset["voice_channel_blocking"],
        voice_only_ratio=preset["voice_only_ratio"],
        rvsm_enforced=preset["rvsm_enforced"],
        loa_strict=preset["loa_strict"],
        wake_turbulence=preset["wake_turbulence"],
        aloft_wind=preset["aloft_wind"],
        sua_active=preset["sua_active"],
        weather_cells=preset["weather_cells"],
        callsign_confusion=preset["callsign_confusion"],
        pilot_requests=preset["pilot_requests"],
        readback_error_prob=preset["readback_error_prob"],
    )


def _nearest_fix_name(lat: float, lon: float, fixes: List[NavFix], fallback: str) -> str:
    best_name = fallback
    best_d = 25.0
    for fx in fixes:
        d = haversine_nm(lat, lon, fx.lat, fx.lon)
        if d < best_d:
            best_d = d
            best_name = fx.ident
    return best_name


def _fixes_near_route(
    planned_wps: List[Waypoint4D],
    fixes: List[NavFix],
    exit_fix_name: str,
    max_dist_nm: float = 25.0,
) -> List[str]:
    """Return unique nav fix idents within `max_dist_nm` of the planned route, ordered along it."""
    if not planned_wps:
        return [exit_fix_name]
    start = planned_wps[0]
    scored: List[Tuple[float, str]] = []
    seen: set[str] = set()
    for fx in fixes:
        if fx.ident in seen:
            continue
        min_d = min(haversine_nm(fx.lat, fx.lon, wp.lat, wp.lon) for wp in planned_wps)
        if min_d <= max_dist_nm:
            seen.add(fx.ident)
            prog = haversine_nm(start.lat, start.lon, fx.lat, fx.lon)
            scored.append((prog, fx.ident))
    scored.sort(key=lambda x: x[0])
    result = [ident for _, ident in scored[:18]]
    if exit_fix_name not in result:
        result.append(exit_fix_name)
    return result


def _find_containing_sector(
    lat: float,
    lon: float,
    fl: float,
    sectors: List[Sector3D],
    sector_polys: Dict[str, Polygon],
    exclude_id: str,
) -> Optional[str]:
    pt = Point(lon, lat)
    for sec in sectors:
        if sec.sector_id == exclude_id:
            continue
        if sec.min_fl <= fl <= sec.max_fl and sector_polys[sec.sector_id].contains(pt):
            return sec.sector_id
    return None


def _synthesize_callsign(operator: Optional[str], ectrl_id: int, used: set[str], rng: random.Random) -> str:
    op = (operator or "ATC").strip().upper()[:3]
    if not op.isalpha():
        op = "ATC"
    num = (ectrl_id % 899) + 100
    cs = f"{op}{num}"
    while cs in used:
        cs = f"{op}{rng.randint(100, 999)}"
    used.add(cs)
    return cs


def _segment_distance_nm(pts: List[Tuple[float, float]]) -> float:
    total = 0.0
    for i in range(1, len(pts)):
        total += haversine_nm(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])
    return total


def _in_active_sua(
    lat: float,
    lon: float,
    fl: float,
    sua_polys: List[Tuple[int, int, Polygon]],
    fl_pad: int = 10,
) -> bool:
    pt = Point(lon, lat)
    for min_fl, max_fl, poly in sua_polys:
        if (min_fl - fl_pad) <= fl <= (max_fl + fl_pad) and poly.contains(pt):
            return True
    return False


def _initial_path_hits_sua(
    start_lat: float,
    start_lon: float,
    init_fl: float,
    cleared_fl: int,
    hdg_deg: float,
    tas_kts: float,
    sua_polys: List[Tuple[int, int, Polygon]],
    horizon_sec: float = 180.0,
) -> bool:
    """Ensure the flight's first 3 minutes along its initial track/profile do not hit an SUA."""
    if not sua_polys:
        return False
    for t in range(0, int(horizon_sec) + 1, 10):
        dist_nm = tas_kts * (t / 3600.0)
        lat, lon = destination_point(start_lat, start_lon, hdg_deg, dist_nm)
        if init_fl < cleared_fl:
            fl = min(float(cleared_fl), init_fl + 18.0 * (t / 60.0))
        elif init_fl > cleared_fl:
            fl = max(float(cleared_fl), init_fl - 20.0 * (t / 60.0))
        else:
            fl = init_fl
        if _in_active_sua(lat, lon, fl, sua_polys):
            return True
    return False


def _densify_trajectory(rows: List[Dict], step_nm: float = 8.0) -> List[Dict]:
    """Interpolate sparse 4D trajectory points so sector boundary crossings are never skipped."""
    if len(rows) < 2:
        return rows
    dense: List[Dict] = []
    for i in range(len(rows) - 1):
        r0, r1 = rows[i], rows[i + 1]
        lat0, lon0, fl0 = float(r0["lat"]), float(r0["lon"]), float(r0["fl"])
        lat1, lon1, fl1 = float(r1["lat"]), float(r1["lon"]), float(r1["fl"])
        dist = haversine_nm(lat0, lon0, lat1, lon1)
        steps = max(1, int(dist // step_nm))
        t0 = r0.get("time_over")
        t1 = r1.get("time_over")
        for s in range(steps):
            frac = s / steps
            t_interp = t0 + (t1 - t0) * frac if (t0 is not None and t1 is not None) else t0
            dense.append({
                "lat": lat0 + (lat1 - lat0) * frac,
                "lon": lon0 + (lon1 - lon0) * frac,
                "fl": fl0 + (fl1 - fl0) * frac,
                "time_over": t_interp,
            })
    dense.append({
        "lat": float(rows[-1]["lat"]),
        "lon": float(rows[-1]["lon"]),
        "fl": float(rows[-1]["fl"]),
        "time_over": rows[-1].get("time_over"),
    })
    return dense


def generate_scenario(req: ScenarioRequest) -> Tuple[AirspaceEnvironment, List[SimAircraft], RealismOptions]:
    """Generate a randomized 3D ATC scenario for the requested FIR, sector, and tier."""
    rng = random.Random(req.seed)
    tier = max(1, min(4, req.tier))
    realism = resolve_realism(tier, req.realism)
    preset = TIER_PRESETS[tier]
    target_count = preset["target_ac_count"]

    env = build_airspace_environment(
        fir_id=req.fir_id,
        active_sector_id=req.sector_id,
        include_sua=realism.sua_active,
    )
    active_sec = next(s for s in env.sectors if s.sector_id == env.active_sector_id)
    sector_polys: Dict[str, Polygon] = {
        s.sector_id: Polygon([(p.lon, p.lat) for p in s.polygon]) for s in env.sectors
    }
    active_poly = sector_polys[active_sec.sector_id]
    # Buffer SUAs by ~3.5 NM (0.06 deg) during generation so flights never spawn/enter right on the edge
    sua_polys: List[Tuple[int, int, Polygon]] = [
        (s.min_fl, s.max_fl, Polygon([(p.lon, p.lat) for p in s.polygon]).buffer(0.06))
        for s in env.suas
        if s.active
    ]

    # Sample a random 90-minute window in Oct 2025 (daytime 07:00-18:00 UTC)
    day = rng.randint(5, 7) if DATA_DIR.name == "data_lite" else rng.randint(2, 27)
    hour = rng.randint(7, 16)
    w_start = datetime(2025, 10, day, hour, 0, 0)
    w_end = w_start + timedelta(minutes=90)

    flights_df = query_fir_flights_in_window(
        req.fir_id,
        w_start.strftime("%Y-%m-%d %H:%M:%S"),
        w_end.strftime("%Y-%m-%d %H:%M:%S"),
        limit=350,
    )
    if flights_df.empty:
        # Fallback to a known busy window on Oct 5
        w_start = datetime(2025, 10, 5, 10, 0, 0)
        w_end = w_start + timedelta(minutes=90)
        flights_df = query_fir_flights_in_window(
            req.fir_id,
            w_start.strftime("%Y-%m-%d %H:%M:%S"),
            w_end.strftime("%Y-%m-%d %H:%M:%S"),
            limit=350,
        )

    ectrl_ids = [int(x) for x in flights_df["ectrl_id"].tolist()]
    planned_df, actual_df = query_trajectories_for_ids(ectrl_ids)

    planned_groups = {int(k): g.sort_values("seq") for k, g in planned_df.groupby("ectrl_id")} if not planned_df.empty else {}
    actual_groups = {int(k): g.sort_values("seq") for k, g in actual_df.groupby("ectrl_id")} if not actual_df.empty else {}

    candidates: List[SimAircraft] = []
    used_callsigns: set[str] = set()

    for _, frow in flights_df.iterrows():
        eid = int(frow["ectrl_id"])
        p_grp = planned_groups.get(eid)
        if p_grp is None or len(p_grp) < 3:
            continue

        # Identify points inside the active 3D sector (densified for accurate boundary crossing)
        inside_indices: List[int] = []
        rows = _densify_trajectory(p_grp.to_dict(orient="records"), step_nm=8.0)
        for idx, r in enumerate(rows):
            lat, lon, fl = float(r["lat"]), float(r["lon"]), float(r["fl"])
            if active_sec.min_fl <= fl <= active_sec.max_fl and active_poly.contains(Point(lon, lat)):
                inside_indices.append(idx)

        if len(inside_indices) < 2:
            continue

        first_in = inside_indices[0]
        last_in = inside_indices[-1]
        entry_row = rows[first_in]
        exit_row = rows[last_in]

        # Ensure meaningful traversal (>= 12 NM inside sector)
        entry_lat, entry_lon, entry_fl = float(entry_row["lat"]), float(entry_row["lon"]), int(entry_row["fl"])
        exit_lat, exit_lon, exit_fl = float(exit_row["lat"]), float(exit_row["lon"]), int(exit_row["fl"])
        direct_dist = haversine_nm(entry_lat, entry_lon, exit_lat, exit_lon)
        if direct_dist < 12.0:
            continue

        # Never place entry or exit points inside an active segregated area (SUA)
        if _in_active_sua(entry_lat, entry_lon, entry_fl, sua_polys) or _in_active_sua(
            exit_lat, exit_lon, exit_fl, sua_polys
        ):
            continue

        # Determine entry mode & from_sector
        prev_row = rows[first_in - 1] if first_in > 0 else None
        if prev_row is not None:
            p_lat, p_lon, p_fl = float(prev_row["lat"]), float(prev_row["lon"]), float(prev_row["fl"])
            lat_in_2d = active_poly.contains(Point(p_lon, p_lat))
            fl_in_band = active_sec.min_fl <= p_fl <= active_sec.max_fl
            if lat_in_2d and not fl_in_band:
                entry_mode = EntryExitMode.VERTICAL
            elif not lat_in_2d and fl_in_band:
                entry_mode = EntryExitMode.HORIZONTAL
            else:
                entry_mode = EntryExitMode.BOTH
            adj_from = _find_containing_sector(p_lat, p_lon, p_fl, env.sectors, sector_polys, active_sec.sector_id)
            from_sector = adj_from or f"{req.fir_id}_EXT"
        else:
            entry_mode = EntryExitMode.VERTICAL
            from_sector = f"{active_sec.airport_ident or req.fir_id}_DEP"

        # Determine exit mode & to_sector / handoff_type
        next_row = rows[last_in + 1] if last_in + 1 < len(rows) else None
        if next_row is not None:
            n_lat, n_lon, n_fl = float(next_row["lat"]), float(next_row["lon"]), float(next_row["fl"])
            lat_in_2d = active_poly.contains(Point(n_lon, n_lat))
            fl_in_band = active_sec.min_fl <= n_fl <= active_sec.max_fl
            if lat_in_2d and not fl_in_band:
                exit_mode = EntryExitMode.VERTICAL
            elif not lat_in_2d and fl_in_band:
                exit_mode = EntryExitMode.HORIZONTAL
            else:
                exit_mode = EntryExitMode.BOTH
            adj_to = _find_containing_sector(n_lat, n_lon, n_fl, env.sectors, sector_polys, active_sec.sector_id)
            if adj_to:
                to_sector = adj_to
                handoff_type = HandoffType.INTERNAL
            else:
                to_sector = f"{req.fir_id}_NEXT"
                handoff_type = HandoffType.FIR_BOUNDARY
        else:
            exit_mode = EntryExitMode.VERTICAL
            to_sector = f"{active_sec.airport_ident or req.fir_id}_APP"
            handoff_type = HandoffType.INTERNAL

        # Planned route inside + just past exit
        planned_pts = [(float(rows[i]["lat"]), float(rows[i]["lon"])) for i in range(first_in, last_in + 1)]
        planned_dist = max(direct_dist, _segment_distance_nm(planned_pts))

        # Benchmark from flights_actual.parquet
        actual_dist = planned_dist
        actual_time_sec = 0.0
        a_grp = actual_groups.get(eid)
        if a_grp is not None and len(a_grp) >= 2:
            a_rows = _densify_trajectory(a_grp.to_dict(orient="records"), step_nm=8.0)
            a_inside = [
                r for r in a_rows
                if active_sec.min_fl <= float(r["fl"]) <= active_sec.max_fl
                and active_poly.contains(Point(float(r["lon"]), float(r["lat"])))
            ]
            if len(a_inside) >= 2:
                actual_dist = max(1.0, _segment_distance_nm([(float(r["lat"]), float(r["lon"])) for r in a_inside]))
                t0 = a_inside[0]["time_over"]
                t1 = a_inside[-1]["time_over"]
                actual_time_sec = max(60.0, (t1 - t0).total_seconds())

        ac_type = str(frow["ac_type"] or "A320")
        perf = get_aircraft_perf(ac_type)
        callsign = _synthesize_callsign(frow["ac_operator"], eid, used_callsigns, rng)

        # Spawn aircraft ~18 NM before entry point along entry heading
        hdg = initial_bearing_deg(entry_lat, entry_lon, exit_lat, exit_lon)
        if prev_row is not None:
            hdg = initial_bearing_deg(float(prev_row["lat"]), float(prev_row["lon"]), entry_lat, entry_lon)
        spawn_lat, spawn_lon = destination_point(entry_lat, entry_lon, (hdg + 180.0) % 360.0, 14.0)
        init_fl = float(prev_row["fl"]) if (prev_row is not None and entry_mode == EntryExitMode.VERTICAL) else float(entry_fl)
        cleared_init_fl = entry_fl if entry_mode == EntryExitMode.HORIZONTAL else exit_fl
        tas = ias_mach_to_tas_kts(init_fl, None, None, perf)
        if _in_active_sua(spawn_lat, spawn_lon, init_fl, sua_polys) or _initial_path_hits_sua(
            spawn_lat, spawn_lon, init_fl, cleared_init_fl, hdg, tas, sua_polys, horizon_sec=180.0
        ):
            continue

        entry_fix_name = _nearest_fix_name(entry_lat, entry_lon, env.fixes, f"IN{len(candidates)+1:02d}")
        exit_fix_name = _nearest_fix_name(exit_lat, exit_lon, env.fixes, f"EX{len(candidates)+1:02d}")

        planned_wps = [
            Waypoint4D(
                lat=float(rows[i]["lat"]),
                lon=float(rows[i]["lon"]),
                fl=int(rows[i]["fl"]),
                time_sec=0.0,
            )
            for i in range(first_in, last_in + 1)
        ]

        # Ensure exit fix exists in env.fixes so aircraft always sequence cleanly
        if not any(f.ident == exit_fix_name for f in env.fixes):
            env.fixes.append(NavFix(ident=exit_fix_name, lat=exit_lat, lon=exit_lon, kind="FIX"))
        dct_opts = _fixes_near_route(planned_wps, env.fixes, exit_fix_name, max_dist_nm=25.0)

        cpdlc_eq = rng.random() >= realism.voice_only_ratio
        rvsm_cap = (not realism.rvsm_enforced) or (rng.random() >= 0.08)
        eq_parts = ["S", "D", "E2", "E3", "F", "G", "I"]
        if cpdlc_eq:
            eq_parts.append("J1")
        eq_parts.append("R")
        if rvsm_cap:
            eq_parts.append("W")
        eq_parts.append("Y")
        equipage_str = f"{''.join(eq_parts)}/{'LB1' if cpdlc_eq else 'S'}"

        req_fl = int(frow.get("requested_fl") or entry_fl)
        req_fl = min(req_fl, perf.ceiling_fl)
        adep = str(frow["adep"] or "ZZZZ")
        ades = str(frow["ades"] or "ZZZZ")
        eobt_val = frow.get("eobt")
        eta_val = frow.get("eta")
        eobt_str = eobt_val.strftime("%H:%MZ") if hasattr(eobt_val, "strftime") else ""
        eta_str = eta_val.strftime("%H:%MZ") if hasattr(eta_val, "strftime") else ""

        fpl_data = FPLData(
            callsign=callsign,
            ac_type=ac_type,
            wake_category=perf.wake_category,
            operator=str(frow.get("ac_operator") or "ATC"),
            registration=str(frow.get("ac_reg") or "SYNTH"),
            flight_rules="I",
            flight_type=str(frow.get("icao_flight_type") or "S"),
            equipage=equipage_str,
            rvsm_capable=rvsm_cap,
            cpdlc_capable=cpdlc_eq,
            adep=adep,
            ades=ades,
            eobt=eobt_str,
            eta=eta_str,
            rfl=req_fl,
            planned_fl=entry_fl,
            assigned_fl=cleared_init_fl,
            actual_fl=int(round(init_fl)),
            planned_exit_fl=exit_fl,
            copn_planned=entry_fix_name,
            copn_fl_planned=entry_fl,
            copx_planned=exit_fix_name,
            copx_fl_planned=exit_fl,
            planned_gs_kts=int(round(ias_mach_to_tas_kts(float(entry_fl), None, None, perf))),
            assigned_gs_label="STD",
            actual_gs_kts=int(round(tas)),
            route_string=f"{adep} DCT {entry_fix_name} DCT {exit_fix_name} DCT {ades}",
        )

        candidates.append(
            SimAircraft(
                flight_id=f"FL_{eid}",
                ectrl_id=eid,
                callsign=callsign,
                ac_type=ac_type,
                wake_category=perf.wake_category,
                adep=adep,
                ades=ades,
                cpdlc_equipped=cpdlc_eq,
                lat=spawn_lat,
                lon=spawn_lon,
                fl=init_fl,
                heading_deg=hdg,
                tas_kts=tas,
                gs_kts=tas,
                vs_fpm=0.0,
                cleared_fl=cleared_init_fl,
                cleared_direct_fix=exit_fix_name,
                control_state=ControlState.INBOUND,
                entry_mode=entry_mode,
                exit_mode=exit_mode,
                from_sector=from_sector,
                to_sector=to_sector,
                handoff_type=handoff_type,
                entry_fix=entry_fix_name,
                entry_fl=entry_fl,
                exit_fix=exit_fix_name,
                exit_lat=exit_lat,
                exit_lon=exit_lon,
                exit_fl=exit_fl,
                planned_route=planned_wps,
                dct_options=dct_opts,
                controller_sector_id=active_sec.sector_id,
                fpl=fpl_data,
                planned_sector_dist_nm=round(planned_dist, 2),
                actual_sector_dist_nm=round(actual_dist, 2),
                actual_sector_time_sec=round(actual_time_sec, 1),
            )
        )
        if len(candidates) >= target_count * 2:
            break

    # Prioritize vertical transitions according to tier vertical_ratio
    vertical_cands = [c for c in candidates if c.entry_mode != EntryExitMode.HORIZONTAL or c.exit_mode != EntryExitMode.HORIZONTAL or abs(c.entry_fl - c.exit_fl) >= 20]
    level_cands = [c for c in candidates if c not in vertical_cands]
    want_vert = int(round(target_count * preset["vertical_ratio"]))
    selected = vertical_cands[:want_vert] + level_cands[: max(0, target_count - len(vertical_cands[:want_vert]))]
    if len(selected) < target_count:
        remaining = [c for c in candidates if c not in selected]
        selected.extend(remaining[: target_count - len(selected)])

    rng.shuffle(selected)

    # Optional callsign confusion: make 1 pair look very similar
    if realism.callsign_confusion and len(selected) >= 4:
        base_cs = selected[0].callsign
        prefix = base_cs[:3]
        digits = base_cs[3:]
        if len(digits) == 3 and digits[1] != digits[2]:
            selected[1].callsign = f"{prefix}{digits[0]}{digits[2]}{digits[1]}"

    # Pre-populate shift handover at t=0:
    # - First up to 4 aircraft are already inside the sector (CONTROLLED):
    #   some needing immediate attention (climbing/descending or off-track), others on course.
    # - Next 2 are INBOUND at the boundary.
    # - Remaining aircraft are staggered across the configured session duration.
    duration_sec = max(300, req.duration_min * 60)
    prepop_controlled = min(4, max(0, len(selected) - 2))
    prepop_inbound = min(2, len(selected) - prepop_controlled)

    for idx, ac in enumerate(selected):
        if idx < prepop_controlled:
            ac.spawn_time_sec = 0.0
            ac.control_state = ControlState.CONTROLLED
            ac.enter_time_sec = 0.0
            # Advance aircraft 20-45% into the sector along entry -> exit
            frac = 0.22 + 0.08 * idx
            dist_total = haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
            brg = initial_bearing_deg(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
            nlat, nlon = destination_point(ac.lat, ac.lon, brg, dist_total * frac)
            if not _in_active_sua(nlat, nlon, ac.fl, sua_polys):
                ac.lat, ac.lon = nlat, nlon
                ac.heading_deg = brg
            # Mark half as needing immediate attention, half on course
            if idx % 2 == 0 and abs(ac.fl - ac.exit_fl) < 10:
                # Give a realistic vertical or heading offset needing controller attention
                ac.cleared_fl = max(active_sec.min_fl, min(active_sec.max_fl, int(ac.exit_fl) - 20))
                ac.handover_status = "ATTENTION"
            elif abs(ac.fl - ac.exit_fl) >= 15:
                ac.handover_status = "ATTENTION"
            else:
                ac.handover_status = "ON_COURSE"
            if ac.fpl is not None:
                ac.fpl.copn_actual = ac.entry_fix
                ac.fpl.copn_fl_actual = int(round(ac.fl))
                ac.fpl.assigned_fl = ac.cleared_fl
                ac.fpl.actual_fl = int(round(ac.fl))
        elif idx < prepop_controlled + prepop_inbound:
            ac.spawn_time_sec = 0.0
            ac.control_state = ControlState.INBOUND
            ac.handover_status = "INBOUND"
        else:
            rem_idx = idx - (prepop_controlled + prepop_inbound)
            rem_total = max(1, len(selected) - (prepop_controlled + prepop_inbound))
            ac.spawn_time_sec = float(round((rem_idx + 1) * (duration_sec * 0.68 / rem_total)))
            ac.control_state = ControlState.INBOUND
            ac.handover_status = "INBOUND"

    selected.sort(key=lambda a: a.spawn_time_sec)
    return env, selected, realism
