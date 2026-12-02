import React from "react";
import { AlertOctagon, Award, RotateCcw } from "lucide-react";
import { ScoreBreakdown } from "../types";

interface Props {
  gameOver: boolean;
  gameOverReason?: string | null;
  scenarioComplete: boolean;
  score: ScoreBreakdown;
  onRestart: () => void;
}

export const DebriefModal: React.FC<Props> = ({
  gameOver,
  gameOverReason,
  scenarioComplete,
  score,
  onRestart,
}) => {
  if (!gameOver && !scenarioComplete) return null;

  const beatPar = score.efficiency_vs_actual_pct >= 100.0;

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
          <div className={score.separation_lost_penalties > 0 ? "text-red-400 font-bold" : ""}>
            Sep Lost Penalty: -{score.separation_lost_penalties}
          </div>
        </div>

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
