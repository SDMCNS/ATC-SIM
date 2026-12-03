import React, { useEffect, useState } from "react";
import { AlertTriangle, Radio, Send } from "lucide-react";
import {
  CommChannel,
  ExitProposal,
  PendingUplink,
  PilotRequest,
  ReadbackEvent,
  SimAircraft,
  WhatIfClearance,
} from "../types";

interface Props {
  selectedAc: SimAircraft | null;
  simTimeSec: number;
  voiceBusyUntil: number;
  pendingUplinks: PendingUplink[];
  readbackQueue: ReadbackEvent[];
  pilotRequests: PilotRequest[];
  exitProposals?: ExitProposal[];
  commsLog: string[];
  prefillFix?: string | null;
  onIssueClearance: (payload: {
    flight_id: string;
    channel: CommChannel;
    heading_deg?: number;
    direct_fix?: string;
    target_fl?: number;
    target_ias?: number;
    hold_fix?: string;
    resume_nav?: boolean;
  }) => void;
  onCorrectReadback: (readbackId: string) => void;
  onResolveRequest: (requestId: string, approve: boolean) => void;
  onResolveProposal?: (proposalId: string, accept: boolean) => void;
  onHoverRequest?: (req: PilotRequest | null) => void;
  onWhatIfChange?: (w: WhatIfClearance | null) => void;
  expertVoiceMode?: boolean;
}

export const CommsConsole: React.FC<Props> = ({
  selectedAc,
  simTimeSec,
  voiceBusyUntil,
  pendingUplinks,
  readbackQueue,
  pilotRequests,
  exitProposals = [],
  commsLog,
  prefillFix,
  onIssueClearance,
  onCorrectReadback,
  onResolveRequest,
  onResolveProposal,
  onHoverRequest,
  onWhatIfChange,
  expertVoiceMode = false,
}) => {
  const [channel, setChannel] = useState<CommChannel>("CPDLC");
  const [directFix, setDirectFix] = useState("");
  const [heading, setHeading] = useState("");
  const [targetFl, setTargetFl] = useState("");
  const [targetIas, setTargetIas] = useState("");

  useEffect(() => {
    if (prefillFix) setDirectFix(prefillFix);
  }, [prefillFix]);

  useEffect(() => {
    if (selectedAc && !selectedAc.cpdlc_equipped) {
      setChannel("VOICE");
    }
  }, [selectedAc?.flight_id]);

  useEffect(() => {
    if (!onWhatIfChange) return;
    if (!selectedAc || (!directFix.trim() && !heading.trim() && !targetFl.trim())) {
      onWhatIfChange(null);
      return;
    }
    onWhatIfChange({
      flight_id: selectedAc.flight_id,
      direct_fix: directFix.trim() ? directFix.trim().toUpperCase() : undefined,
      heading_deg: heading.trim() ? Number(heading) : undefined,
      target_fl: targetFl.trim() ? Number(targetFl) : undefined,
    });
  }, [selectedAc?.flight_id, directFix, heading, targetFl]);

  const voiceBusy = simTimeSec < voiceBusyUntil;

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAc) return;
    const payload: Parameters<Props["onIssueClearance"]>[0] = {
      flight_id: selectedAc.flight_id,
      channel,
    };
    if (directFix.trim()) payload.direct_fix = directFix.trim().toUpperCase();
    if (heading.trim()) payload.heading_deg = Number(heading);
    if (targetFl.trim()) payload.target_fl = Number(targetFl);
    if (targetIas.trim()) payload.target_ias = Number(targetIas);

    if (
      !payload.direct_fix &&
      payload.heading_deg === undefined &&
      payload.target_fl === undefined &&
      payload.target_ias === undefined
    ) {
      return;
    }

    onIssueClearance(payload);
    setDirectFix("");
    setHeading("");
    setTargetFl("");
    setTargetIas("");
  };

  return (
    <div className="flex flex-col gap-2.5 h-full overflow-hidden">
      {/* Readback Verification Alerts */}
      {readbackQueue.length > 0 && (
        <div className="bg-red-950/70 border border-red-500 rounded p-2 animate-pulse">
          <div className="text-[11px] font-bold text-red-300 flex items-center gap-1 mb-1">
            <AlertTriangle className="w-3.5 h-3.5" /> READBACK VERIFY!
          </div>
          {readbackQueue.map((rb) => {
            const rem = Math.max(0, Math.round(rb.expires_at - simTimeSec));
            return (
              <div
                key={rb.readback_id}
                className="text-[11px] bg-black/40 p-1.5 rounded border border-red-500/40 mb-1"
              >
                <div className="font-bold text-white">{rb.callsign}</div>
                {expertVoiceMode ? (
                  <div className="text-amber-300 italic">
                    Audio-only readback ({rem}s) — listen &amp; correct if wrong
                  </div>
                ) : (
                  <>
                    <div className="text-slate-300">Cleared: {rb.intended_summary}</div>
                    <div className="text-amber-300 font-bold">
                      Readback: "{rb.spoken_summary}" ({rem}s)
                    </div>
                  </>
                )}
                <button
                  onClick={() => onCorrectReadback(rb.readback_id)}
                  className="mt-1 w-full py-1 rounded bg-red-500 hover:bg-red-400 text-slate-950 font-bold text-[10px]"
                >
                  CORRECT READBACK!
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* External FIR Exit Proposals */}
      {exitProposals.length > 0 && (
        <div className="bg-indigo-950/50 border border-indigo-500/60 rounded p-2">
          <div className="text-[10px] font-bold text-indigo-300 uppercase mb-1">
            External FIR Exit Proposals ({exitProposals.length})
          </div>
          {exitProposals.map((p) => (
            <div key={p.proposal_id} className="text-[11px] flex items-center justify-between gap-2 mb-1">
              <span>
                <b>{p.callsign}</b>: {p.old_exit_fix} → <b className="text-indigo-200">{p.new_exit_fix}</b>
              </span>
              <div className="flex gap-1">
                <button
                  onClick={() => onResolveProposal?.(p.proposal_id, true)}
                  className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold"
                >
                  ACCEPT (+50)
                </button>
                <button
                  onClick={() => onResolveProposal?.(p.proposal_id, false)}
                  className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-200 text-[10px]"
                >
                  DECLINE (-15)
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pilot Requests */}
      {pilotRequests.length > 0 && (
        <div className="bg-amber-950/40 border border-amber-500/50 rounded p-2">
          <div className="text-[10px] font-bold text-amber-300 uppercase mb-1">
            Pilot Requests ({pilotRequests.length})
          </div>
          {pilotRequests.map((req) => (
            <div
              key={req.request_id}
              onMouseEnter={() => onHoverRequest?.(req)}
              onMouseLeave={() => onHoverRequest?.(null)}
              className="text-[11px] flex items-center justify-between gap-2 mb-1 p-1 rounded hover:bg-amber-500/15 transition cursor-pointer"
            >
              <span>
                <b>{req.callsign}</b>: {req.summary}
              </span>
              <div className="flex gap-1">
                <button
                  onClick={() => onResolveRequest(req.request_id, true)}
                  className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold"
                >
                  APPR
                </button>
                <button
                  onClick={() => onResolveRequest(req.request_id, false)}
                  className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-200 text-[10px]"
                >
                  UNABLE
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Clearance Builder */}
      <form
        onSubmit={handleSend}
        className="bg-[#0b111b] border border-slate-800 rounded p-2.5 flex flex-col gap-2"
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-sky-400 uppercase">
            {selectedAc ? `Clearance: ${selectedAc.callsign}` : "Select an Aircraft"}
          </span>
          <div className="flex rounded overflow-hidden border border-slate-700 text-[10px] font-bold">
            <button
              type="button"
              disabled={selectedAc ? !selectedAc.cpdlc_equipped : false}
              onClick={() => setChannel("CPDLC")}
              className={`px-2 py-0.5 ${
                channel === "CPDLC"
                  ? "bg-sky-500 text-slate-950"
                  : "bg-slate-900 text-slate-400 disabled:opacity-30"
              }`}
            >
              CPDLC (-5)
            </button>
            <button
              type="button"
              onClick={() => setChannel("VOICE")}
              className={`px-2 py-0.5 flex items-center gap-1 ${
                channel === "VOICE"
                  ? "bg-amber-500 text-slate-950"
                  : "bg-slate-900 text-slate-400"
              }`}
            >
              <Radio className="w-2.5 h-2.5" /> VOICE (-15)
            </button>
          </div>
        </div>

        <div className="text-[10px] text-slate-400">
          {selectedAc?.gnss_failure ? (
            <span className="text-red-400 font-bold">
              GNSS/FMS FAILURE — Vector via HEADING only (unable DCT/waypoints)
            </span>
          ) : channel === "CPDLC" ? (
            "Clear, 15–60s lead time, low penalty"
          ) : voiceBusy ? (
            "VOICE CHANNEL BUSY..."
          ) : (
            "Fast 3s reaction, watch pilot readback!"
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <select
            disabled={Boolean(selectedAc?.gnss_failure)}
            value={directFix}
            onChange={(e) => setDirectFix(e.target.value)}
            className="bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100 disabled:opacity-40"
          >
            <option value="">DCT Fix (±25 NM)...</option>
            {(selectedAc?.dct_options || (selectedAc ? [selectedAc.exit_fix] : [])).map((fx) => (
              <option key={fx} value={fx}>
                {fx === selectedAc?.exit_fix ? `${fx} (EXIT)` : fx}
              </option>
            ))}
          </select>
          <input
            type="number"
            placeholder="HDG (0-359)"
            value={heading}
            onChange={(e) => setHeading(e.target.value)}
            className="bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100 placeholder:text-slate-600"
          />
          <input
            type="number"
            placeholder="FL (e.g. 340)"
            value={targetFl}
            onChange={(e) => setTargetFl(e.target.value)}
            className="bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100 placeholder:text-slate-600"
          />
          <input
            type="number"
            placeholder="IAS (kts)"
            value={targetIas}
            onChange={(e) => setTargetIas(e.target.value)}
            className="bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100 placeholder:text-slate-600"
          />
        </div>

        <div className="flex gap-1.5">
          {selectedAc && !selectedAc.gnss_failure && (
            <>
              <button
                type="button"
                onClick={() => setDirectFix(selectedAc.exit_fix)}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-cyan-300"
              >
                DCT {selectedAc.exit_fix}
              </button>
              <button
                type="button"
                disabled={channel === "VOICE" && voiceBusy}
                onClick={() => {
                  onIssueClearance({
                    flight_id: selectedAc.flight_id,
                    channel,
                    resume_nav: true,
                  });
                  setHeading("");
                  setDirectFix("");
                }}
                className="px-2 py-1 rounded bg-emerald-900/70 hover:bg-emerald-800 text-[10px] text-emerald-200 font-bold"
                title="Cancel heading vector and resume navigation to exit"
              >
                RESUME NAV
              </button>
            </>
          )}
          <button
            type="submit"
            disabled={!selectedAc || (channel === "VOICE" && voiceBusy)}
            className="flex-1 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-xs flex items-center justify-center gap-1"
          >
            <Send className="w-3 h-3" /> TRANSMIT
          </button>
        </div>
      </form>

      {/* Pending CPDLC Uplinks */}
      {pendingUplinks.length > 0 && (
        <div className="bg-[#0b111b] border border-slate-800 rounded p-2 max-h-24 overflow-y-auto">
          <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            Pending Uplinks ({pendingUplinks.length})
          </div>
          {pendingUplinks.map((u) => (
            <div key={u.uplink_id} className="text-[10px] text-sky-300 flex justify-between">
              <span>
                {u.callsign}: {u.summary}
              </span>
              <span className="text-slate-500">
                {Math.max(0, Math.round(u.execute_at - simTimeSec))}s
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Comms Log */}
      <div className="bg-[#060a10] border border-slate-800 rounded p-2 flex-1 overflow-y-auto min-h-[100px]">
        <div className="text-[10px] font-bold text-slate-500 uppercase mb-1 flex justify-between">
          <span>Comms Log</span>
          {expertVoiceMode && (
            <span className="text-purple-400">EXPERT (VOICE AUDIO ONLY)</span>
          )}
        </div>
        <div className="flex flex-col gap-0.5 text-[10px] font-mono">
          {[...commsLog]
            .reverse()
            .filter((line) => {
              if (!expertVoiceMode) return true;
              return !(
                line.includes("VOICE ->") ||
                line.includes("READBACK <-") ||
                line.includes("CORRECTION ->") ||
                line.includes("PILOT REQ <-")
              );
            })
            .map((line, i) => (
            <div
              key={i}
              className={
                line.includes("MISSED") || line.includes("LATE") || line.includes("UNABLE")
                  ? "text-red-400"
                  : line.includes("VERIFY")
                  ? "text-amber-300 font-bold"
                  : line.includes("CPDLC")
                  ? "text-sky-300"
                  : "text-slate-300"
              }
            >
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
