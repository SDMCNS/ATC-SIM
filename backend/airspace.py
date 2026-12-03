"""3D Airspace partitioning (FIR -> En-Route Sectors & TMAs), COPs, LOAs, and geo-math."""

from __future__ import annotations
from functools import lru_cache
import math
from typing import Dict, List, Optional, Tuple

from shapely.geometry import Polygon, Point, box
from shapely.ops import unary_union

from .data_loader import (
    get_fir_polygon,
    load_airports,
    load_nav_fixes,
    load_navaids,
    load_routes,
    load_runways,
)
from .models import (
    AirspaceEnvironment,
    AirwaySegment,
    CoordinationPoint,
    HandoffType,
    LatLon,
    NavFix,
    Sector3D,
    SectorType,
    SpecialUseAirspace,
)

EARTH_RADIUS_NM = 3440.065


def haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rlat1, rlon1, rlat2, rlon2 = map(math.radians, (lat1, lon1, lat2, lon2))
    dlat = rlat2 - rlat1
    dlon = rlon2 - rlon1
    a = math.sin(dlat / 2) ** 2 + math.cos(rlat1) * math.cos(rlat2) * math.sin(dlon / 2) ** 2
    return 2.0 * EARTH_RADIUS_NM * math.asin(min(1.0, math.sqrt(a)))


def initial_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    rlat1, rlon1, rlat2, rlon2 = map(math.radians, (lat1, lon1, lat2, lon2))
    dlon = rlon2 - rlon1
    x = math.sin(dlon) * math.cos(rlat2)
    y = math.cos(rlat1) * math.sin(rlat2) - math.sin(rlat1) * math.cos(rlat2) * math.cos(dlon)
    return (math.degrees(math.atan2(x, y)) + 360.0) % 360.0


def destination_point(lat: float, lon: float, bearing_deg: float, dist_nm: float) -> Tuple[float, float]:
    d_rad = dist_nm / EARTH_RADIUS_NM
    brg = math.radians(bearing_deg)
    rlat1 = math.radians(lat)
    rlon1 = math.radians(lon)

    rlat2 = math.asin(
        math.sin(rlat1) * math.cos(d_rad) + math.cos(rlat1) * math.sin(d_rad) * math.cos(brg)
    )
    rlon2 = rlon1 + math.atan2(
        math.sin(brg) * math.sin(d_rad) * math.cos(rlat1),
        math.cos(d_rad) - math.sin(rlat1) * math.sin(rlat2),
    )
    return math.degrees(rlat2), math.degrees(rlon2)


def _poly_to_latlons(poly: Polygon) -> List[LatLon]:
    coords = list(poly.exterior.coords)
    return [LatLon(lat=round(y, 5), lon=round(x, 5)) for x, y in coords]


def _largest_polygon(geom) -> Optional[Polygon]:
    if geom.is_empty:
        return None
    if geom.geom_type == "Polygon":
        return geom
    if geom.geom_type in ("MultiPolygon", "GeometryCollection"):
        polys = [g for g in geom.geoms if g.geom_type == "Polygon" and not g.is_empty]
        if not polys:
            return None
        return max(polys, key=lambda p: p.area)
    return None


def _make_circle_poly(lat: float, lon: float, radius_nm: float, steps: int = 24) -> Polygon:
    pts = []
    for i in range(steps):
        brg = (360.0 * i) / steps
        plat, plon = destination_point(lat, lon, brg, radius_nm)
        pts.append((plon, plat))
    pts.append(pts[0])
    return Polygon(pts)


@lru_cache(maxsize=16)
def build_fir_sectors(fir_id: str) -> Tuple[Polygon, List[Sector3D]]:
    """Partition an FIR polygon into 3D En-Route Sectors and airport TMAs."""
    coords, min_fl, max_fl = get_fir_polygon(fir_id)
    fir_poly = Polygon(coords)
    if not fir_poly.is_valid:
        fir_poly = fir_poly.buffer(0)

    minx, miny, maxx, maxy = fir_poly.bounds
    cx, cy = fir_poly.centroid.x, fir_poly.centroid.y

    quadrants = [
        ("NW", box(minx - 1, cy, cx, maxy + 1)),
        ("NE", box(cx, cy, maxx + 1, maxy + 1)),
        ("SW", box(minx - 1, miny - 1, cx, cy)),
        ("SE", box(cx, miny - 1, maxx + 1, cy)),
    ]

    # Determine vertical layers: Low Level (FL195-245) and Upper (FL245-660)
    capped_max = min(max_fl, 660)
    bands: List[Tuple[str, int, int]] = []
    if min_fl < 245 and capped_max >= 245:
        bands.append(("LOW", max(195, min_fl), 245))
        if capped_max > 245:
            bands.append(("UPPER", 245, capped_max))
    elif min_fl >= 245:
        bands.append(("UPPER", min_fl, capped_max))
    else:
        bands.append(("LOW", max(50, min_fl), capped_max))

    sectors: List[Sector3D] = []
    sector_polys: Dict[str, Polygon] = {}

    for band_name, fl_low, fl_high in bands:
        for q_name, q_box in quadrants:
            clipped = _largest_polygon(fir_poly.intersection(q_box))
            if clipped is None or clipped.area < 0.05:
                continue
            sid = f"{fir_id}_{q_name}_{band_name}"
            c = clipped.centroid
            sectors.append(
                Sector3D(
                    sector_id=sid,
                    fir_id=fir_id,
                    name=f"{fir_id} {q_name} ({band_name} FL{fl_low:03d}-{fl_high:03d})",
                    sector_type=SectorType.ENROUTE,
                    min_fl=fl_low,
                    max_fl=fl_high,
                    polygon=_poly_to_latlons(clipped),
                    center=LatLon(lat=round(c.y, 4), lon=round(c.x, 4)),
                )
            )
            sector_polys[sid] = clipped

    # Add TMAs (FL000-195) for top 2 large scheduled-service airports inside the FIR
    if min_fl <= 195:
        ap_df = load_airports()
        rwy_df = load_runways()
        cand = ap_df[
            (ap_df["type"] == "large_airport")
            & (ap_df["scheduled_service"] == True)
            & (ap_df["lon"] >= minx)
            & (ap_df["lon"] <= maxx)
            & (ap_df["lat"] >= miny)
            & (ap_df["lat"] <= maxy)
        ]
        tma_count = 0
        for _, ap in cand.iterrows():
            if tma_count >= 2:
                break
            if not fir_poly.contains(Point(float(ap["lon"]), float(ap["lat"]))):
                continue
            ident = str(ap["ident"])
            tma_poly = _make_circle_poly(float(ap["lat"]), float(ap["lon"]), 32.0)
            rwy_sub = rwy_df[rwy_df["airport_ident"] == ident]
            rwy_hdg = float(rwy_sub.iloc[0]["le_heading_degT"]) if not rwy_sub.empty and rwy_sub.iloc[0]["le_heading_degT"] == rwy_sub.iloc[0]["le_heading_degT"] else 270.0
            sid = f"{ident}_TMA"
            sectors.append(
                Sector3D(
                    sector_id=sid,
                    fir_id=fir_id,
                    name=f"{ident} TMA APP/DEP (FL000-195)",
                    sector_type=SectorType.TMA,
                    min_fl=0,
                    max_fl=195,
                    polygon=_poly_to_latlons(tma_poly),
                    center=LatLon(lat=float(ap["lat"]), lon=float(ap["lon"])),
                    airport_ident=ident,
                    runway_heading=rwy_hdg,
                )
            )
            sector_polys[sid] = tma_poly
            tma_count += 1

    # Compute internal adjacency
    for s1 in sectors:
        p1 = sector_polys[s1.sector_id]
        adj_int = []
        for s2 in sectors:
            if s1.sector_id == s2.sector_id:
                continue
            p2 = sector_polys[s2.sector_id]
            if p1.buffer(0.05).intersects(p2):
                adj_int.append(s2.sector_id)
        s1.adjacent_internal = adj_int
        s1.adjacent_firs = [f"{fir_id}_ADJ"]

    return fir_poly, sectors


def build_airspace_environment(
    fir_id: str,
    active_sector_id: Optional[str] = None,
    include_sua: bool = False,
) -> AirspaceEnvironment:
    """Build full radar/airspace context (sectors, fixes, airways, SUAs) for a chosen FIR."""
    fir_poly, sectors = build_fir_sectors(fir_id)
    if not sectors:
        raise ValueError(f"No sectors generated for FIR {fir_id}")

    if active_sector_id and any(s.sector_id == active_sector_id for s in sectors):
        chosen_id = active_sector_id
    else:
        preferred = [s for s in sectors if "_UPPER" in s.sector_id] or [s for s in sectors if "_LOW" in s.sector_id]
        chosen_id = (preferred[0] if preferred else sectors[0]).sector_id
    minx, miny, maxx, maxy = fir_poly.bounds
    pad = 1.2

    # Fixes & Navaids inside padded FIR bbox
    fixes_df = load_nav_fixes()
    sub_fixes = fixes_df[
        (fixes_df["lon"] >= minx - pad)
        & (fixes_df["lon"] <= maxx + pad)
        & (fixes_df["lat"] >= miny - pad)
        & (fixes_df["lat"] <= maxy + pad)
    ]
    # Subsample fixes cleanly if very dense (>900) so radar stays crisp
    if len(sub_fixes) > 900:
        sub_fixes = sub_fixes.iloc[:: max(1, len(sub_fixes) // 900)]

    nav_fixes: List[NavFix] = [
        NavFix(ident=str(r["ident"]), lat=float(r["lat"]), lon=float(r["lon"]), kind="FIX")
        for _, r in sub_fixes.iterrows()
    ]

    # Add major VOR/NDB navaids
    navaid_df = load_navaids()
    sub_nav = navaid_df[
        (navaid_df["lon"] >= minx - pad)
        & (navaid_df["lon"] <= maxx + pad)
        & (navaid_df["lat"] >= miny - pad)
        & (navaid_df["lat"] <= maxy + pad)
    ].head(120)
    for _, r in sub_nav.iterrows():
        nav_fixes.append(
            NavFix(ident=str(r["ident"]), lat=float(r["lat"]), lon=float(r["lon"]), kind=str(r["type"] or "VOR"))
        )

    # Airways intersecting padded bbox
    routes_df = load_routes()
    in_box = routes_df[
        (routes_df["lon"] >= minx - pad)
        & (routes_df["lon"] <= maxx + pad)
        & (routes_df["lat"] >= miny - pad)
        & (routes_df["lat"] <= maxy + pad)
    ]
    airways: List[AirwaySegment] = []
    for rid, grp in in_box.groupby("route_id"):
        if len(grp) < 2:
            continue
        pts = [LatLon(lat=float(r["lat"]), lon=float(r["lon"])) for _, r in grp.sort_values("seq").iterrows()]
        airways.append(AirwaySegment(route_id=str(rid), points=pts))
        if len(airways) >= 140:
            break

    # Optional SUA inside active sector
    suas: List[SpecialUseAirspace] = []
    if include_sua:
        active_sec = next(s for s in sectors if s.sector_id == chosen_id)
        sua_lat = active_sec.center.lat + 0.15
        sua_lon = active_sec.center.lon - 0.15
        sua_poly = _make_circle_poly(sua_lat, sua_lon, 14.0, steps=8)
        suas.append(
            SpecialUseAirspace(
                sua_id="SUA_D1",
                name="DANGER AREA D-104",
                min_fl=max(0, active_sec.min_fl),
                max_fl=min(660, active_sec.min_fl + 120),
                polygon=_poly_to_latlons(sua_poly),
                active=True,
            )
        )

    return AirspaceEnvironment(
        fir_id=fir_id,
        fir_polygon=_poly_to_latlons(fir_poly),
        sectors=sectors,
        active_sector_id=chosen_id,
        fixes=nav_fixes,
        airways=airways,
        suas=suas,
    )
