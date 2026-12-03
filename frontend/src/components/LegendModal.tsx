import React from "react";
import { BookOpen, X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

export const LegendModal: React.FC<Props> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#0b111b] border border-slate-700 rounded-lg max-w-2xl w-full p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-sky-400" />
            <h2 className="text-base font-bold text-sky-400 tracking-wide">
              RADAR LEGEND &amp; INDICATORS
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Aircraft States & Alerts */}
          <div className="bg-[#060a10] border border-slate-800 rounded p-3">
            <h3 className="text-[11px] font-bold text-slate-300 uppercase mb-2">
              Aircraft Colors &amp; Alerts
            </h3>
            <ul className="space-y-2">
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-[#f59e0b] inline-block shrink-0" />
                <span>
                  <b className="text-amber-400">Amber — INBOUND</b>: Approaching your 3D sector; click <b>ACCEPT</b>.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-[#22d3ee] inline-block shrink-0" />
                <span>
                  <b className="text-cyan-400">Cyan — CONTROLLED</b>: Under your control.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-[#64748b] inline-block shrink-0" />
                <span>
                  <b className="text-slate-400">Slate — OUTBOUND</b>: Handed off to next sector/FIR.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-[#fb923c] inline-block shrink-0" />
                <span>
                  <b className="text-orange-400">Orange — MTCD</b>: Medium-term conflict (2–6 min).
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-[#ef4444] inline-block shrink-0" />
                <span>
                  <b className="text-red-400">Red — STCA / Violation</b>: Urgent conflict (&lt;2 min) or Loss of Separation.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 border-2 border-white inline-block shrink-0" />
                <span>
                  <b className="text-white">White Outline</b>: Currently selected aircraft.
                </span>
              </li>
            </ul>
          </div>

          {/* Data Block & Vectors */}
          <div className="bg-[#060a10] border border-slate-800 rounded p-3">
            <h3 className="text-[11px] font-bold text-slate-300 uppercase mb-2">
              Data Block &amp; Radar Tools
            </h3>
            <div className="bg-[#0b111b] border border-slate-800 rounded p-2 font-mono text-[11px] mb-2">
              <div className="text-cyan-400 font-bold">BAW412 A320 [V]</div>
              <div className="text-slate-200">320↑340 N45</div>
              <div className="text-slate-400">→LAM (340)</div>
            </div>
            <ul className="space-y-1.5 text-slate-300">
              <li>
                <b>◆ (Yellow Diamond)</b>: CPDLC equipped (top line of label).
              </li>
              <li>
                <b>● (Red Dot)</b>: RVSM incapable — requires 2,000 ft separation.
              </li>
              <li>
                <b>Dull Red Label Border</b>: GNSS/FMS failure — vector via HDG only.
              </li>
              <li>
                <b>[V]</b>: Voice-only aircraft (not CPDLC equipped).
              </li>
              <li>
                <b>320↑340</b>: Current FL, trend (<b>↑</b> climb, <b>↓</b> descend, <b>=</b> level), cleared FL.
              </li>
              <li>
                <b>N45</b>: Groundspeed in tens of knots (~450 kt).
              </li>
              <li>
                <b>PTL</b>: Predicted Track Line (1, 2, or 5 min ahead).
              </li>
              <li>
                <b>Halos</b>: Separation ring (5 NM en-route / 3 NM TMA).
              </li>
              <li>
                <b>QDM</b>: Yellow dashed ruler (Shift+Drag or QDM button) for bearing/NM/ETA.
              </li>
            </ul>
          </div>

          {/* Airspace & Weather */}
          <div className="bg-[#060a10] border border-slate-800 rounded p-3">
            <h3 className="text-[11px] font-bold text-slate-300 uppercase mb-2">
              Airspace &amp; Weather Layers
            </h3>
            <ul className="space-y-2 text-slate-300">
              <li className="flex items-center gap-2.5">
                <span className="w-4 h-3 border-2 border-[#0ea5e9] bg-sky-500/10 inline-block shrink-0" />
                <span>
                  <b className="text-sky-400">Active 3D Sector / TMA</b>: Your horizontal &amp; FL responsibility.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-4 h-3 border border-slate-700 border-dashed inline-block shrink-0" />
                <span>
                  <b>Adjacent Sectors / FIR</b>: Internal &amp; external handoff boundaries.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-4 h-3 border border-red-500 bg-red-500/20 inline-block shrink-0" />
                <span>
                  <b className="text-red-400">Segregated Area (SUA)</b>: Active Danger Area — entry is a violation.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-3 h-3 rounded-full bg-amber-500/50 border border-amber-400 inline-block shrink-0" />
                <span>
                  <b className="text-amber-300">Convective Cell (WX)</b>: Moving storm cell + top FL.
                </span>
              </li>
            </ul>
          </div>

          {/* Hover Path Preview */}
          <div className="bg-[#060a10] border border-slate-800 rounded p-3">
            <h3 className="text-[11px] font-bold text-slate-300 uppercase mb-2">
              Mouse-Over Path &amp; Conflict Preview
            </h3>
            <ul className="space-y-2 text-slate-300">
              <li className="flex items-center gap-2.5">
                <span className="w-5 border-t-2 border-dashed border-violet-400 inline-block shrink-0" />
                <span>
                  <b className="text-violet-300">Filed / Planned Path</b>: Original flight plan route.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="w-5 border-t-2 border-emerald-400 inline-block shrink-0" />
                <span>
                  <b className="text-emerald-300">Approved / Active Path</b>: Current cleared heading or DCT route.
                </span>
              </li>
              <li className="flex items-center gap-2.5">
                <span className="text-red-400 font-bold shrink-0">✕</span>
                <span>
                  <b className="text-red-400">Predicted Conflict / SUA</b>: Projected loss of separation with another aircraft or segregated area along the approved path.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
