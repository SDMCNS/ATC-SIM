"""Build a streamlined `data_lite/` subset from `data/` (~97% smaller, keeping 8 featured FIRs & 3 days)."""

from pathlib import Path
import shutil
import duckdb

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data"
DST = ROOT / "data_lite"
DST.mkdir(exist_ok=True)

FIRS = (
    "EGTTFIR",
    "EGTTUIR",
    "EHAAFIR",
    "LFFFUIR",
    "EDGGFIR",
    "LOVVFIR",
    "EBURUIR",
    "LIMMUIR",
)
FIR_LIST_SQL = ", ".join(f"'{f}'" for f in FIRS)

con = duckdb.connect()

print("1. Filtering fir.parquet...")
con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "fir.parquet"}'
        WHERE "Airspace ID" IN ({FIR_LIST_SQL})
    ) TO '{DST / "fir.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

min_lat, max_lat, min_lon, max_lon = con.execute(f"""
    SELECT MIN("Latitude") - 2.0, MAX("Latitude") + 2.0,
           MIN("Longitude") - 2.0, MAX("Longitude") + 2.0
    FROM '{DST / "fir.parquet"}'
""").fetchone()
print(f"   Bounding box: lat [{min_lat:.2f}, {max_lat:.2f}], lon [{min_lon:.2f}, {max_lon:.2f}]")

print("2. Filtering airports, runways, nav_fixes, navaids, routes...")
con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "airports.parquet"}'
        WHERE type IN ('large_airport', 'medium_airport')
          AND latitude_deg BETWEEN {min_lat} AND {max_lat}
          AND longitude_deg BETWEEN {min_lon} AND {max_lon}
    ) TO '{DST / "airports.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT r.* FROM '{SRC / "runways.parquet"}' r
        SEMI JOIN '{DST / "airports.parquet"}' a ON r.airport_ident = a.ident
        WHERE r.closed = 0 AND r.length_ft >= 4000
    ) TO '{DST / "runways.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "nav_fixes.parquet"}'
        WHERE latitude BETWEEN {min_lat} AND {max_lat}
          AND longitude BETWEEN {min_lon} AND {max_lon}
    ) TO '{DST / "nav_fixes.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "navaids.parquet"}'
        WHERE latitude_deg BETWEEN {min_lat} AND {max_lat}
          AND longitude_deg BETWEEN {min_lon} AND {max_lon}
    ) TO '{DST / "navaids.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "routes.parquet"}'
        WHERE "Latitude" BETWEEN {min_lat} AND {max_lat}
          AND "Longitude" BETWEEN {min_lon} AND {max_lon}
    ) TO '{DST / "routes.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

print("3. Copying OpenAP tables...")
shutil.copy2(SRC / "openap_aircraft.parquet", DST / "openap_aircraft.parquet")
shutil.copy2(SRC / "openap_wrap.parquet", DST / "openap_wrap.parquet")

print("4. Filtering flight_firs_filed, flights, flights_planned, flights_actual (Oct 5-7, 2025)...")
con.execute(f"""
    COPY (
        SELECT * FROM '{SRC / "flight_firs_filed.parquet"}'
        WHERE "FIR ID" IN ({FIR_LIST_SQL})
          AND "Entry Time" >= TIMESTAMP '2025-10-05 00:00:00'
          AND "Entry Time" < TIMESTAMP '2025-10-08 00:00:00'
    ) TO '{DST / "flight_firs_filed.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    CREATE TEMP TABLE kept_ids AS
    SELECT DISTINCT "ECTRL ID" AS ectrl_id FROM '{DST / "flight_firs_filed.parquet"}'
""")

con.execute(f"""
    COPY (
        SELECT f.* FROM '{SRC / "flights.parquet"}' f
        SEMI JOIN kept_ids k ON f."ECTRL ID" = k.ectrl_id
    ) TO '{DST / "flights.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT p.* FROM '{SRC / "flights_planned.parquet"}' p
        SEMI JOIN kept_ids k ON p."ECTRL ID" = k.ectrl_id
    ) TO '{DST / "flights_planned.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

con.execute(f"""
    COPY (
        SELECT a.* FROM '{SRC / "flights_actual.parquet"}' a
        SEMI JOIN kept_ids k ON a."ECTRL ID" = k.ectrl_id
    ) TO '{DST / "flights_actual.parquet"}' (FORMAT PARQUET, COMPRESSION ZSTD)
""")

total_mb = sum(p.stat().st_size for p in DST.glob("*.parquet")) / (1024 * 1024)
print(f"Done! Total data_lite/ size: {total_mb:.2f} MB")
