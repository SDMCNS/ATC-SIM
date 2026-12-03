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


def _build_aircraft_for_sector(
    frow: Dict,
    rows: List[Dict],
    a_rows: Optional[List[Dict]],
    sec: Sector3D,
    sec_poly: Polygon,
    env: AirspaceEnvironment,
    sector_polys: Dict[str, Polygon],
    sua_polys: List[Tuple[int, int, Polygon]],
    realism: RealismOptions,
    used_callsigns: set[str],
    rng: random.Random,
) -> Optional[SimAircraft]:
    """Build a SimAircraft if `rows` traverses `sec` cleanly without hitting SUAs."""
    inside_indices: List[int] = []
    for idx, r in enumerate(rows):
        lat, lon, fl = float(r["lat"]), float(r["lon"]), float(r["fl"])
        if sec.min_fl <= fl <= sec.max_fl and sec_poly.contains(Point(lon, lat)):
            inside_indices.append(idx)

    if len(inside_indices) < 2:
        return None

    first_in = inside_indices[0]
    last_in = inside_indices[-1]
    entry_row = rows[first_in]
    exit_row = rows[last_in]

    entry_lat, entry_lon, entry_fl = float(entry_row["lat"]), float(entry_row["lon"]), int(entry_row["fl"])
    exit_lat, exit_lon, exit_fl = float(exit_row["lat"]), float(exit_row["lon"]), int(exit_row["fl"])
    if haversine_nm(entry_lat, entry_lon, exit_lat, exit_lon) < 10.0:
        return None

    if _in_active_sua(entry_lat, entry_lon, entry_fl, sua_polys) or _in_active_sua(
        exit_lat, exit_lon, exit_fl, sua_polys
    ):
        return None

    prev_row = rows[first_in - 1] if first_in > 0 else None
    if prev_row is not None:
        p_lat, p_lon, p_fl = float(prev_row["lat"]), float(prev_row["lon"]), float(prev_row["fl"])
        lat_in_2d = sec_poly.contains(Point(p_lon, p_lat))
        fl_in_band = sec.min_fl <= p_fl <= sec.max_fl
        if lat_in_2d and not fl_in_band:
            entry_mode = EntryExitMode.VERTICAL
        elif not lat_in_2d and fl_in_band:
            entry_mode = EntryExitMode.HORIZONTAL
        else:
            entry_mode = EntryExitMode.BOTH
        adj_from = _find_containing_sector(p_lat, p_lon, p_fl, env.sectors, sector_polys, sec.sector_id)
        from_sector = adj_from or f"{env.fir_id}_EXT"
    else:
        entry_mode = EntryExitMode.VERTICAL
        from_sector = f"{sec.airport_ident or env.fir_id}_DEP"

    next_row = rows[last_in + 1] if last_in + 1 < len(rows) else None
    if next_row is not None:
        n_lat, n_lon, n_fl = float(next_row["lat"]), float(next_row["lon"]), float(next_row["fl"])
        lat_in_2d = sec_poly.contains(Point(n_lon, n_lat))
        fl_in_band = sec.min_fl <= n_fl <= sec.max_fl
        if lat_in_2d and not fl_in_band:
            exit_mode = EntryExitMode.VERTICAL
        elif not lat_in_2d and fl_in_band:
            exit_mode = EntryExitMode.HORIZONTAL
        else:
            exit_mode = EntryExitMode.BOTH
        adj_to = _find_containing_sector(n_lat, n_lon, n_fl, env.sectors, sector_polys, sec.sector_id)
        if adj_to:
            to_sector = adj_to
            handoff_type = HandoffType.INTERNAL
        else:
            to_sector = f"{env.fir_id}_NEXT"
            handoff_type = HandoffType.FIR_BOUNDARY
    else:
        exit_mode = EntryExitMode.VERTICAL
        to_sector = f"{sec.airport_ident or env.fir_id}_APP"
        handoff_type = HandoffType.INTERNAL

    planned_pts = [(float(rows[i]["lat"]), float(rows[i]["lon"])) for i in range(first_in, last_in + 1)]
    planned_dist = max(haversine_nm(entry_lat, entry_lon, exit_lat, exit_lon), _segment_distance_nm(planned_pts))

    actual_dist = planned_dist
    actual_time_sec = 0.0
    if a_rows and len(a_rows) >= 2:
        a_inside = [
            r for r in a_rows
            if sec.min_fl <= float(r["fl"]) <= sec.max_fl and sec_poly.contains(Point(float(r["lon"]), float(r["lat"])))
        ]
        if len(a_inside) >= 2:
            actual_dist = max(1.0, _segment_distance_nm([(float(r["lat"]), float(r["lon"])) for r in a_inside]))
            t0 = a_inside[0]["time_over"]
            t1 = a_inside[-1]["time_over"]
            actual_time_sec = max(60.0, (t1 - t0).total_seconds())

    eid = int(frow["ectrl_id"])
    ac_type = str(frow["ac_type"] or "A320")
    perf = get_aircraft_perf(ac_type)
    callsign = _synthesize_callsign(frow["ac_operator"], eid, used_callsigns, rng)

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
        return None

    entry_fix_name = _nearest_fix_name(entry_lat, entry_lon, env.fixes, f"IN{rng.randint(10,99)}")
    exit_fix_name = _nearest_fix_name(exit_lat, exit_lon, env.fixes, f"EX{rng.randint(10,99)}")

    planned_wps = [
        Waypoint4D(lat=float(rows[i]["lat"]), lon=float(rows[i]["lon"]), fl=int(rows[i]["fl"]), time_sec=0.0)
        for i in range(first_in, last_in + 1)
    ]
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

    req_fl = min(int(frow.get("requested_fl") or entry_fl), perf.ceiling_fl)
    adep = str(frow["adep"] or "ZZZZ")
    ades = str(frow["ades"] or "ZZZZ")
    eobt_val = frow.get("eobt")
    eta_val = frow.get("eta")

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
        eobt=eobt_val.strftime("%H:%MZ") if hasattr(eobt_val, "strftime") else "",
        eta=eta_val.strftime("%H:%MZ") if hasattr(eta_val, "strftime") else "",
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

    return SimAircraft(
        flight_id=f"FL_{eid}_{sec.sector_id[-4:]}",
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
        controller_sector_id=sec.sector_id,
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
        fpl=fpl_data,
        planned_sector_dist_nm=round(planned_dist, 2),
        actual_sector_dist_nm=round(actual_dist, 2),
        actual_sector_time_sec=round(actual_time_sec, 1),
    )


def generate_scenario(req: ScenarioRequest) -> Tuple[AirspaceEnvironment, List[SimAircraft], RealismOptions]:
    """Generate a FIR-wide 3D ATC scenario populating every sector up to its target capacity."""
    rng = random.Random(req.seed)
    tier = max(1, min(4, req.tier))
    realism = resolve_realism(tier, req.realism)
    preset = TIER_PRESETS[tier]
    max_per_sector = max(3, min(10, preset["target_ac_count"] // 2))

    env = build_airspace_environment(
        fir_id=req.fir_id,
        active_sector_id=req.sector_id,
        include_sua=realism.sua_active,
    )
    sector_polys: Dict[str, Polygon] = {
        s.sector_id: Polygon([(p.lon, p.lat) for p in s.polygon]) for s in env.sectors
    }
    sua_polys: List[Tuple[int, int, Polygon]] = [
        (s.min_fl, s.max_fl, Polygon([(p.lon, p.lat) for p in s.polygon]).buffer(0.06))
        for s in env.suas
        if s.active
    ]

    day = rng.randint(5, 7) if DATA_DIR.name == "data_lite" else rng.randint(2, 27)
    hour = rng.randint(7, 16)
    w_start = datetime(2025, 10, day, hour, 0, 0)
    w_end = w_start + timedelta(minutes=90)

    flights_df = query_fir_flights_in_window(
        req.fir_id,
        w_start.strftime("%Y-%m-%d %H:%M:%S"),
        w_end.strftime("%Y-%m-%d %H:%M:%S"),
        limit=450,
    )
    if flights_df.empty:
        w_start = datetime(2025, 10, 5, 10, 0, 0)
        w_end = w_start + timedelta(minutes=90)
        flights_df = query_fir_flights_in_window(
            req.fir_id,
            w_start.strftime("%Y-%m-%d %H:%M:%S"),
            w_end.strftime("%Y-%m-%d %H:%M:%S"),
            limit=450,
        )

    ectrl_ids = [int(x) for x in flights_df["ectrl_id"].tolist()]
    planned_df, actual_df = query_trajectories_for_ids(ectrl_ids)

    planned_groups = {int(k): g.sort_values("seq") for k, g in planned_df.groupby("ectrl_id")} if not planned_df.empty else {}
    actual_groups = {int(k): g.sort_values("seq") for k, g in actual_df.groupby("ectrl_id")} if not actual_df.empty else {}

    per_sector_pool: Dict[str, List[SimAircraft]] = {s.sector_id: [] for s in env.sectors}
    used_callsigns: set[str] = set()

    for _, frow in flights_df.iterrows():
        eid = int(frow["ectrl_id"])
        p_grp = planned_groups.get(eid)
        if p_grp is None or len(p_grp) < 3:
            continue
        rows = _densify_trajectory(p_grp.to_dict(orient="records"), step_nm=8.0)
        a_grp = actual_groups.get(eid)
        a_rows = _densify_trajectory(a_grp.to_dict(orient="records"), step_nm=8.0) if (a_grp is not None and len(a_grp) >= 2) else None

        for sec in env.sectors:
            if len(per_sector_pool[sec.sector_id]) >= max_per_sector * 3:
                continue
            ac = _build_aircraft_for_sector(
                frow.to_dict(),
                rows,
                a_rows,
                sec,
                sector_polys[sec.sector_id],
                env,
                sector_polys,
                sua_polys,
                realism,
                used_callsigns,
                rng,
            )
            if ac is not None:
                per_sector_pool[sec.sector_id].append(ac)

    all_aircraft: List[SimAircraft] = []
    for sec in env.sectors:
        pool = per_sector_pool[sec.sector_id]
        # Ensure every sector in the FIR is populated (synthesize intra-FIR traffic for quiet sectors)
        if len(pool) < max_per_sector:
            sec_poly = sector_polys[sec.sector_id]
            minx, miny, maxx, maxy = sec_poly.bounds
            for k in range(max_per_sector - len(pool)):
                brg = float((k * 73 + rng.randint(0, 40)) % 360)
                c_lat, c_lon = sec.center.lat, sec.center.lon
                e_lat, e_lon = destination_point(c_lat, c_lon, (brg + 180.0) % 360.0, 18.0)
                x_lat, x_lon = destination_point(c_lat, c_lon, brg, 22.0)
                s_lat, s_lon = destination_point(e_lat, e_lon, (brg + 180.0) % 360.0, 12.0)
                fl_mid = max(sec.min_fl + 10, min(sec.max_fl - 10, (sec.min_fl + sec.max_fl) // 2))
                if _in_active_sua(s_lat, s_lon, fl_mid, sua_polys) or _in_active_sua(x_lat, x_lon, fl_mid, sua_polys):
                    continue
                eid_synth = 800000 + rng.randint(1000, 99999)
                cs = _synthesize_callsign(rng.choice(["BAW", "DLH", "KLM", "AFR", "EZY", "RYR"]), eid_synth, used_callsigns, rng)
                ac_type = rng.choice(["A320", "B738", "E190", "A20N"])
                perf = get_aircraft_perf(ac_type)
                tas = ias_mach_to_tas_kts(float(fl_mid), None, None, perf)
                ex_fix = _nearest_fix_name(x_lat, x_lon, env.fixes, f"EX{rng.randint(10,99)}")
                in_fix = _nearest_fix_name(e_lat, e_lon, env.fixes, f"IN{rng.randint(10,99)}")
                if not any(f.ident == ex_fix for f in env.fixes):
                    env.fixes.append(NavFix(ident=ex_fix, lat=x_lat, lon=x_lon, kind="FIX"))
                wps = [
                    Waypoint4D(lat=e_lat, lon=e_lon, fl=fl_mid, time_sec=0.0),
                    Waypoint4D(lat=x_lat, lon=x_lon, fl=fl_mid, time_sec=0.0),
                ]
                dct_opts = _fixes_near_route(wps, env.fixes, ex_fix, max_dist_nm=25.0)
                dist_nm = haversine_nm(e_lat, e_lon, x_lat, x_lon)
                fpl_s = FPLData(
                    callsign=cs,
                    ac_type=ac_type,
                    wake_category=perf.wake_category,
                    adep=sec.airport_ident or "ZZZZ",
                    ades="ZZZZ",
                    rfl=fl_mid,
                    planned_fl=fl_mid,
                    assigned_fl=fl_mid,
                    actual_fl=fl_mid,
                    planned_exit_fl=fl_mid,
                    copn_planned=in_fix,
                    copn_fl_planned=fl_mid,
                    copx_planned=ex_fix,
                    copx_fl_planned=fl_mid,
                    planned_gs_kts=int(round(tas)),
                    assigned_gs_label="STD",
                    actual_gs_kts=int(round(tas)),
                    route_string=f"{in_fix} DCT {ex_fix}",
                )
                pool.append(
                    SimAircraft(
                        flight_id=f"FL_{eid_synth}_{sec.sector_id[-4:]}",
                        ectrl_id=eid_synth,
                        callsign=cs,
                        ac_type=ac_type,
                        wake_category=perf.wake_category,
                        adep=sec.airport_ident or "ZZZZ",
                        ades="ZZZZ",
                        lat=s_lat,
                        lon=s_lon,
                        fl=float(fl_mid),
                        heading_deg=brg,
                        tas_kts=tas,
                        gs_kts=tas,
                        vs_fpm=0.0,
                        cleared_fl=fl_mid,
                        cleared_direct_fix=ex_fix,
                        control_state=ControlState.INBOUND,
                        controller_sector_id=sec.sector_id,
                        entry_fix=in_fix,
                        entry_fl=fl_mid,
                        exit_fix=ex_fix,
                        exit_lat=x_lat,
                        exit_lon=x_lon,
                        exit_fl=fl_mid,
                        planned_route=wps,
                        dct_options=dct_opts,
                        fpl=fpl_s,
                        planned_sector_dist_nm=round(dist_nm, 2),
                        actual_sector_dist_nm=round(dist_nm, 2),
                    )
                )
        if not pool:
            continue
        rng.shuffle(pool)

        # Pre-populate up to max_per_sector at t=0 (handover), rest go into reserve (spawn_time_sec > 0)
        prepop = pool[:max_per_sector]
        reserve = pool[max_per_sector:]

        prepop_ctrl = min(max(2, max_per_sector - 2), len(prepop))
        for idx, ac in enumerate(prepop):
            ac.spawn_time_sec = 0.0
            if idx < prepop_ctrl:
                ac.control_state = ControlState.CONTROLLED
                ac.enter_time_sec = 0.0
                frac = 0.20 + 0.10 * (idx % 4)
                dist_total = haversine_nm(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
                brg = initial_bearing_deg(ac.lat, ac.lon, ac.exit_lat, ac.exit_lon)
                nlat, nlon = destination_point(ac.lat, ac.lon, brg, dist_total * frac)
                if not _in_active_sua(nlat, nlon, ac.fl, sua_polys):
                    ac.lat, ac.lon = nlat, nlon
                    ac.heading_deg = brg
                if idx % 2 == 0 and abs(ac.fl - ac.exit_fl) < 10:
                    ac.cleared_fl = max(sec.min_fl, min(sec.max_fl, int(ac.exit_fl) - 20))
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
            else:
                ac.control_state = ControlState.INBOUND
                ac.handover_status = "INBOUND"
            all_aircraft.append(ac)

        for ac in reserve:
            ac.spawn_time_sec = 999999.0  # Held in reserve; SimEngine spawns when an aircraft exits this sector
            ac.control_state = ControlState.INBOUND
            ac.handover_status = "INBOUND"
            all_aircraft.append(ac)

    if realism.callsign_confusion and len(all_aircraft) >= 4:
        base_cs = all_aircraft[0].callsign
        prefix, digits = base_cs[:3], base_cs[3:]
        if len(digits) == 3 and digits[1] != digits[2]:
            all_aircraft[1].callsign = f"{prefix}{digits[0]}{digits[2]}{digits[1]}"

    return env, all_aircraft, realism
