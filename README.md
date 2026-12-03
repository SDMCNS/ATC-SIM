# ATC-SIM — 3D Sector & TMA Air Traffic Control Simulator

An interactive **3D Air Traffic Control (ATC) Simulation Suite** powered by real-world flight plans, actual trajectories, FIR boundaries, navaids, airways, and OpenAP aircraft performance envelopes.

Control an **En-Route 3D Sector** or **Terminal Maneuvering Area (TMA)** inside an FIR — accepting inbound flights (horizontally, vertically, or both), maintaining 3D separation, optimizing direct routings against real-world flown benchmarks, and executing internal sector-to-sector and external FIR boundary handoffs.

---

## Screenshots

### Scenario Setup & Realism Menu
Choose an FIR/UIR, 3D Sector or TMA, complexity tier (1–4), toggleable realistic ATC modules, and experimental Voice R/T options.

![Scenario Setup](screenshots/scenario%20setup.png)

### Radar Scope, 3D Vertical Profile & Comms Console
Live 1 Hz radar workstation with electronic flight strips, 3D vertical profile ladder, QDM range/bearing ruler, 5-minute MTCD / 2-minute STCA conflict detection, mouse-over planned/approved path previews, contrast schemes (`Norm` / `Hi-Con` / `Lo-Con`), and text sizing (`A-` / `A` / `A+`).

![Game Screen](screenshots/game%20screen.png)

### ICAO Flight Plan (FPL) — Docked Live Pane
A permanently docked FPL pane in the main workstation displays the selected flight's ICAO equipage (`RVSM`, `CPDLC/ATN`, wake category) and live **Planned vs. Assigned vs. Actual** values for `COPN`, `COPX`, `RFL`, `CFL`, and sector distance without obscuring the radar.

![ICAO Flight Plan](screenshots/FPL.png)

### Radar Legend & Indicators
Built-in reference modal explaining target colors, data blocks, airspace layers, weather cells, and mouse-over conflict overlays.

![App Legend](screenshots/app%20legend.png)

### Shift Handover & 15-Minute LTCD Trajectory Probe
Paused shift handover briefing with color-coded `ATTN` / `ON CRS` / `INBOUND` traffic and 15-minute Long-Term Conflict Detection (`LTCD`) trajectory & crossing-traffic highlighting.

![LTCD and Handover Briefing](screenshots/LTCD%20and%20handover%20%20briefing.png)

### 5-Minute MTCD & 2-Minute STCA Conflict Detection
Real-time Medium-Term and Short-Term Conflict Detection highlighting in the radar scope, flight strips, and 3D vertical profile.

![MTCD and STCA](screenshots/MTCD%20and%20STCA.png)

### Multiplayer FIR Ecosystem (Human + AI Sector Controllers)
Lead Player and joining players controlling adjacent sectors in the same FIR via Session Code, while AI Controllers staff the remaining sectors.

![Multiplayer Player 1](screenshots/Multiplayer%20Player%201.png)

![Multiplayer Player 2](screenshots/Multiplayer%20Player%202.png)

---

## Key Features

- **3D Sector & TMA Control**:
  - Dynamically partitions any FIR (`EGTTFIR`, `EGTTUIR`, `EHAAFIR`, `LFFFUIR`, `EDGGFIR`, `LOVVFIR`, `EBURUIR`, `LIMMUIR`) into **Low (`FL195–245`)**, **Upper (`FL245–660`)**, and **TMA APP/DEP (`FL000–195`)** sectors with rendered runways and extended ILS localizer cones.
  - Supports **Internal Sector-to-Sector / TMA Handoffs** and **External FIR Boundary Handoffs** with strict LOA exit profiles.
  - Intermediate `DCT` clearances (via a ±25 NM route-filtered dropdown or right-clicking a fix) auto-sequence to the aircraft's planned exit; **`RESUME NAV`** cancels heading vectors.
  - Exited aircraft continue flying past the boundary and gracefully fade out over 60 seconds.
- **FIR Ecosystem (Human + AI Controllers & Multiplayer)**:
  - The FIR's sectors are staffed by a mix of **Human** players and deterministic **AI Controllers** (managing auto-accept, routing, conflict avoidance, and handoffs in adjacent sectors).
  - Share the 6-character **Session Code** so other players can join and take over any AI sector (up to half the available sectors).
  - All human players mark **Ready** in the handover lobby; the **Lead Player** starts the session, locking simulation speed for real-time sync.
- **ABI Boundary Notices & External FIR Proposals**:
  - **ABI Inbound List**: Displays aircraft due on your boundary ~4 minutes ahead; **mouse-over** any ABI item to preview its `COPN` entry point and expected 3D path on the radar.
  - **External FIR Exit Proposals**: Accept (`+50 pts`, must route aircraft to the new exit or `-80 pts` coordination failure) or Decline (`-15 pts`) proposed exit-point changes.
- **Shift Handover & Timed Sessions**:
  - Configure session length (`10`–`45` minutes) at setup.
  - Scenarios start **paused** with a pre-populated shift handover color-coded by status: **Needs Attention (`ATTN`)**, **On Course (`ON CRS`)**, and **Inbound (`INBOUND`)**.
- **Planned vs. Actual Benchmarking**:
  - Scenarios are generated from `flights_planned.parquet` and scored against real-world flown distances in `flights_actual.parquet`, including **Fuel Saved (kg)**, **CO₂ Saved (kg)**, and a per-flight post-session track comparison table.
  - Scenario generation validates a 3-minute SUA-free initial corridor so no flight spawns in an unavoidable violation.
- **CPDLC vs. Voice & Readback Errors**:
  - **CPDLC**: Low score penalty, 100% clear, **15–60s execution lead time**.
  - **Voice (R/T)**: Higher penalty, **3s fast reaction**, optional frequency blocking, and **pilot readback errors** — catch and correct misread clearances before they take effect, or the aircraft flies the wrong clearance.
- **3D Separation, MTCD, LTCD & Safety**:
  - **5-minute MTCD** projects flights (clamped to their assigned `cleared_fl`) and highlights pairs projected to come within **separation minima + 10%** (`5.5 NM` & `1,100 ft` RVSM / `2,200 ft` non-RVSM) in the sidebar strips, 3D vertical profile, and HUD.
  - **15-minute LTCD**: Hovering (or clicking) **LTCD** on any flight strip highlights the aircraft's future trajectory and any crossing traffic.
  - **2-minute STCA** urgent alerts; any simultaneous Loss of Separation (`5 NM` en-route / `3 NM` TMA **AND** `1,000 ft` vertical, or `2,000 ft` for non-RVSM flights) or active SUA penetration deducts **500 points** and raises a **SEPARATION LOST** flag in the HUD and debrief.
  - **Radar Label Indicators & Rare Failures**: Yellow diamond (`◆`) for CPDLC, red dot (`●`) for RVSM-incapable, and a dull red label border for rare **GNSS/FMS failures** (requiring heading-only vectoring).
- **Controller Ergonomics & Previews**:
  - **What-If Clearance Probe**: Typing a `FL`, `HDG`, or selecting a `DCT` fix previews the trial trajectory and potential conflicts before transmitting.
  - **Attached Real-Time QDM**: `Shift+Drag` (or QDM toggle) between two aircraft/labels attaches a live bearing/NM/ft separation line; double-click the line to cancel.
  - **Focus Controls**: **Focus** on a strip zooms to a `40 NM` radius around that flight; **Sector** in the HUD re-centers and fits the active sector.
  - **Draggable Data Blocks** to declutter busy sectors, **Right-Click Fix** for instant `DCT`, and **Keyboard Shortcuts** (`Space` Pause/Play, `1/2/3` Speed, `Q` QDM, `H` Halos, `A` Accept, `T` Handoff).
- **Experimental Voice R/T (TTS + STT)**:
  - Optional Push-To-Talk (`PTT`) per-strip microphone input (with optional `/api/voice/transcribe` offline STT hook + automatic phraseology bar fallback) + Web Speech API pilot readbacks, plus **Expert Mode** (audio-only voice).

---

## Quick Start

### Prerequisites
- **Python 3.14+** with `fastapi`, `uvicorn`, `websockets`, `duckdb`, `shapely`, `pydantic`, `pytest`
- **Node.js 20+** (only needed if modifying `frontend/`)

### Run the Application
From the project root (`c:\Projects\ATC-SIM`):
```powershell
python -m uvicorn backend.main:app --reload --port 8000
```
Open **`http://127.0.0.1:8000`** in your browser.

### Run Tests
```powershell
python -m pytest tests/ -v
```

### Frontend Development / Build
```powershell
cd frontend
npm install
npm run build   # outputs to frontend/dist (served automatically by FastAPI)
```

---

## Project Structure

```text
ATC-SIM/
├── backend/
│   ├── airspace.py       # FIR-to-3D-Sector/TMA partitioner & geo-math
│   ├── comms.py          # CPDLC delayed queue, Voice channel & readback errors
│   ├── config.py         # Data paths, separation minima & tier presets
│   ├── data_loader.py    # DuckDB Parquet queries & caching
│   ├── main.py           # FastAPI REST & WebSocket server
│   ├── models.py         # Pydantic schemas (Airspace, FPL, SimState)
│   ├── performance.py    # OpenAP WRAP aircraft envelopes & UNABLE checks
│   ├── scenario.py       # Scenario generator & SUA-safe corridor validation
│   ├── scoring.py        # Direct routing bonus & actual-flight benchmark
│   └── sim_engine.py     # 1 Hz 3D kinematics, STCA/MTCD & separation engine
├── frontend/
│   └── src/
│       ├── components/   # RadarScope, VerticalProfile, FlightStrips, CommsConsole, Modals
│       └── utils/        # Experimental Voice R/T (TTS + STT) parser
├── data_lite/            # Bundled Parquet airspace, navaid, OpenAP & flight datasets
├── screenshots/
└── tests/
```
