"""DuckDB-backed Parquet data loader with in-memory caching for static reference data."""

from __future__ import annotations
from functools import lru_cache
from typing import Dict, List, Optional, Tuple
import duckdb
import pandas as pd

from .config import FEATURED_FIRS, PARQUET_FILES


def _p(key: str) -> str:
    return str(PARQUET_FILES[key]).replace("\\", "/")


def get_connection() -> duckdb.DuckDBPyConnection:
    return duckdb.connect(database=":memory:")


@lru_cache(maxsize=1)
def load_all_firs() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT "Airspace ID" AS fir_id,
               "Min Flight Level" AS min_fl,
               "Max Flight Level" AS max_fl,
               "Sequence Number" AS seq,
               "Latitude" AS lat,
               "Longitude" AS lon
        FROM '{_p("fir")}'
        ORDER BY fir_id, min_fl, seq
    """).df()


@lru_cache(maxsize=1)
def list_available_firs() -> List[Dict]:
    df = load_all_firs()
    grouped = (
        df.groupby("fir_id", as_index=False)
        .agg(min_fl=("min_fl", "min"), max_fl=("max_fl", "max"), pts=("seq", "count"))
    )
    # Put featured FIRs first
    grouped["featured"] = grouped["fir_id"].isin(FEATURED_FIRS)
    grouped = grouped.sort_values(["featured", "fir_id"], ascending=[False, True])
    return grouped.to_dict(orient="records")


def get_fir_polygon(fir_id: str) -> Tuple[List[Tuple[float, float]], int, int]:
    df = load_all_firs()
    sub = df[df["fir_id"] == fir_id]
    if sub.empty:
        raise ValueError(f"Unknown FIR: {fir_id}")
    min_fl = int(sub["min_fl"].min())
    max_fl = int(sub["max_fl"].max())
    # Take the primary band if multiple bands exist
    first_band = sub[sub["min_fl"] == sub["min_fl"].iloc[0]].sort_values("seq")
    coords = list(zip(first_band["lon"].astype(float), first_band["lat"].astype(float)))
    return coords, min_fl, max_fl


@lru_cache(maxsize=1)
def load_airports() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT ident, name, type, latitude_deg AS lat, longitude_deg AS lon,
               elevation_ft, scheduled_service, icao_code
        FROM '{_p("airports")}'
        WHERE type IN ('large_airport', 'medium_airport')
          AND latitude_deg IS NOT NULL
          AND longitude_deg IS NOT NULL
    """).df()


@lru_cache(maxsize=1)
def load_runways() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT airport_ident, length_ft, le_ident, le_heading_degT, he_ident, he_heading_degT
        FROM '{_p("runways")}'
        WHERE closed = 0 AND length_ft >= 4000
    """).df()


@lru_cache(maxsize=1)
def load_nav_fixes() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT fix_ident AS ident, latitude AS lat, longitude AS lon
        FROM '{_p("nav_fixes")}'
        WHERE latitude IS NOT NULL AND longitude IS NOT NULL
    """).df()


@lru_cache(maxsize=1)
def load_navaids() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT ident, type, latitude_deg AS lat, longitude_deg AS lon
        FROM '{_p("navaids")}'
        WHERE latitude_deg IS NOT NULL AND longitude_deg IS NOT NULL
    """).df()


@lru_cache(maxsize=1)
def load_routes() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"""
        SELECT "Route ID" AS route_id,
               "Sequence Number" AS seq,
               "Latitude" AS lat,
               "Longitude" AS lon
        FROM '{_p("routes")}'
        ORDER BY route_id, seq
    """).df()


@lru_cache(maxsize=1)
def load_openap_aircraft() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"SELECT * FROM '{_p('openap_aircraft')}'").df()


@lru_cache(maxsize=1)
def load_openap_wrap() -> pd.DataFrame:
    con = get_connection()
    return con.execute(f"SELECT * FROM '{_p('openap_wrap')}'").df()


def query_fir_flights_in_window(
    fir_id: str,
    window_start_iso: str,
    window_end_iso: str,
    limit: int = 120,
) -> pd.DataFrame:
    """Query flights filed to enter `fir_id` within [window_start_iso, window_end_iso]."""
    con = get_connection()
    return con.execute(f"""
        SELECT ff."ECTRL ID" AS ectrl_id,
               ff."Entry Time" AS entry_time,
               ff."Exit Time" AS exit_time,
               f."ADEP" AS adep,
               f."ADES" AS ades,
               f."AC Type" AS ac_type,
               f."AC Operator" AS ac_operator,
               f."AC Registration" AS ac_reg,
               f."ICAO Flight Type" AS icao_flight_type,
               f."FILED OFF BLOCK TIME" AS eobt,
               f."FILED ARRIVAL TIME" AS eta,
               f."Requested FL" AS requested_fl
        FROM '{_p("flight_firs_filed")}' ff
        JOIN '{_p("flights")}' f ON ff."ECTRL ID" = f."ECTRL ID"
        WHERE ff."FIR ID" = ?
          AND ff."Entry Time" >= TIMESTAMP '{window_start_iso}'
          AND ff."Entry Time" <= TIMESTAMP '{window_end_iso}'
        ORDER BY ff."Entry Time"
        LIMIT ?
    """, [fir_id, limit]).df()


def query_trajectories_for_ids(ectrl_ids: List[int]) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Fetch planned and actual 4D trajectories for a list of ECTRL IDs."""
    if not ectrl_ids:
        return pd.DataFrame(), pd.DataFrame()
    id_list = ", ".join(str(int(i)) for i in ectrl_ids)
    con = get_connection()
    planned = con.execute(f"""
        SELECT "ECTRL ID" AS ectrl_id,
               "Sequence Number" AS seq,
               "Time Over" AS time_over,
               "Flight Level" AS fl,
               "Latitude" AS lat,
               "Longitude" AS lon
        FROM '{_p("flights_planned")}'
        WHERE "ECTRL ID" IN ({id_list})
        ORDER BY ectrl_id, seq
    """).df()
    actual = con.execute(f"""
        SELECT "ECTRL ID" AS ectrl_id,
               "Sequence Number" AS seq,
               "Time Over" AS time_over,
               "Flight Level" AS fl,
               "Latitude" AS lat,
               "Longitude" AS lon
        FROM '{_p("flights_actual")}'
        WHERE "ECTRL ID" IN ({id_list})
        ORDER BY ectrl_id, seq
    """).df()
    return planned, actual
