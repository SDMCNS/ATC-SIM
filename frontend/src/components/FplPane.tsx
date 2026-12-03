import React from "react";
import { FileText } from "lucide-react";
import { SimAircraft } from "../types";

interface Props {
  aircraft: SimAircraft | null;
}

export const FplPane: React.FC<Props> = ({ aircraft }) => {
  if (!aircraft || !aircraft.fpl) {
    return (
      <div className="bg-[#0b111b] border border-slate-800 rounded p-2.5 text-[11px] text-slate-500">
        <div className="flex items-center gap-1.5 font-bold text-sky-400 uppercase mb-1">
          <FileText className="w-3.5 h-3.5" /> ICAO Flight Plan (FPL)
        </div>
        Select an aircraft to inspect its live FPL (COPN, COPX, RFL, CFL, Equipage).
      </div>
    );
  }

  const fpl = aircraft.fpl;

  return (
    <div className="bg-[#0b111b] border border-slate-800 rounded p-2 text-[11px]">
      <div className="flex items-center justify-between border-b border-slate-800 pb-1 mb-1.5">
        <div className="flex items-center gap-1.5 font-bold text-sky-400">
          <FileText className="w-3.5 h-3.5" />
          <span>FPL // {fpl.callsign}</span>
          <span className="text-slate-400 font-normal">
            ({fpl.ac_type}/{fpl.wake_category})
          </span>
        </div>
        <span className="text-[10px] text-slate-300 font-bold">
          {fpl.adep} → {fpl.ades}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mb-1.5 text-[10px]">
        <span className="font-mono text-sky-300">{fpl.equipage}</span>
        <span
          className={`px-1 rounded font-bold ${
            fpl.rvsm_capable
              ? "bg-emerald-950 text-emerald-300"
              : "bg-red-950 text-red-300"
          }`}
        >
          {fpl.rvsm_capable ? "RVSM" : "NON-RVSM"}
        </span>
        <span
          className={`px-1 rounded font-bold ${
            fpl.cpdlc_capable
              ? "bg-sky-950 text-sky-300"
              : "bg-amber-950 text-amber-300"
          }`}
        >
          {fpl.cpdlc_capable ? "CPDLC" : "VOICE"}
        </span>
      </div>

      <table className="w-full text-[10px] text-left bg-[#060a10] border border-slate-800/80 rounded overflow-hidden">
        <thead className="bg-slate-900/90 text-slate-400">
          <tr>
            <th className="px-1.5 py-1">Item</th>
            <th className="px-1.5 py-1">Planned</th>
            <th className="px-1.5 py-1">Assigned</th>
            <th className="px-1.5 py-1">Actual</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/60">
          <tr>
            <td className="px-1.5 py-0.5 text-slate-400">COPN</td>
            <td className="px-1.5 py-0.5 text-violet-300">
              {fpl.copn_planned}@{fpl.copn_fl_planned}
            </td>
            <td className="px-1.5 py-0.5 text-slate-600">—</td>
            <td className="px-1.5 py-0.5 text-cyan-300">
              {fpl.copn_actual ? `${fpl.copn_actual}@${fpl.copn_fl_actual}` : "Pending"}
            </td>
          </tr>
          <tr>
            <td className="px-1.5 py-0.5 text-slate-400">FL</td>
            <td className="px-1.5 py-0.5 text-violet-300">
              {fpl.planned_fl} (RFL {fpl.rfl})
            </td>
            <td className="px-1.5 py-0.5 text-emerald-300 font-bold">
              CFL {fpl.assigned_fl}
            </td>
            <td className="px-1.5 py-0.5 text-cyan-300 font-bold">
              FL{fpl.actual_fl}
            </td>
          </tr>
          <tr>
            <td className="px-1.5 py-0.5 text-slate-400">COPX</td>
            <td className="px-1.5 py-0.5 text-violet-300">
              {fpl.copx_planned}@{fpl.planned_exit_fl}
            </td>
            <td className="px-1.5 py-0.5 text-emerald-300">
              {aircraft.cleared_direct_fix || fpl.copx_planned}
            </td>
            <td className="px-1.5 py-0.5 text-cyan-300">
              {fpl.copx_actual ? `${fpl.copx_actual}@${fpl.copx_fl_actual}` : "Active"}
            </td>
          </tr>
          <tr>
            <td className="px-1.5 py-0.5 text-slate-400">GS</td>
            <td className="px-1.5 py-0.5 text-violet-300">
              {fpl.planned_gs_kts ?? Math.round(aircraft.tas_kts)}kt
            </td>
            <td className="px-1.5 py-0.5 text-emerald-300 font-bold">
              {fpl.assigned_gs_label ?? "STD"}
            </td>
            <td className="px-1.5 py-0.5 text-cyan-300 font-bold">
              {fpl.actual_gs_kts ?? Math.round(aircraft.gs_kts)}kt
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
};
