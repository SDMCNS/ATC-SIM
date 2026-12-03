"""FastAPI server with REST endpoints and WebSocket real-time simulation loop."""

from __future__ import annotations
import asyncio
from pathlib import Path
from typing import Dict, Optional
import uuid

from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .airspace import build_fir_sectors
from .config import ROOT_DIR, TIER_PRESETS
from .data_loader import list_available_firs
from .models import ClearanceCommand, ScenarioRequest
from .scenario import generate_scenario
from .sim_engine import SimEngine

app = FastAPI(title="ATC Simulation Suite", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SESSIONS: Dict[str, SimEngine] = {}


class ControlUpdate(BaseModel):
    paused: Optional[bool] = None
    speed_multiplier: Optional[int] = None
    player_id: Optional[str] = None


class PilotReqAction(BaseModel):
    approve: bool


class JoinSessionRequest(BaseModel):
    sector_id: str
    player_name: str = "Controller"


class ReadyRequest(BaseModel):
    player_id: str
    ready: bool = True


class ProposalAction(BaseModel):
    accept: bool


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/firs")
def get_firs():
    return {"firs": list_available_firs()}


@app.get("/api/firs/{fir_id}/sectors")
def get_fir_sectors(fir_id: str):
    try:
        _, sectors = build_fir_sectors(fir_id)
        return {"fir_id": fir_id, "sectors": [s.model_dump() for s in sectors]}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/tiers")
def get_tiers():
    return {"tiers": TIER_PRESETS}


@app.post("/api/scenario/start")
def start_scenario(req: ScenarioRequest):
    env, aircraft, realism = generate_scenario(req)
    session_id = str(uuid.uuid4())[:6].upper()
    lead_player_id = str(uuid.uuid4())[:8]
    engine = SimEngine(
        env,
        aircraft,
        realism,
        duration_min=req.duration_min,
        seed=req.seed,
        lead_player_id=lead_player_id,
        lead_player_name=req.player_name,
    )
    SESSIONS[session_id] = engine
    return {
        "session_id": session_id,
        "player_id": lead_player_id,
        "airspace": env.model_dump(),
        "realism": realism.model_dump(),
        "snapshot": engine.snapshot(for_player_id=lead_player_id).model_dump(),
    }


@app.post("/api/session/{session_id}/join")
def join_session(session_id: str, body: JoinSessionRequest):
    eng = _get_engine(session_id.upper())
    total_sectors = len(eng.sector_roster)
    max_humans = max(1, total_sectors // 2)
    current_humans = sum(1 for s in eng.sector_roster.values() if s.owner_type == "HUMAN")
    if current_humans >= max_humans:
        raise HTTPException(status_code=400, detail=f"Max human players ({max_humans}) reached for this FIR")

    slot = eng.sector_roster.get(body.sector_id)
    if not slot:
        raise HTTPException(status_code=404, detail="Sector not found in FIR")
    if slot.owner_type == "HUMAN":
        raise HTTPException(status_code=400, detail="Sector already claimed by a human player")

    player_id = str(uuid.uuid4())[:8]
    slot.owner_type = "HUMAN"
    slot.player_id = player_id
    slot.player_name = body.player_name
    slot.ready = False
    eng.comms.log(eng.sim_time_sec, f"JOINED: {body.player_name} took over {slot.sector_id}")
    return {
        "session_id": session_id.upper(),
        "player_id": player_id,
        "airspace": eng.env.model_dump(),
        "realism": eng.realism.model_dump(),
        "snapshot": eng.snapshot(for_player_id=player_id).model_dump(),
    }


@app.get("/api/session/{session_id}")
def get_session_info(session_id: str):
    eng = _get_engine(session_id.upper())
    return {
        "session_id": session_id.upper(),
        "fir_id": eng.env.fir_id,
        "max_humans": max(1, len(eng.sector_roster) // 2),
        "sector_roster": [s.model_dump() for s in eng.sector_roster.values()],
        "session_started": eng.session_started,
    }


@app.post("/api/session/{session_id}/ready")
def set_player_ready(session_id: str, body: ReadyRequest):
    eng = _get_engine(session_id.upper())
    for slot in eng.sector_roster.values():
        if slot.player_id == body.player_id:
            slot.ready = body.ready
            return {"ok": True, "snapshot": eng.snapshot(for_player_id=body.player_id).model_dump()}
    raise HTTPException(status_code=404, detail="Player not found in session")


@app.post("/api/sim/{session_id}/proposal/{proposal_id}")
def resolve_proposal(session_id: str, proposal_id: str, body: ProposalAction):
    eng = _get_engine(session_id.upper())
    ok, msg = eng.resolve_exit_proposal(proposal_id, body.accept)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


def _get_engine(session_id: str) -> SimEngine:
    eng = SESSIONS.get(session_id.upper())
    if not eng:
        raise HTTPException(status_code=404, detail="Session not found")
    return eng


@app.post("/api/sim/{session_id}/accept/{flight_id}")
def accept_flight(session_id: str, flight_id: str):
    eng = _get_engine(session_id)
    ok, msg = eng.accept_flight(flight_id)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


@app.post("/api/sim/{session_id}/handoff/{flight_id}")
def handoff_flight(session_id: str, flight_id: str):
    eng = _get_engine(session_id)
    ok, msg = eng.handoff_flight(flight_id)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


@app.post("/api/sim/{session_id}/clearance")
def issue_clearance(session_id: str, cmd: ClearanceCommand):
    eng = _get_engine(session_id)
    ok, msg = eng.issue_clearance(cmd)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


@app.post("/api/sim/{session_id}/readback/{readback_id}/correct")
def correct_readback(session_id: str, readback_id: str):
    eng = _get_engine(session_id)
    ok, msg = eng.correct_readback(readback_id)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


@app.post("/api/sim/{session_id}/request/{request_id}")
def resolve_request(session_id: str, request_id: str, body: PilotReqAction):
    eng = _get_engine(session_id)
    ok, msg = eng.resolve_pilot_request(request_id, body.approve)
    return {"ok": ok, "message": msg, "snapshot": eng.snapshot().model_dump()}


@app.post("/api/sim/{session_id}/control")
def update_control(session_id: str, body: ControlUpdate):
    eng = _get_engine(session_id.upper())
    if body.speed_multiplier is not None:
        if eng.speed_locked:
            raise HTTPException(status_code=400, detail="Speed is locked once the session has started")
        eng.speed_multiplier = max(1, min(8, body.speed_multiplier))
    if body.paused is not None:
        if not body.paused and not eng.session_started:
            # Only Lead Player can unpause to start, and only when all human players are ready
            if body.player_id and eng.lead_player_id and body.player_id != eng.lead_player_id:
                raise HTTPException(status_code=403, detail="Only the Lead Player can start the session")
            not_ready = [s.player_name for s in eng.sector_roster.values() if s.owner_type == "HUMAN" and not s.ready]
            if not_ready:
                raise HTTPException(status_code=400, detail=f"Waiting for players to be ready: {', '.join(not_ready)}")
            eng.session_started = True
            eng.speed_locked = True
        eng.paused = body.paused
    return {"ok": True, "snapshot": eng.snapshot(for_player_id=body.player_id).model_dump()}


@app.post("/api/voice/transcribe")
async def transcribe_voice(audio: UploadFile = File(...)):
    """Optional offline STT endpoint (uses faster-whisper or vosk if installed)."""
    raw = await audio.read()
    if not raw:
        return {"ok": False, "transcript": "", "error": "Empty audio"}
    try:
        import tempfile
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
            tmp.write(raw)
            tmp.flush()
            try:
                from faster_whisper import WhisperModel  # type: ignore
                model = WhisperModel("tiny.en", device="cpu", compute_type="int8")
                segments, _ = model.transcribe(tmp.name)
                text = " ".join(s.text for s in segments).strip()
                return {"ok": bool(text), "transcript": text, "error": None if text else "No speech detected"}
            except ImportError:
                return {"ok": False, "transcript": "", "error": "Offline STT model not installed (using browser/phrase bar)"}
    except Exception as e:
        return {"ok": False, "transcript": "", "error": str(e)}


@app.websocket("/ws/{session_id}")
async def sim_websocket(websocket: WebSocket, session_id: str, player_id: Optional[str] = Query(default=None)):
    eng = SESSIONS.get(session_id.upper())
    if not eng:
        await websocket.close(code=4004)
        return
    await websocket.accept()
    try:
        while True:
            if not eng.paused and not eng.game_over and not eng.scenario_complete:
                for _ in range(eng.speed_multiplier):
                    eng.step(1.0)
                    if eng.game_over or eng.scenario_complete:
                        break
            await websocket.send_json(eng.snapshot(for_player_id=player_id).model_dump())
            await asyncio.sleep(1.0)
    except WebSocketDisconnect:
        pass


frontend_dist = ROOT_DIR / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="static")
