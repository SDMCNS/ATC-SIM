import React from "react";
import { AlertOctagon, Award, RotateCcw } from "lucide-react";
import { ScoreBreakdown, SimAircraft } from "../types";

interface Props {
  gameOver: boolean;
  gameOverReason?: string | null;
  scenarioComplete: boolean;
  score: ScoreBreakdown;
  aircraft?: SimAircraft[];
  onRestart: () => void;
}

export const DebriefModal: React.FC<Props> = ({
  gameOver,
  gameOverReason,
  scenarioComplete,
  score,
  aircraft = [],
  onRestart,
}) => {
  if (!gameOver && !scenarioComplete) return null;

  const beatPar = score.efficiency_vs_actual_pct >= 100.0;
  const exited = aircraft.filter((a) => a.control_state === "EXITED");

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#0b111b] border border-slate-700 rounded-lg max-w-lg w-full p-5 shadow-2xl">
        <div className="flex items-center gap-3 mb-3">
          {gameOver ? (
            <AlertOctagon className="w-8 h-8 text-red-500 shrink-0" />
          ) : (
            <Award className="w-8 h-8 text-emerald-400 shrink-0" />
          )}
          <div>
            <h2 className={`text-lg font-bold ${gameOver ? "text-red-400" : "text-emerald-400"}`}>
              {gameOver ? "GAME OVER — SAFETY VIOLATION" : "SCENARIO COMPLETE"}
            </h2>
            {gameOverReason && <p className="text-xs text-red-200">{gameOverReason}</p>}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 bg-[#060a10] border border-slate-800 rounded p-3 text-xs mb-4">
          <div>
            <div className="text-slate-400">Total Score</div>
            <div className="text-xl font-bold text-sky-400">{score.total_score}</div>
          </div>
          <div>
            <div className="text-slate-400">Efficiency vs. Actual</div>
            <div className={`text-xl font-bold ${beatPar ? "text-emerald-400" : "text-amber-400"}`}>
              {score.efficiency_vs_actual_pct.toFixed(1)}%
            </div>
          </div>
          <div>Player Flown: {score.player_total_nm.toFixed(1)} NM</div>
          <div>Actual Benchmark: {score.actual_benchmark_nm.toFixed(1)} NM</div>
          <div>Direct Bonus: +{score.direct_routing_bonus}</div>
          <div>Handoff Bonus: +{score.handoff_bonus}</div>
          <div>CPDLC ({score.cpdlc_count}): -{score.cpdlc_penalties}</div>
          <div>Voice ({score.voice_count}): -{score.voice_penalties}</div>
          <div>
            Readbacks Caught: {score.readback_errors_caught}/{score.readback_errors_total}
          </div>
          <div>Missed RB Penalty: -{score.missed_readback_penalties}</div>
          <div className={score.separation_lost_count > 0 ? "text-red-400 font-bold" : ""}>
            Separation Lost: {score.separation_lost_count}
          </div>
          <div>
            Sep Lost Penalty: -{score.separation_lost_penalties}
          </div>
          <div className="text-emerald-300">
            Fuel Saved: {(score.fuel_saved_kg ?? 0).toFixed(0)} kg
          </div>
          <div className="text-emerald-300">
            CO₂ Saved: {(score.co2_saved_kg ?? 0).toFixed(0)} kg
          </div>
        </div>

        {exited.length > 0 && (
          <div className="bg-[#060a10] border border-slate-800 rounded p-2 mb-4 max-h-40 overflow-y-auto">
            <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">
              Track Comparison: Player vs. Actual vs. Planned ({exited.length} flights)
            </div>
            <table className="w-full text-[10px] text-left">
              <thead className="text-slate-500">
                <tr>
                  <th>Callsign</th>
                  <th>Planned</th>
                  <th>Actual Par</th>
                  <th>Player</th>
                  <th>Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {exited.map((a) => {
                  const delta = a.actual_sector_dist_nm - a.distance_flown_nm;
                  return (
                    <tr key={a.flight_id}>
                      <td className="py-0.5 font-bold text-slate-200">{a.callsign}</td>
                      <td className="py-0.5 text-violet-300">{a.planned_sector_dist_nm.toFixed(1)}</td>
                      <td className="py-0.5 text-slate-300">{a.actual_sector_dist_nm.toFixed(1)}</td>
                      <td className="py-0.5 text-cyan-300">{a.distance_flown_nm.toFixed(1)}</td>
                      <td className={`py-0.5 font-bold ${delta >= 0 ? "text-emerald-400" : "text-amber-400"}`}>
                        {delta >= 0 ? `-${delta.toFixed(1)}NM` : `+${Math.abs(delta).toFixed(1)}NM`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <button
          onClick={onRestart}
          className="w-full py-2 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2"
        >
          <RotateCcw className="w-4 h-4" /> NEW SCENARIO
        </button>
      </div>
    </div>
  );
};
