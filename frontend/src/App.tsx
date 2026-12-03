import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  FastForward,
  Maximize2,
  Pause,
  Play,
  Ruler,
  Settings,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CommsConsole } from "./components/CommsConsole";
import { DebriefModal } from "./components/DebriefModal";
import { FlightStrips } from "./components/FlightStrips";
import { FplPane } from "./components/FplPane";
import { LegendModal } from "./components/LegendModal";
import { RadarFocusTrigger, RadarScope } from "./components/RadarScope";
import { SetupModal } from "./components/SetupModal";
import { VerticalProfile } from "./components/VerticalProfile";
import {
  parseAtcTranscript,
  speakPilotMessage,
  startPttRecognition,
} from "./utils/voiceRt";
import {
  ABIMessage,
  AirspaceEnvironment,
  CommChannel,
  ContrastScheme,
  PilotRequest,
  RealismOptions,
  SimStateSnapshot,
  TextSize,
  WhatIfClearance,
} from "./types";

export function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [airspace, setAirspace] = useState<AirspaceEnvironment | null>(null);
  const [snapshot, setSnapshot] = useState<SimStateSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedFlightId, setSelectedFlightId] = useState<string | null>(null);
  const [ltcdFlightId, setLtcdFlightId] = useState<string | null>(null);
  const [hoveredLtcdFlightId, setHoveredLtcdFlightId] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<RadarFocusTrigger | null>(null);
  const [prefillFix, setPrefillFix] = useState<string | null>(null);

  // Radar HMI toggles
  const [ptlMinutes, setPtlMinutes] = useState(2);
  const [showHalos, setShowHalos] = useState(true);
  const [showFixes, setShowFixes] = useState(true);
  const [showAirways, setShowAirways] = useState(true);
  const [altFilterEnabled, setAltFilterEnabled] = useState(false);
  const [qdmMode, setQdmMode] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [contrastScheme, setContrastScheme] = useState<ContrastScheme>("normal");
  const [textSize, setTextSize] = useState<TextSize>("md");
  const [hoveredRequest, setHoveredRequest] = useState<PilotRequest | null>(null);
  const [hoveredAbi, setHoveredAbi] = useState<ABIMessage | null>(null);
  const [whatIfClearance, setWhatIfClearance] = useState<WhatIfClearance | null>(null);
  const [voiceRtEnabled, setVoiceRtEnabled] = useState(false);
  const [expertVoiceMode, setExpertVoiceMode] = useState(false);
  const [listeningFlightId, setListeningFlightId] = useState<string | null>(null);
  const [pttToast, setPttToast] = useState<string | null>(null);
  const [pttFallbackFid, setPttFallbackFid] = useState<string | null>(null);
  const [pttText, setPttText] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const lastConflictCountRef = useRef<number>(0);
  const lastReadbackIdsRef = useRef<Set<string>>(new Set());
  const lastInboundIdsRef = useRef<Set<string>>(new Set());
  const lastRequestIdsRef = useRef<Set<string>>(new Set());
  const stopPttRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!snapshot) return;
    const shouldSpeak = audioEnabled || voiceRtEnabled;
    if (!shouldSpeak) return;

    if (audioEnabled && snapshot.conflicts.length > lastConflictCountRef.current) {
      try {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        osc.type = "square";
        osc.frequency.value = 880;
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.15);
      } catch {}
    }
    lastConflictCountRef.current = snapshot.conflicts.length;

    if (voiceRtEnabled) {
      for (const ac of snapshot.aircraft) {
        if (ac.control_state === "INBOUND" && !lastInboundIdsRef.current.has(ac.flight_id)) {
          lastInboundIdsRef.current.add(ac.flight_id);
          speakPilotMessage(
            `Control, ${ac.callsign}, inbound via ${ac.entry_fix}, flight level ${ac.entry_fl}`,
            ac.ectrl_id
          );
        }
      }
      for (const req of snapshot.pilot_requests) {
        if (!lastRequestIdsRef.current.has(req.request_id)) {
          lastRequestIdsRef.current.add(req.request_id);
          speakPilotMessage(`${req.callsign}, ${req.summary}`, req.callsign.length);
        }
      }
    }

    for (const rb of snapshot.readback_queue) {
      if (!lastReadbackIdsRef.current.has(rb.readback_id)) {
        lastReadbackIdsRef.current.add(rb.readback_id);
        speakPilotMessage(`${rb.callsign}, ${rb.spoken_summary}`, rb.callsign.length);
      }
    }
  }, [audioEnabled, voiceRtEnabled, snapshot]);

  const startScenario = async (params: {
    fir_id: string;
    sector_id: string;
    tier: number;
    duration_min: number;
    player_name: string;
    seed?: number;
    realism: RealismOptions;
  }) => {
    setLoading(true);
    try {
      const res = await fetch("/api/scenario/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const data = await res.json();
      setSessionId(data.session_id);
      setPlayerId(data.player_id || null);
      setAirspace(data.airspace);
      setSnapshot(data.snapshot);
      setSetupOpen(false);
      setVoiceRtEnabled(Boolean(params.realism.voice_rt_enabled));
      setExpertVoiceMode(Boolean(params.realism.expert_voice_mode));
      lastInboundIdsRef.current = new Set();
      lastRequestIdsRef.current = new Set();
      lastReadbackIdsRef.current = new Set();
      setSelectedFlightId(data.snapshot?.aircraft?.[0]?.flight_id || null);
    } finally {
      setLoading(false);
    }
  };

  const joinSession = async (params: {
    session_code: string;
    sector_id: string;
    player_name: string;
  }) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/session/${params.session_code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sector_id: params.sector_id, player_name: params.player_name }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setSessionId(data.session_id);
      setPlayerId(data.player_id);
      setAirspace({ ...data.airspace, active_sector_id: params.sector_id });
      setSnapshot(data.snapshot);
      setSetupOpen(false);
      setSelectedFlightId(data.snapshot?.aircraft?.[0]?.flight_id || null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!sessionId) return;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const q = playerId ? `?player_id=${encodeURIComponent(playerId)}` : "";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/${sessionId}${q}`);
    wsRef.current = ws;
    ws.onmessage = (ev) => {
      const next: SimStateSnapshot = JSON.parse(ev.data);
      setSnapshot(next);
    };
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [sessionId, playerId]);

  const postAction = async (url: string, body?: unknown) => {
    if (!sessionId) return;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (data.snapshot) setSnapshot(data.snapshot);
  };

  const dispatchVoiceTranscript = (fid: string, transcript: string) => {
    const fixIdents = airspace?.fixes.map((f) => f.ident) || [];
    const parsed = parseAtcTranscript(transcript, fid, fixIdents);
    setPttToast(`Heard: "${transcript}"`);
    setTimeout(() => setPttToast(null), 4000);

    if (parsed.action === "ACCEPT") {
      postAction(`/api/sim/${sessionId}/accept/${fid}`);
    } else if (parsed.action === "HANDOFF") {
      postAction(`/api/sim/${sessionId}/handoff/${fid}`);
    } else if (parsed.action === "CORRECT_READBACK") {
      const rb = snapshot?.readback_queue.find((r) => r.flight_id === fid) || snapshot?.readback_queue[0];
      if (rb) postAction(`/api/sim/${sessionId}/readback/${rb.readback_id}/correct`);
    } else if (parsed.action === "CLEARANCE" && parsed.clearance) {
      postAction(`/api/sim/${sessionId}/clearance`, parsed.clearance);
    } else {
      setPttToast(`Unrecognized: "${transcript}"`);
    }
  };

  const handlePttClick = (fid: string) => {
    if (listeningFlightId === fid) {
      stopPttRef.current?.();
      setListeningFlightId(null);
      setPttToast((prev) => (prev?.startsWith("Listening") ? null : prev));
      return;
    }
    stopPttRef.current?.();
    setSelectedFlightId(fid);
    setListeningFlightId(fid);
    setPttToast("Listening... speak ATC clearance (click STOP when done)");

    stopPttRef.current = startPttRecognition(
      (transcript) => {
        setPttFallbackFid(null);
        dispatchVoiceTranscript(fid, transcript);
      },
      (err) => {
        setPttToast(`Voice error: ${err}`);
        setPttFallbackFid(fid);
        setTimeout(() => setPttToast(null), 5000);
      },
      () => {
        setListeningFlightId(null);
        setPttToast((prev) => (prev?.startsWith("Listening") ? null : prev));
      }
    );
  };

  const activeSector = airspace?.sectors.find(
    (s) => s.sector_id === airspace.active_sector_id
  );
  const selectedAc =
    snapshot?.aircraft.find((a) => a.flight_id === selectedFlightId) || null;

  // Keyboard shortcuts: Space (Pause/Play), 1/2/3 (Speed), Q (QDM), H (Halos), A (Accept), T (Handoff)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (!sessionId || !snapshot) return;

      if (e.code === "Space") {
        e.preventDefault();
        postAction(`/api/sim/${sessionId}/control`, { paused: !snapshot.paused });
      } else if (e.key === "1") {
        postAction(`/api/sim/${sessionId}/control`, { speed_multiplier: 1 });
      } else if (e.key === "2") {
        postAction(`/api/sim/${sessionId}/control`, { speed_multiplier: 2 });
      } else if (e.key === "3") {
        postAction(`/api/sim/${sessionId}/control`, { speed_multiplier: 4 });
      } else if (e.key.toLowerCase() === "q") {
        setQdmMode((v) => !v);
      } else if (e.key.toLowerCase() === "h") {
        setShowHalos((v) => !v);
      } else if (e.key.toLowerCase() === "a" && selectedAc?.control_state === "INBOUND") {
        postAction(`/api/sim/${sessionId}/accept/${selectedAc.flight_id}`);
      } else if (e.key.toLowerCase() === "t" && selectedAc?.control_state === "CONTROLLED") {
        postAction(`/api/sim/${sessionId}/handoff/${selectedAc.flight_id}`);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sessionId, snapshot, selectedAc]);

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#060a10] text-slate-100 overflow-hidden">
      {(!sessionId || !airspace || !snapshot || setupOpen) && (
        <SetupModal
          onStart={startScenario}
          onJoin={joinSession}
          canClose={Boolean(sessionId && airspace && snapshot)}
          onClose={() => setSetupOpen(false)}
          loading={loading}
        />
      )}

      <LegendModal open={legendOpen} onClose={() => setLegendOpen(false)} />

      {snapshot && (
        <DebriefModal
          gameOver={snapshot.game_over}
          gameOverReason={snapshot.game_over_reason}
          scenarioComplete={snapshot.scenario_complete}
          score={snapshot.score}
          aircraft={snapshot.aircraft}
          onRestart={() => {
            setSessionId(null);
            setSnapshot(null);
            setAirspace(null);
          }}
        />
      )}

      {/* Top HUD Bar */}
      <header className="h-11 bg-[#0b111b] border-b border-slate-800 px-3 flex items-center justify-between text-xs shrink-0">
        <div className="flex items-center gap-3">
          <span className="font-bold text-sky-400 tracking-wider">ATC-SIM</span>
          {sessionId && (
            <span className="px-2 py-0.5 rounded bg-indigo-950/70 border border-indigo-500/40 text-indigo-200 font-bold">
              CODE: {sessionId}
            </span>
          )}
          {activeSector && (
            <span className="px-2 py-0.5 rounded bg-sky-950/60 border border-sky-500/40 text-sky-200 font-bold">
              {activeSector.name}
            </span>
          )}
          {snapshot && (
            <span className="text-slate-400">
              T+{formatTime(snapshot.sim_time_sec)} / {formatTime(snapshot.duration_sec)} • Wind{" "}
              {Math.round(snapshot.wind_dir_deg)}°/{Math.round(snapshot.wind_speed_kts)}kt
            </span>
          )}
        </div>

        {/* Radar Tools */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setFocusTrigger({ kind: "SECTOR", ts: Date.now() })}
            className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-sky-300 flex items-center gap-1"
            title="Zoom & Center on Active Sector"
          >
            <Maximize2 className="w-3 h-3" /> Sector
          </button>
          <button
            onClick={() => setQdmMode((v) => !v)}
            className={`px-2 py-1 rounded border text-[11px] flex items-center gap-1 ${
              qdmMode ? "bg-amber-500 text-slate-950 border-amber-400 font-bold" : "bg-slate-900 border-slate-700 text-slate-300"
            }`}
            title="QDM Range/Bearing Ruler (or Shift+Drag)"
          >
            <Ruler className="w-3 h-3" /> QDM
          </button>
          <button
            onClick={() => setPtlMinutes((m) => (m === 1 ? 2 : m === 2 ? 5 : 1))}
            className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-300"
          >
            PTL {ptlMinutes}m
          </button>
          <button
            onClick={() => setShowHalos((v) => !v)}
            className={`px-2 py-1 rounded border text-[11px] ${
              showHalos ? "bg-cyan-950 border-cyan-500/50 text-cyan-300" : "bg-slate-900 border-slate-700 text-slate-400"
            }`}
          >
            Halos
          </button>
          <button
            onClick={() => setShowFixes((v) => !v)}
            className={`px-2 py-1 rounded border text-[11px] ${
              showFixes ? "bg-cyan-950 border-cyan-500/50 text-cyan-300" : "bg-slate-900 border-slate-700 text-slate-400"
            }`}
          >
            Fixes
          </button>
          <button
            onClick={() => setShowAirways((v) => !v)}
            className={`px-2 py-1 rounded border text-[11px] ${
              showAirways ? "bg-cyan-950 border-cyan-500/50 text-cyan-300" : "bg-slate-900 border-slate-700 text-slate-400"
            }`}
          >
            Airways
          </button>
          <button
            onClick={() => setAltFilterEnabled((v) => !v)}
            className={`px-2 py-1 rounded border text-[11px] ${
              altFilterEnabled ? "bg-cyan-950 border-cyan-500/50 text-cyan-300" : "bg-slate-900 border-slate-700 text-slate-400"
            }`}
          >
            Alt Filter
          </button>
          <button
            onClick={() => setLegendOpen(true)}
            className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-sky-300 flex items-center gap-1"
            title="Radar Colors & Indicators Legend"
          >
            <BookOpen className="w-3 h-3" /> Legend
          </button>
          <button
            onClick={() =>
              setContrastScheme((c) => (c === "normal" ? "high" : c === "high" ? "low" : "normal"))
            }
            className={`px-2 py-1 rounded border text-[11px] capitalize ${
              contrastScheme === "high"
                ? "bg-white text-black border-white font-bold"
                : contrastScheme === "low"
                ? "bg-slate-800 text-slate-300 border-slate-600"
                : "bg-slate-900 border-slate-700 text-slate-300"
            }`}
            title="Cycle Contrast Scheme (Normal / High / Low)"
          >
            {contrastScheme === "high" ? "Hi-Con" : contrastScheme === "low" ? "Lo-Con" : "Norm"}
          </button>
          <button
            onClick={() => setTextSize((s) => (s === "sm" ? "md" : s === "md" ? "lg" : "sm"))}
            className="px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] text-slate-300"
            title="Cycle Text Size (Small / Medium / Large)"
          >
            {textSize === "sm" ? "A-" : textSize === "lg" ? "A+" : "A"}
          </button>
          {voiceRtEnabled && (
            <button
              onClick={() => setExpertVoiceMode((v) => !v)}
              className={`px-2 py-1 rounded border text-[11px] ${
                expertVoiceMode
                  ? "bg-purple-600 text-white border-purple-400 font-bold"
                  : "bg-slate-900 border-purple-800 text-purple-300"
              }`}
              title="Toggle Expert Voice Mode (Audio Only vs Audio + Text)"
            >
              {expertVoiceMode ? "Expert Voice" : "Voice+Text"}
            </button>
          )}
        </div>

        {/* Time & Score */}
        {snapshot && (
          <div className="flex items-center gap-3">
            {(snapshot.separation_lost || snapshot.score.separation_lost_count > 0) && (
              <span
                className={`px-2 py-0.5 rounded font-bold flex items-center gap-1 ${
                  snapshot.separation_lost
                    ? "bg-red-600 text-white animate-pulse"
                    : "bg-red-950 text-red-300 border border-red-500/60"
                }`}
              >
                <AlertTriangle className="w-3 h-3" /> SEPARATION LOST ({snapshot.score.separation_lost_count})
              </span>
            )}
            {snapshot.conflicts.filter((c) => c.severity === "STCA" || c.severity === "VIOLATION").length > 0 && (
              <span className="px-2 py-0.5 rounded bg-red-600 text-white font-bold flex items-center gap-1 animate-pulse">
                <AlertTriangle className="w-3 h-3" />{" "}
                {snapshot.conflicts.filter((c) => c.severity === "STCA" || c.severity === "VIOLATION").length} STCA
              </span>
            )}
            {snapshot.conflicts.filter((c) => c.severity === "MTCD").length > 0 && (
              <span className="px-2 py-0.5 rounded bg-orange-500 text-slate-950 font-bold flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />{" "}
                {snapshot.conflicts.filter((c) => c.severity === "MTCD").length} MTCD
              </span>
            )}
            <div className="text-right">
              <span className="text-slate-400 mr-2">
                Eff: <b className="text-emerald-400">{snapshot.score.efficiency_vs_actual_pct.toFixed(0)}%</b>
              </span>
              <span className="text-sky-400 font-bold">
                Score: {snapshot.score.total_score}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() =>
                  postAction(`/api/sim/${sessionId}/control`, { paused: !snapshot.paused, player_id: playerId })
                }
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700"
              >
                {snapshot.paused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
              <button
                disabled={Boolean(snapshot.speed_locked)}
                onClick={() =>
                  postAction(`/api/sim/${sessionId}/control`, {
                    speed_multiplier:
                      snapshot.speed_multiplier === 1 ? 2 : snapshot.speed_multiplier === 2 ? 4 : 1,
                    player_id: playerId,
                  })
                }
                title={snapshot.speed_locked ? "Speed locked once session starts" : "Change simulation speed"}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 font-bold flex items-center gap-1"
              >
                <FastForward className="w-3 h-3" /> {snapshot.speed_multiplier}x{snapshot.speed_locked ? " 🔒" : ""}
              </button>
              <button
                onClick={() => setAudioEnabled((v) => !v)}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700"
              >
                {audioEnabled ? <Volume2 className="w-3.5 h-3.5 text-sky-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
              </button>
              <button
                onClick={() => setSetupOpen(true)}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700"
                title="Scenario Setup / Join Session"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main 3-Column ATC Workstation */}
      {airspace && snapshot && (
        <main
          className={`flex-1 grid grid-cols-12 overflow-hidden ${
            textSize === "lg" ? "text-sm" : textSize === "sm" ? "text-[11px]" : "text-xs"
          } ${contrastScheme === "high" ? "contrast-125" : contrastScheme === "low" ? "opacity-90" : ""}`}
        >
          {/* Left: Flight Strips + 3D Vertical Profile */}
          <aside className="col-span-3 bg-[#080d16] border-r border-slate-800 p-2 flex flex-col gap-2 overflow-hidden">
            <div className="flex-1 overflow-hidden">
              <FlightStrips
                aircraft={snapshot.aircraft}
                mySectorId={snapshot.my_sector_id || activeSector?.sector_id}
                abiMessages={snapshot.abi_messages || []}
                conflicts={snapshot.conflicts}
                selectedFlightId={selectedFlightId}
                ltcdFlightId={hoveredLtcdFlightId || ltcdFlightId}
                onSelectFlight={setSelectedFlightId}
                onToggleLtcd={(fid) => setLtcdFlightId((prev) => (prev === fid ? null : fid))}
                onHoverLtcd={setHoveredLtcdFlightId}
                onHoverAbi={setHoveredAbi}
                onFocusFlight={(ac) => {
                  setSelectedFlightId(ac.flight_id);
                  setFocusTrigger({ kind: "FLIGHT", lat: ac.lat, lon: ac.lon, ts: Date.now() });
                }}
                onAccept={(fid) => postAction(`/api/sim/${sessionId}/accept/${fid}`)}
                onHandoff={(fid) => postAction(`/api/sim/${sessionId}/handoff/${fid}`)}
                voiceRtEnabled={voiceRtEnabled}
                listeningFlightId={listeningFlightId}
                onPttClick={handlePttClick}
              />
            </div>
            {activeSector && (
              <div className="h-52 shrink-0">
                <VerticalProfile
                  sector={activeSector}
                  aircraft={snapshot.aircraft}
                  conflicts={snapshot.conflicts}
                  simTimeSec={snapshot.sim_time_sec}
                  selectedFlightId={selectedFlightId}
                  onSelectFlight={setSelectedFlightId}
                />
              </div>
            )}
          </aside>

          {/* Center: Radar Scope */}
          <section className="col-span-6 relative overflow-hidden">
            {snapshot.paused && !snapshot.session_started && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-2 rounded bg-sky-950/95 border border-sky-400 text-sky-100 text-xs shadow-lg flex flex-wrap items-center gap-2 max-w-[92%]">
                <span className="font-bold">
                  LOBBY &amp; HANDOVER (CODE: {sessionId})
                </span>
                <span className="text-[11px] text-sky-200">
                  Human: {(snapshot.sector_roster || []).filter((s) => s.owner_type === "HUMAN").length} • AI:{" "}
                  {(snapshot.sector_roster || []).filter((s) => s.owner_type === "AI").length}
                </span>
                {playerId && (
                  <button
                    onClick={() => {
                      const me = (snapshot.sector_roster || []).find((s) => s.player_id === playerId);
                      postAction(`/api/session/${sessionId}/ready`, {
                        player_id: playerId,
                        ready: !(me?.ready ?? false),
                      });
                    }}
                    className={`px-2 py-0.5 rounded font-bold ${
                      (snapshot.sector_roster || []).find((s) => s.player_id === playerId)?.ready
                        ? "bg-emerald-600 text-white"
                        : "bg-amber-500 text-slate-950"
                    }`}
                  >
                    {(snapshot.sector_roster || []).find((s) => s.player_id === playerId)?.ready
                      ? "READY ✓"
                      : "CLICK READY"}
                  </button>
                )}
                {(!snapshot.lead_player_id || snapshot.lead_player_id === playerId) && (
                  <button
                    disabled={(snapshot.sector_roster || []).some(
                      (s) => s.owner_type === "HUMAN" && !s.ready
                    )}
                    onClick={() =>
                      postAction(`/api/sim/${sessionId}/control`, { paused: false, player_id: playerId })
                    }
                    className="px-2.5 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold"
                  >
                    START SESSION
                  </button>
                )}
              </div>
            )}
            {pttToast && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded bg-purple-950/90 border border-purple-400 text-purple-100 text-xs font-bold shadow-lg">
                {pttToast}
              </div>
            )}
            {pttFallbackFid && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!pttText.trim()) return;
                  dispatchVoiceTranscript(pttFallbackFid, pttText.trim());
                  setPttText("");
                  setPttFallbackFid(null);
                }}
                className="absolute top-12 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 bg-[#0b111b]/95 border border-purple-500 rounded px-3 py-1.5 shadow-xl text-xs"
              >
                <span className="text-purple-300 font-bold">
                  PTT ({snapshot.aircraft.find((a) => a.flight_id === pttFallbackFid)?.callsign}):
                </span>
                <input
                  autoFocus
                  type="text"
                  value={pttText}
                  onChange={(e) => setPttText(e.target.value)}
                  placeholder='e.g. "climb 340", "hdg 270", "dct LAM", "negative"'
                  className="w-72 bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100"
                />
                <button
                  type="submit"
                  className="px-2 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold"
                >
                  SEND
                </button>
                <button
                  type="button"
                  onClick={() => setPttFallbackFid(null)}
                  className="px-1.5 py-1 text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              </form>
            )}
            <RadarScope
              airspace={airspace}
              aircraft={snapshot.aircraft}
              conflicts={snapshot.conflicts}
              weatherCells={snapshot.weather_cells}
              simTimeSec={snapshot.sim_time_sec}
              selectedFlightId={selectedFlightId}
              ltcdFlightId={hoveredLtcdFlightId || ltcdFlightId}
              hoveredRequest={hoveredRequest}
              hoveredAbi={hoveredAbi}
              whatIfClearance={whatIfClearance}
              focusTrigger={focusTrigger}
              onSelectFlight={setSelectedFlightId}
              onSelectFix={(ident) => setPrefillFix(ident)}
              ptlMinutes={ptlMinutes}
              showHalos={showHalos}
              showFixes={showFixes}
              showAirways={showAirways}
              altFilterEnabled={altFilterEnabled}
              qdmMode={qdmMode}
              contrastScheme={contrastScheme}
              textSize={textSize}
            />
          </section>

          {/* Right: Docked FPL Pane + CPDLC / Voice Comms Console */}
          <aside className="col-span-3 bg-[#080d16] border-l border-slate-800 p-2 flex flex-col gap-2 overflow-hidden">
            <FplPane aircraft={selectedAc} />
            <div className="flex-1 overflow-hidden">
              <CommsConsole
              selectedAc={selectedAc}
              simTimeSec={snapshot.sim_time_sec}
              voiceBusyUntil={snapshot.voice_busy_until}
              pendingUplinks={snapshot.pending_uplinks}
              readbackQueue={snapshot.readback_queue}
              pilotRequests={snapshot.pilot_requests}
              exitProposals={snapshot.exit_proposals || []}
              commsLog={snapshot.comms_log}
              prefillFix={prefillFix}
              onIssueClearance={(payload: {
                flight_id: string;
                channel: CommChannel;
                heading_deg?: number;
                direct_fix?: string;
                target_fl?: number;
                target_ias?: number;
                hold_fix?: string;
              }) => postAction(`/api/sim/${sessionId}/clearance`, payload)}
              onCorrectReadback={(rbId) =>
                postAction(`/api/sim/${sessionId}/readback/${rbId}/correct`)
              }
              onResolveRequest={(reqId, approve) => {
                setHoveredRequest(null);
                postAction(`/api/sim/${sessionId}/request/${reqId}`, { approve });
              }}
              onResolveProposal={(propId, accept) =>
                postAction(`/api/sim/${sessionId}/proposal/${propId}`, { accept })
              }
              onHoverRequest={setHoveredRequest}
              onWhatIfChange={setWhatIfClearance}
              expertVoiceMode={voiceRtEnabled && expertVoiceMode}
            />
            </div>
          </aside>
        </main>
      )}
    </div>
  );
}

export default App;
