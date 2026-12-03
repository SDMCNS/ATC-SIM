import React from "react";
import { AlertTriangle, ArrowRight, Check, Crosshair, LocateFixed, Mic, Send } from "lucide-react";
import { ABIMessage, ConflictAlert, SimAircraft } from "../types";

interface Props {
  aircraft: SimAircraft[];
  mySectorId?: string | null;
  abiMessages?: ABIMessage[];
  conflicts: ConflictAlert[];
  selectedFlightId: string | null;
  ltcdFlightId?: string | null;
  onSelectFlight: (fid: string) => void;
  onToggleLtcd?: (fid: string) => void;
  onHoverLtcd?: (fid: string | null) => void;
  onHoverAbi?: (abi: ABIMessage | null) => void;
  onFocusFlight?: (ac: SimAircraft) => void;
  onAccept: (fid: string) => void;
  onHandoff: (fid: string) => void;
  voiceRtEnabled?: boolean;
  listeningFlightId?: string | null;
  onPttClick?: (fid: string) => void;
}

export const FlightStrips: React.FC<Props> = ({
  aircraft,
  mySectorId,
  abiMessages = [],
  conflicts,
  selectedFlightId,
  ltcdFlightId,
  onSelectFlight,
  onToggleLtcd,
  onHoverLtcd,
  onHoverAbi,
  onFocusFlight,
  onAccept,
  onHandoff,
  voiceRtEnabled,
  listeningFlightId,
  onPttClick,
}) => {
  const sectorAircraft = mySectorId
    ? aircraft.filter((a) => !a.controller_sector_id || a.controller_sector_id === mySectorId)
    : aircraft;
  const inbound = sectorAircraft.filter((a) => a.control_state === "INBOUND");
  const controlled = sectorAircraft.filter((a) => a.control_state === "CONTROLLED");
  const outbound = sectorAircraft.filter((a) => a.control_state === "OUTBOUND");

  const conflictMap = new Map<string, { severity: string; other: string; timeSec: number }>();
  for (const c of conflicts) {
    const rank = (s: string) => (s === "VIOLATION" ? 3 : s === "STCA" ? 2 : 1);
    const update = (fid: string, otherCs: string) => {
      const prev = conflictMap.get(fid);
      if (!prev || rank(c.severity) > rank(prev.severity) || c.time_to_cpa_sec < prev.timeSec) {
        conflictMap.set(fid, { severity: c.severity, other: otherCs, timeSec: c.time_to_cpa_sec });
      }
    };
    update(c.flight_a, c.callsign_b);
    update(c.flight_b, c.callsign_a);
  }

  const renderStrip = (ac: SimAircraft) => {
    const isSel = ac.flight_id === selectedFlightId;
    const conf = conflictMap.get(ac.flight_id);
    const isStca = conf && (conf.severity === "STCA" || conf.severity === "VIOLATION");
    const isMtcd = conf && conf.severity === "MTCD";
    const modeBadge =
      ac.entry_mode === "VERTICAL"
        ? "VERT"
        : ac.entry_mode === "BOTH"
        ? "3D"
        : "HORZ";

    const fmtCpa = (s: number) => `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;

    const isAttn = ac.handover_status === "ATTENTION" && ac.control_state === "CONTROLLED";
    const isOnCourse = ac.handover_status === "ON_COURSE" && ac.control_state === "CONTROLLED";

    return (
      <div
        key={ac.flight_id}
        onClick={() => onSelectFlight(ac.flight_id)}
        className={`p-2 rounded border text-xs cursor-pointer transition ${
          isStca
            ? "bg-red-950/60 border-red-500"
            : isMtcd
            ? "bg-orange-950/50 border-orange-500"
            : isSel
            ? "bg-sky-950/70 border-sky-400"
            : isAttn
            ? "bg-fuchsia-950/40 border-fuchsia-500/70"
            : isOnCourse
            ? "bg-emerald-950/25 border-emerald-700/60"
            : "bg-[#0d1522] border-slate-800 hover:border-slate-600"
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-bold text-slate-100">{ac.callsign}</span>
            <span className="text-[10px] px-1 rounded bg-slate-800 text-slate-300">
              {ac.ac_type}
            </span>
            {isAttn && (
              <span className="text-[9px] px-1 rounded bg-fuchsia-600 text-white font-bold">
                ATTN
              </span>
            )}
            {isOnCourse && (
              <span className="text-[9px] px-1 rounded bg-emerald-800 text-emerald-200 font-bold">
                ON CRS
              </span>
            )}
            {!ac.cpdlc_equipped && (
              <span className="text-[10px] px-1 rounded bg-amber-900/60 text-amber-300">
                VOICE
              </span>
            )}
            {ac.gnss_failure && (
              <span className="text-[9px] px-1 rounded bg-red-900/80 text-red-200 border border-red-700 font-bold">
                GNSS FAIL
              </span>
            )}
            {conf && (
              <span
                className={`text-[10px] px-1 rounded font-bold flex items-center gap-0.5 ${
                  isStca ? "bg-red-600 text-white" : "bg-orange-500 text-slate-950"
                }`}
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                {conf.severity} {fmtCpa(conf.timeSec)} w/ {conf.other}
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-400">{modeBadge}</span>
        </div>

        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-300">
          <span>
            FL{Math.round(ac.fl)} → {ac.cleared_fl}
          </span>
          <span className="text-slate-400">
            {ac.entry_fix} <ArrowRight className="inline w-3 h-3" /> {ac.exit_fix} (FL{ac.exit_fl})
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-1">
          <span className="text-[10px] text-slate-500">
            {ac.handoff_type === "INTERNAL" ? "INT" : "FIR"} → {ac.to_sector}
          </span>

          <div className="flex items-center gap-1">
            {onFocusFlight && ac.control_state !== "EXITED" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onFocusFlight(ac);
                }}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] flex items-center gap-0.5"
                title="Focus & Zoom to Flight (40 NM radius)"
              >
                <LocateFixed className="w-2.5 h-2.5" /> Focus
              </button>
            )}

            {onToggleLtcd && ac.control_state !== "EXITED" && (
              <button
                onMouseEnter={() => onHoverLtcd?.(ac.flight_id)}
                onMouseLeave={() => onHoverLtcd?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLtcd(ac.flight_id);
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 ${
                  ltcdFlightId === ac.flight_id
                    ? "bg-yellow-400 text-slate-950"
                    : "bg-slate-800 hover:bg-slate-700 text-yellow-300"
                }`}
                title="Hover or click for Long-Term Conflict Detection (15m trajectory & crossing traffic)"
              >
                <Crosshair className="w-2.5 h-2.5" /> LTCD
              </button>
            )}

            {voiceRtEnabled && onPttClick && ac.control_state !== "EXITED" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onPttClick(ac.flight_id);
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-0.5 ${
                  listeningFlightId === ac.flight_id
                    ? "bg-red-500 text-white animate-pulse"
                    : "bg-purple-900/70 hover:bg-purple-700 text-purple-200"
                }`}
                title={
                  listeningFlightId === ac.flight_id
                    ? "Click to stop recording & send"
                    : "Push-To-Talk (Speak Voice Clearance)"
                }
              >
                <Mic className="w-2.5 h-2.5" />
                {listeningFlightId === ac.flight_id ? "STOP" : "PTT"}
              </button>
            )}

            {ac.control_state === "INBOUND" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onAccept(ac.flight_id);
                }}
                className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] flex items-center gap-1"
              >
                <Check className="w-3 h-3" /> ACCEPT
              </button>
            )}

            {ac.control_state === "CONTROLLED" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onHandoff(ac.flight_id);
                }}
                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] flex items-center gap-1"
              >
                <Send className="w-3 h-3" /> HANDOFF
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3 h-full overflow-y-auto pr-1">
      {abiMessages.length > 0 && (
        <div>
          <div className="text-[11px] font-bold text-indigo-400 uppercase tracking-wider mb-1.5">
            ABI Boundary Notices ({abiMessages.length})
          </div>
          <div className="flex flex-col gap-1">
            {abiMessages.map((abi) => (
              <div
                key={abi.abi_id}
                onMouseEnter={() => onHoverAbi?.(abi)}
                onMouseLeave={() => onHoverAbi?.(null)}
                className="p-1.5 rounded border border-indigo-500/40 bg-indigo-950/30 hover:bg-indigo-950/60 text-[10px] cursor-pointer"
              >
                <div className="flex justify-between font-bold text-indigo-200">
                  <span>
                    {abi.callsign} ({abi.ac_type})
                  </span>
                  <span>ETA {Math.max(0, Math.round(abi.eta_sec / 60))}m</span>
                </div>
                <div className="text-slate-400">
                  From {abi.from_sector} • COPN {abi.copn_fix} FL{abi.expected_fl} → {abi.exit_fix}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="text-[11px] font-bold text-amber-400 uppercase tracking-wider mb-1.5">
          Inbound ({inbound.length})
        </div>
        <div className="flex flex-col gap-1.5">
          {inbound.length === 0 ? (
            <div className="text-[11px] text-slate-600 italic">No inbound flights</div>
          ) : (
            inbound.map(renderStrip)
          )}
        </div>
      </div>

      <div>
        <div className="text-[11px] font-bold text-cyan-400 uppercase tracking-wider mb-1.5">
          Under Control ({controlled.length})
        </div>
        <div className="flex flex-col gap-1.5">
          {controlled.length === 0 ? (
            <div className="text-[11px] text-slate-600 italic">No assumed flights</div>
          ) : (
            controlled.map(renderStrip)
          )}
        </div>
      </div>

      {outbound.length > 0 && (
        <div>
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
            Outbound ({outbound.length})
          </div>
          <div className="flex flex-col gap-1.5">{outbound.map(renderStrip)}</div>
        </div>
      )}
    </div>
  );
};
