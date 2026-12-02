import React from "react";
import { FileText, X } from "lucide-react";
import { SimAircraft } from "../types";

interface Props {
  aircraft: SimAircraft | null;
  onClose: () => void;
}

export const FplModal: React.FC<Props> = ({ aircraft, onClose }) => {
  if (!aircraft || !aircraft.fpl) return null;
  const fpl = aircraft.fpl;

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#0b111b] border border-slate-700 rounded-lg max-w-2xl w-full p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-base font-bold text-sky-400 tracking-wide">
                ICAO FLIGHT PLAN // {fpl.callsign}
              </h2>
              <p className="text-[11px] text-slate-400">
                {fpl.adep} → {fpl.ades} • {fpl.ac_type}/{fpl.wake_category} • Reg {fpl.registration}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Aircraft & Equipage */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 bg-[#060a10] border border-slate-800 rounded p-3 text-xs mb-4">
          <div>
            <div className="text-[10px] text-slate-500 uppercase">Rules / Type</div>
            <div className="font-bold text-slate-200">
              {fpl.flight_rules} / {fpl.flight_type}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 uppercase">Operator</div>
            <div className="font-bold text-slate-200">{fpl.operator}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 uppercase">EOBT / ETA</div>
            <div className="font-bold text-slate-200">
              {fpl.eobt || "—"} / {fpl.eta || "—"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 uppercase">Wake Cat</div>
            <div className="font-bold text-slate-200">{fpl.wake_category}</div>
          </div>
          <div className="col-span-2 md:col-span-4 pt-1 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
            <span className="text-[10px] text-slate-400">Equipage:</span>
            <span className="font-mono text-sky-300 font-bold">{fpl.equipage}</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                fpl.rvsm_capable
                  ? "bg-emerald-950 text-emerald-300 border border-emerald-500/40"
                  : "bg-red-950 text-red-300 border border-red-500/40"
              }`}
            >
              {fpl.rvsm_capable ? "RVSM (1000ft)" : "NON-RVSM (2000ft)"}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                fpl.cpdlc_capable
                  ? "bg-sky-950 text-sky-300 border border-sky-500/40"
                  : "bg-amber-950 text-amber-300 border border-amber-500/40"
              }`}
            >
              {fpl.cpdlc_capable ? "CPDLC / ATN" : "VOICE ONLY"}
            </span>
          </div>
        </div>

        {/* Planned vs Actual Table */}
        <div className="bg-[#060a10] border border-slate-800 rounded overflow-hidden mb-4">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-900/90 text-[10px] text-slate-400 uppercase">
              <tr>
                <th className="px-3 py-2">Parameter</th>
                <th className="px-3 py-2">Planned (Filed)</th>
                <th className="px-3 py-2">Assigned / Cleared</th>
                <th className="px-3 py-2">Actual (Live)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              <tr>
                <td className="px-3 py-2 font-bold text-slate-300">COPN (Entry)</td>
                <td className="px-3 py-2 text-violet-300">
                  {fpl.copn_planned} @ FL{fpl.copn_fl_planned}
                </td>
                <td className="px-3 py-2 text-slate-500">—</td>
                <td className="px-3 py-2 text-cyan-300">
                  {fpl.copn_actual
                    ? `${fpl.copn_actual} @ FL${fpl.copn_fl_actual}`
                    : "Pending"}
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-bold text-slate-300">Flight Level</td>
                <td className="px-3 py-2 text-violet-300">
                  FL{fpl.planned_fl} (RFL {fpl.rfl})
                </td>
                <td className="px-3 py-2 text-emerald-300 font-bold">
                  CFL FL{fpl.assigned_fl}
                </td>
                <td className="px-3 py-2 text-cyan-300 font-bold">
                  FL{fpl.actual_fl}
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-bold text-slate-300">COPX (Exit)</td>
                <td className="px-3 py-2 text-violet-300">
                  {fpl.copx_planned} @ FL{fpl.planned_exit_fl}
                </td>
                <td className="px-3 py-2 text-emerald-300">
                  {aircraft.cleared_direct_fix || fpl.copx_planned}
                </td>
                <td className="px-3 py-2 text-cyan-300">
                  {fpl.copx_actual
                    ? `${fpl.copx_actual} @ FL${fpl.copx_fl_actual}`
                    : "In Sector"}
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-bold text-slate-300">Sector Dist</td>
                <td className="px-3 py-2 text-violet-300">
                  {aircraft.planned_sector_dist_nm.toFixed(1)} NM
                </td>
                <td className="px-3 py-2 text-slate-400">
                  Actual Par: {aircraft.actual_sector_dist_nm.toFixed(1)} NM
                </td>
                <td className="px-3 py-2 text-cyan-300">
                  {aircraft.distance_flown_nm.toFixed(1)} NM
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Route String */}
        <div className="bg-[#060a10] border border-slate-800 rounded p-3 text-xs">
          <div className="text-[10px] text-slate-500 uppercase mb-1">Filed Route</div>
          <div className="font-mono text-slate-200">{fpl.route_string}</div>
        </div>
      </div>
    </div>
  );
};
