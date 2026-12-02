import React from "react";
import { ConflictAlert, Sector3D, SimAircraft } from "../types";

interface Props {
  sector: Sector3D;
  aircraft: SimAircraft[];
  conflicts: ConflictAlert[];
  simTimeSec: number;
  selectedFlightId: string | null;
  onSelectFlight: (fid: string) => void;
}

export const VerticalProfile: React.FC<Props> = ({
  sector,
  aircraft,
  conflicts,
  simTimeSec,
  selectedFlightId,
  onSelectFlight,
}) => {
  const minDisplay = Math.max(0, sector.min_fl - 60);
  const maxDisplay = Math.min(660, sector.max_fl + 60);
  const span = Math.max(100, maxDisplay - minDisplay);

  const toPct = (fl: number) =>
    Math.max(2, Math.min(98, ((maxDisplay - fl) / span) * 100));

  const bandTop = toPct(sector.max_fl);
  const bandBot = toPct(sector.min_fl);

  const active = aircraft.filter((a) => {
    if (a.control_state !== "EXITED") return true;
    return simTimeSec - (a.exit_time_sec ?? simTimeSec) <= 60.0;
  });
  const conflictMap = new Map<string, { severity: string; other: string; timeSec: number }>();
  for (const c of conflicts) {
    const rank = (s: string) => (s === "VIOLATION" ? 3 : s === "STCA" ? 2 : 1);
    const upd = (fid: string, other: string) => {
      const prev = conflictMap.get(fid);
      if (!prev || rank(c.severity) > rank(prev.severity)) {
        conflictMap.set(fid, { severity: c.severity, other, timeSec: c.time_to_cpa_sec });
      }
    };
    upd(c.flight_a, c.callsign_b);
    upd(c.flight_b, c.callsign_a);
  }

  return (
    <div className="bg-[#0b111b] border border-slate-800 rounded p-2 flex flex-col h-full">
      <div className="text-[11px] font-bold text-sky-400 uppercase tracking-wider mb-1 flex justify-between">
        <span>3D Vertical Profile</span>
        <span className="text-slate-400">
          FL{sector.min_fl}–{sector.max_fl}
        </span>
      </div>

      <div className="relative flex-1 bg-[#060a10] border border-slate-800/80 rounded overflow-hidden min-h-[180px]">
        {/* Active Sector FL Band */}
        <div
          className="absolute left-0 right-0 bg-sky-500/10 border-y border-sky-500/40"
          style={{ top: `${bandTop}%`, height: `${bandBot - bandTop}%` }}
        />

        {/* FL Grid lines */}
        {[100, 200, 245, 300, 345, 400, 450].map((fl) => {
          if (fl < minDisplay || fl > maxDisplay) return null;
          const top = toPct(fl);
          return (
            <div
              key={fl}
              className="absolute left-0 right-0 border-t border-slate-800/60 flex items-center"
              style={{ top: `${top}%` }}
            >
              <span className="text-[9px] text-slate-600 px-1 bg-[#060a10]">
                {fl}
              </span>
            </div>
          );
        })}

        {/* Aircraft markers */}
        {active.map((ac, idx) => {
          const top = toPct(ac.fl);
          const leftPct = 18 + ((idx * 23) % 68);
          const isSel = ac.flight_id === selectedFlightId;
          const conf = conflictMap.get(ac.flight_id);
          const isStca = conf && (conf.severity === "STCA" || conf.severity === "VIOLATION");
          const isMtcd = conf && conf.severity === "MTCD";
          const arrow = ac.vs_fpm > 150 ? "↑" : ac.vs_fpm < -150 ? "↓" : "";
          return (
            <button
              key={ac.flight_id}
              onClick={() => onSelectFlight(ac.flight_id)}
              title={
                conf
                  ? `${ac.callsign} ${conf.severity} w/ ${conf.other} in ${Math.round(conf.timeSec)}s`
                  : `${ac.callsign} FL${Math.round(ac.fl)} -> FL${ac.cleared_fl}`
              }
              className={`absolute -translate-y-1/2 px-1.5 py-0.5 rounded text-[9px] font-bold border transition ${
                isStca
                  ? "bg-red-950/95 text-red-200 border-red-500 z-30 animate-pulse"
                  : isMtcd
                  ? "bg-orange-950/95 text-orange-200 border-orange-500 z-20"
                  : isSel
                  ? "bg-sky-500 text-slate-950 border-white z-20"
                  : ac.control_state === "INBOUND"
                  ? "bg-amber-950/90 text-amber-300 border-amber-500/60"
                  : "bg-slate-900/90 text-cyan-300 border-cyan-500/40"
              }`}
              style={{
                top: `${top}%`,
                left: `${leftPct}%`,
                opacity:
                  ac.control_state === "EXITED"
                    ? Math.max(0.08, 1 - (simTimeSec - (ac.exit_time_sec ?? simTimeSec)) / 60)
                    : 1,
              }}
            >
              {conf ? "⚠ " : ""}
              {ac.callsign} {Math.round(ac.fl)}
              {arrow}
            </button>
          );
        })}
      </div>
    </div>
  );
};
