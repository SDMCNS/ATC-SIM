import React, { useEffect, useState } from "react";
import { Play, Users, X } from "lucide-react";
import { RealismOptions, Sector3D, SectorAssignment } from "../types";

interface FirItem {
  fir_id: string;
  min_fl: number;
  max_fl: number;
  featured: boolean;
}

interface Props {
  onStart: (params: {
    fir_id: string;
    sector_id: string;
    tier: number;
    duration_min: number;
    player_name: string;
    seed?: number;
    realism: RealismOptions;
  }) => void;
  onJoin?: (params: { session_code: string; sector_id: string; player_name: string }) => void;
  canClose?: boolean;
  onClose?: () => void;
  loading: boolean;
}

const DEFAULT_REALISM_BY_TIER: Record<number, RealismOptions> = {
  1: {
    tier: 1,
    voice_channel_blocking: false,
    voice_only_ratio: 0.0,
    rvsm_enforced: false,
    loa_strict: false,
    wake_turbulence: false,
    aloft_wind: false,
    sua_active: false,
    weather_cells: false,
    callsign_confusion: false,
    pilot_requests: false,
    readback_error_prob: 0.05,
  },
  2: {
    tier: 2,
    voice_channel_blocking: true,
    voice_only_ratio: 0.1,
    rvsm_enforced: true,
    loa_strict: true,
    wake_turbulence: false,
    aloft_wind: true,
    sua_active: false,
    weather_cells: false,
    callsign_confusion: false,
    pilot_requests: true,
    readback_error_prob: 0.1,
  },
  3: {
    tier: 3,
    voice_channel_blocking: true,
    voice_only_ratio: 0.25,
    rvsm_enforced: true,
    loa_strict: true,
    wake_turbulence: true,
    aloft_wind: true,
    sua_active: true,
    weather_cells: false,
    callsign_confusion: true,
    pilot_requests: true,
    readback_error_prob: 0.15,
  },
  4: {
    tier: 4,
    voice_channel_blocking: true,
    voice_only_ratio: 0.3,
    rvsm_enforced: true,
    loa_strict: true,
    wake_turbulence: true,
    aloft_wind: true,
    sua_active: true,
    weather_cells: true,
    callsign_confusion: true,
    pilot_requests: true,
    readback_error_prob: 0.2,
  },
};

export const SetupModal: React.FC<Props> = ({ onStart, onJoin, canClose, onClose, loading }) => {
  const [mode, setMode] = useState<"CREATE" | "JOIN">("CREATE");
  const [playerName, setPlayerName] = useState("Controller 1");
  const [joinCode, setJoinCode] = useState("");
  const [joinRoster, setJoinRoster] = useState<SectorAssignment[]>([]);
  const [joinMaxHumans, setJoinMaxHumans] = useState(1);
  const [joinSectorId, setJoinSectorId] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);

  const [firs, setFirs] = useState<FirItem[]>([]);
  const [firId, setFirId] = useState("EHAAFIR");
  const [sectors, setSectors] = useState<Sector3D[]>([]);
  const [sectorId, setSectorId] = useState("");
  const [tier, setTier] = useState(1);
  const [durationMin, setDurationMin] = useState(20);
  const [seed, setSeed] = useState("");
  const [realism, setRealism] = useState<RealismOptions>(DEFAULT_REALISM_BY_TIER[1]);

  useEffect(() => {
    fetch("/api/firs")
      .then((r) => r.json())
      .then((d) => setFirs(d.firs || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!firId) return;
    fetch(`/api/firs/${firId}/sectors`)
      .then((r) => r.json())
      .then((d) => {
        const list: Sector3D[] = d.sectors || [];
        setSectors(list);
        const pref =
          list.find((s) => s.sector_id.includes("_UPPER")) ||
          list.find((s) => s.sector_id.includes("_LOW"));
        setSectorId((pref || list[0])?.sector_id || "");
      })
      .catch(() => {});
  }, [firId]);

  const selectTier = (t: number) => {
    setTier(t);
    setRealism(DEFAULT_REALISM_BY_TIER[t]);
  };

  const toggle = (key: keyof RealismOptions) => {
    setRealism((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#0b111b] border border-slate-700 rounded-lg max-w-3xl w-full p-5 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
          <div>
            <h1 className="text-lg font-bold text-sky-400 tracking-wide">
              ATC-SIM // 3D FIR ECOSYSTEM &amp; SECTOR CONTROL
            </h1>
            <p className="text-xs text-slate-400">
              Human + AI Sector Controllers • ABI Boundary Notices • Planned vs. Actual Benchmark
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode("CREATE")}
              className={`px-2.5 py-1 rounded text-xs font-bold ${
                mode === "CREATE" ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300"
              }`}
            >
              New Session
            </button>
            <button
              type="button"
              onClick={() => setMode("JOIN")}
              className={`px-2.5 py-1 rounded text-xs font-bold flex items-center gap-1 ${
                mode === "JOIN" ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300"
              }`}
            >
              <Users className="w-3.5 h-3.5" /> Join by Code
            </button>
            {canClose && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="ml-2 p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                title="Return to current game"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {mode === "JOIN" ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                  Controller Name
                </label>
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  className="w-full bg-[#060a10] border border-slate-700 rounded px-2.5 py-2 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                  Session Code
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="e.g. A1B2C3"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    className="flex-1 bg-[#060a10] border border-slate-700 rounded px-2.5 py-2 text-xs text-slate-100 uppercase"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      setJoinError(null);
                      try {
                        const r = await fetch(`/api/session/${joinCode.trim()}`);
                        if (!r.ok) throw new Error("Session not found");
                        const d = await r.json();
                        setJoinRoster(d.sector_roster || []);
                        setJoinMaxHumans(d.max_humans || 1);
                        const firstAi = (d.sector_roster || []).find((s: SectorAssignment) => s.owner_type === "AI");
                        setJoinSectorId(firstAi?.sector_id || "");
                      } catch {
                        setJoinError("Session code not found");
                        setJoinRoster([]);
                      }
                    }}
                    className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold text-sky-300"
                  >
                    Lookup
                  </button>
                </div>
              </div>
            </div>

            {joinError && <div className="text-xs text-red-400">{joinError}</div>}

            {joinRoster.length > 0 && (
              <div>
                <div className="text-[11px] font-bold text-slate-400 uppercase mb-1.5">
                  Select an AI Sector to Replace (Max {joinMaxHumans} Human Controllers)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                  {joinRoster.map((s) => (
                    <button
                      key={s.sector_id}
                      type="button"
                      disabled={s.owner_type === "HUMAN"}
                      onClick={() => setJoinSectorId(s.sector_id)}
                      className={`p-2 rounded border text-left text-xs ${
                        s.owner_type === "HUMAN"
                          ? "bg-slate-900/40 border-slate-800 text-slate-500 cursor-not-allowed"
                          : joinSectorId === s.sector_id
                          ? "bg-sky-950/70 border-sky-400 text-white"
                          : "bg-[#060a10] border-slate-800 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <div className="font-bold">{s.sector_name}</div>
                      <div className="text-[10px]">
                        {s.owner_type === "HUMAN" ? `HUMAN: ${s.player_name}` : "AI Controller (Available)"}
                      </div>
                    </button>
                  ))}
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={loading || !joinSectorId || !onJoin}
                    onClick={() =>
                      onJoin?.({
                        session_code: joinCode.trim(),
                        sector_id: joinSectorId,
                        player_name: playerName || "Controller",
                      })
                    }
                    className="px-5 py-2 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-bold text-sm"
                  >
                    JOIN SECTOR
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mb-3">
              <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">
                Controller Name (Lead Player)
              </label>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                className="w-64 bg-[#060a10] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-slate-100"
              />
            </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">
              1. Select FIR / UIR
            </label>
            <select
              value={firId}
              onChange={(e) => setFirId(e.target.value)}
              className="w-full bg-[#060a10] border border-slate-700 rounded px-2.5 py-2 text-xs text-slate-100"
            >
              {firs.map((f) => (
                <option key={f.fir_id} value={f.fir_id}>
                  {f.featured ? "★ " : ""}
                  {f.fir_id} (FL{f.min_fl}–{f.max_fl})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">
              2. Select 3D Sector or TMA
            </label>
            <select
              value={sectorId}
              onChange={(e) => setSectorId(e.target.value)}
              className="w-full bg-[#060a10] border border-slate-700 rounded px-2.5 py-2 text-xs text-slate-100"
            >
              {sectors.map((s) => (
                <option key={s.sector_id} value={s.sector_id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mb-4">
          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1.5">
            3. Complexity Tier
          </label>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {[
              { id: 1, title: "Tier 1: Light", desc: "8 ac • Low vertical" },
              { id: 2, title: "Tier 2: Moderate", desc: "14 ac • Wind & LOAs" },
              { id: 3, title: "Tier 3: Busy", desc: "22 ac • SUA & Wake" },
              { id: 4, title: "Tier 4: Peak", desc: "30 ac • Storms & 3D" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTier(t.id)}
                className={`p-2 rounded border text-left transition ${
                  tier === t.id
                    ? "bg-sky-950/70 border-sky-400 text-white"
                    : "bg-[#060a10] border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >
                <div className="text-xs font-bold">{t.title}</div>
                <div className="text-[10px] text-slate-400">{t.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4">
          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1.5">
            4. Realistic ATC Elements Menu (Customizable)
          </label>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 bg-[#060a10] border border-slate-800 rounded p-3 text-xs">
            {[
              { key: "voice_channel_blocking", label: "Voice Freq Blocking" },
              { key: "loa_strict", label: "Strict LOA Exit Profiles" },
              { key: "rvsm_enforced", label: "RVSM Level Rules" },
              { key: "wake_turbulence", label: "Wake Turbulence Minima" },
              { key: "aloft_wind", label: "Aloft Wind Layer" },
              { key: "sua_active", label: "Danger Area (SUA)" },
              { key: "weather_cells", label: "Convective Weather Cells" },
              { key: "callsign_confusion", label: "Callsign Confusion Pairs" },
              { key: "pilot_requests", label: "Pilot DCT Requests" },
            ].map((item) => (
              <label key={item.key} className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(realism[item.key as keyof RealismOptions])}
                  onChange={() => toggle(item.key as keyof RealismOptions)}
                  className="accent-sky-500"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="mb-4">
          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1.5">
            5. Experimental Features (Voice TTS / STT)
          </label>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 bg-[#060a10] border border-purple-900/50 rounded p-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer text-purple-200">
              <input
                type="checkbox"
                checked={Boolean(realism.voice_rt_enabled)}
                onChange={() =>
                  setRealism((prev) => ({
                    ...prev,
                    voice_rt_enabled: !prev.voice_rt_enabled,
                  }))
                }
                className="accent-purple-500"
              />
              <span>Enable Voice R/T (Mic PTT + Pilot TTS)</span>
            </label>
            <label
              className={`flex items-center gap-2 cursor-pointer ${
                realism.voice_rt_enabled ? "text-purple-200" : "text-slate-600"
              }`}
            >
              <input
                type="checkbox"
                disabled={!realism.voice_rt_enabled}
                checked={Boolean(realism.expert_voice_mode)}
                onChange={() =>
                  setRealism((prev) => ({
                    ...prev,
                    expert_voice_mode: !prev.expert_voice_mode,
                  }))
                }
                className="accent-purple-500"
              />
              <span>Expert Mode (Hide Voice Text Log — Audio Only)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800">
          <div className="flex items-center gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">Session Length:</span>
              <select
                value={durationMin}
                onChange={(e) => setDurationMin(Number(e.target.value))}
                className="bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100"
              >
                {[10, 15, 20, 30, 45].map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-400">Seed:</span>
              <input
                type="number"
                placeholder="Random"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                className="w-24 bg-[#060a10] border border-slate-700 rounded px-2 py-1 text-slate-100"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={loading || !sectorId}
            onClick={() =>
              onStart({
                fir_id: firId,
                sector_id: sectorId,
                tier,
                duration_min: durationMin,
                player_name: playerName || "Controller 1",
                seed: seed ? Number(seed) : undefined,
                realism,
              })
            }
            className="px-5 py-2 rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-bold text-sm flex items-center gap-2"
          >
            <Play className="w-4 h-4" />
            {loading ? "Generating from Parquet..." : "LAUNCH SCENARIO"}
          </button>
        </div>
          </>
        )}
      </div>
    </div>
  );
};
