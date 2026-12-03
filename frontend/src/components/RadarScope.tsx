import React, { useEffect, useRef, useState } from "react";
import {
  ABIMessage,
  AirspaceEnvironment,
  ConflictAlert,
  ContrastScheme,
  LatLon,
  PilotRequest,
  SimAircraft,
  TextSize,
  WeatherCell,
  WhatIfClearance,
} from "../types";

export type RadarFocusTrigger =
  | { kind: "FLIGHT"; lat: number; lon: number; ts: number }
  | { kind: "SECTOR"; ts: number };

interface Props {
  airspace: AirspaceEnvironment;
  aircraft: SimAircraft[];
  conflicts: ConflictAlert[];
  weatherCells: WeatherCell[];
  simTimeSec: number;
  selectedFlightId: string | null;
  ltcdFlightId?: string | null;
  hoveredRequest?: PilotRequest | null;
  hoveredAbi?: ABIMessage | null;
  whatIfClearance?: WhatIfClearance | null;
  focusTrigger?: RadarFocusTrigger | null;
  onSelectFlight: (fid: string | null) => void;
  onSelectFix?: (fixIdent: string) => void;
  ptlMinutes: number;
  showHalos: boolean;
  showFixes: boolean;
  showAirways: boolean;
  altFilterEnabled: boolean;
  qdmMode: boolean;
  contrastScheme: ContrastScheme;
  textSize: TextSize;
}

const PALETTES: Record<
  ContrastScheme,
  {
    bg: string;
    ring: string;
    fir: string;
    adj: string;
    adjText: string;
    sectorFill: string;
    sectorStroke: string;
    airway: string;
    fixDot: string;
    fixText: string;
    inbound: string;
    controlled: string;
    outbound: string;
    mtcd: string;
    stca: string;
    dataLine2: string;
    dataLine3: string;
    leader: string;
  }
> = {
  normal: {
    bg: "#060b12",
    ring: "#0f1c2e",
    fir: "#1e293b",
    adj: "#162438",
    adjText: "#334155",
    sectorFill: "rgba(14, 165, 233, 0.05)",
    sectorStroke: "#0ea5e9",
    airway: "#112233",
    fixDot: "#334155",
    fixText: "#475569",
    inbound: "#f59e0b",
    controlled: "#22d3ee",
    outbound: "#64748b",
    mtcd: "#fb923c",
    stca: "#ef4444",
    dataLine2: "#cbd5e1",
    dataLine3: "#64748b",
    leader: "rgba(148, 163, 184, 0.4)",
  },
  high: {
    bg: "#000000",
    ring: "#1e293b",
    fir: "#475569",
    adj: "#334155",
    adjText: "#64748b",
    sectorFill: "rgba(56, 189, 248, 0.09)",
    sectorStroke: "#38bdf8",
    airway: "#1e3a5f",
    fixDot: "#64748b",
    fixText: "#94a3b8",
    inbound: "#facc15",
    controlled: "#00ffff",
    outbound: "#94a3b8",
    mtcd: "#ff9900",
    stca: "#ff2a2a",
    dataLine2: "#ffffff",
    dataLine3: "#cbd5e1",
    leader: "rgba(255, 255, 255, 0.55)",
  },
  low: {
    bg: "#0d131c",
    ring: "#151f2c",
    fir: "#1e2836",
    adj: "#182230",
    adjText: "#3b495c",
    sectorFill: "rgba(56, 189, 248, 0.03)",
    sectorStroke: "#3b82a6",
    airway: "#172330",
    fixDot: "#2d3b4e",
    fixText: "#475569",
    inbound: "#c48a3a",
    controlled: "#5aa3b8",
    outbound: "#4b596b",
    mtcd: "#c97a4b",
    stca: "#c44d4d",
    dataLine2: "#94a3b8",
    dataLine3: "#526072",
    leader: "rgba(100, 116, 139, 0.3)",
  },
};

const FONT_SCALE: Record<TextSize, number> = {
  sm: 0.85,
  md: 1.0,
  lg: 1.25,
};

const NM_PER_DEG_LAT = 60.0;

function haversineNm(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dlat = toRad(b.lat - a.lat);
  const dlon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dlon / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(s)));
}

function bearingDeg(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dlon = toRad(b.lon - a.lon);
  const y = Math.sin(dlon) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(dlon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function destinationPoint(lat: number, lon: number, brgDeg: number, distNm: number): LatLon {
  const R = 3440.065;
  const d = distNm / R;
  const b = (brgDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2)
    );
  return { lat: (lat2 * 180) / Math.PI, lon: (lon2 * 180) / Math.PI };
}

function pointToSegmentDistPx(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(lat: number, lon: number, poly: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lon, yi = poly[i].lat;
    const xj = poly[j].lon, yj = poly[j].lat;
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export const RadarScope: React.FC<Props> = ({
  airspace,
  aircraft,
  conflicts,
  weatherCells,
  simTimeSec,
  selectedFlightId,
  ltcdFlightId,
  hoveredRequest,
  hoveredAbi,
  whatIfClearance,
  focusTrigger,
  onSelectFlight,
  onSelectFix,
  ptlMinutes,
  showHalos,
  showFixes,
  showAirways,
  altFilterEnabled,
  qdmMode,
  contrastScheme,
  textSize,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeSector = airspace.sectors.find(
    (s) => s.sector_id === airspace.active_sector_id
  )!;

  const [center, setCenter] = useState<LatLon>(activeSector.center);
  const [pxPerNm, setPxPerNm] = useState<number>(3.4);
  const [hoveredFlightId, setHoveredFlightId] = useState<string | null>(null);
  const [labelOffsets, setLabelOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const [attachedQdms, setAttachedQdms] = useState<
    { id: string; flightA: string; flightB: string }[]
  >([]);
  const [dragging, setDragging] = useState<{
    mode: "PAN" | "QDM" | "LABEL";
    startX: number;
    startY: number;
    origCenter: LatLon;
    qdmStart?: LatLon;
    qdmEnd?: LatLon;
    qdmStartFlightId?: string | null;
    flightId?: string;
    origOffset?: { dx: number; dy: number };
  } | null>(null);

  useEffect(() => {
    setCenter(activeSector.center);
    setPxPerNm(activeSector.sector_type === "TMA" ? 7.5 : 3.4);
  }, [activeSector.sector_id]);

  useEffect(() => {
    if (!focusTrigger || !canvasRef.current) return;
    const w = canvasRef.current.width || 800;
    const h = canvasRef.current.height || 600;
    if (focusTrigger.kind === "FLIGHT") {
      setCenter({ lat: focusTrigger.lat, lon: focusTrigger.lon });
      // 40 NM radius => 80 NM diameter across the smaller viewport dimension
      const zoom = Math.min(w, h) / 80.0;
      setPxPerNm(Math.max(0.8, Math.min(20.0, zoom)));
    } else if (focusTrigger.kind === "SECTOR") {
      setCenter(activeSector.center);
      const lats = activeSector.polygon.map((p) => p.lat);
      const lons = activeSector.polygon.map((p) => p.lon);
      const latSpanNm = Math.max(10, (Math.max(...lats) - Math.min(...lats)) * NM_PER_DEG_LAT);
      const cLat = Math.cos((activeSector.center.lat * Math.PI) / 180);
      const lonSpanNm = Math.max(10, (Math.max(...lons) - Math.min(...lons)) * NM_PER_DEG_LAT * cLat);
      const zoom = Math.min(w / (lonSpanNm * 1.25), h / (latSpanNm * 1.25));
      setPxPerNm(Math.max(0.8, Math.min(20.0, zoom)));
    }
  }, [focusTrigger]);

  const cosLat = Math.cos((center.lat * Math.PI) / 180);

  const toScreen = (lat: number, lon: number, w: number, h: number) => {
    const dxNm = (lon - center.lon) * NM_PER_DEG_LAT * cosLat;
    const dyNm = (lat - center.lat) * NM_PER_DEG_LAT;
    return {
      x: w / 2 + dxNm * pxPerNm,
      y: h / 2 - dyNm * pxPerNm,
    };
  };

  const toLatLon = (x: number, y: number, w: number, h: number): LatLon => {
    const dxNm = (x - w / 2) / pxPerNm;
    const dyNm = (h / 2 - y) / pxPerNm;
    return {
      lat: center.lat + dyNm / NM_PER_DEG_LAT,
      lon: center.lon + dxNm / (NM_PER_DEG_LAT * cosLat),
    };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      canvas.width = parent.clientWidth;
      canvas.height = parent.clientHeight;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const pal = PALETTES[contrastScheme];
    const fs = FONT_SCALE[textSize];
    const fpx = (base: number) => `${Math.round(base * fs)}px monospace`;

    ctx.clearRect(0, 0, w, h);

    // Background radar grid
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle range rings around sector center
    const cPt = toScreen(activeSector.center.lat, activeSector.center.lon, w, h);
    ctx.strokeStyle = pal.ring;
    ctx.lineWidth = 1;
    for (const rNm of [25, 50, 75, 100, 150]) {
      ctx.beginPath();
      ctx.arc(cPt.x, cPt.y, rNm * pxPerNm, 0, Math.PI * 2);
      ctx.stroke();
    }

    // FIR boundary
    ctx.strokeStyle = pal.fir;
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    airspace.fir_polygon.forEach((p, idx) => {
      const pt = toScreen(p.lat, p.lon, w, h);
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Adjacent sectors (dimmed)
    for (const sec of airspace.sectors) {
      if (sec.sector_id === activeSector.sector_id) continue;
      ctx.strokeStyle = pal.adj;
      ctx.lineWidth = 1;
      ctx.beginPath();
      sec.polygon.forEach((p, idx) => {
        const pt = toScreen(p.lat, p.lon, w, h);
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      const sc = toScreen(sec.center.lat, sec.center.lon, w, h);
      ctx.fillStyle = pal.adjText;
      ctx.font = fpx(10);
      ctx.fillText(sec.sector_id.replace(`${airspace.fir_id}_`, ""), sc.x - 24, sc.y);
    }

    // Active 3D Sector / TMA
    ctx.fillStyle = pal.sectorFill;
    ctx.strokeStyle = pal.sectorStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    activeSector.polygon.forEach((p, idx) => {
      const pt = toScreen(p.lat, p.lon, w, h);
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // TMA Runway & Extended ILS Localizer Cone
    if (activeSector.sector_type === "TMA" && activeSector.runway_heading !== undefined && activeSector.runway_heading !== null) {
      const rwyHdg = activeSector.runway_heading;
      const appBrg = (rwyHdg + 180) % 360;
      const r1 = destinationPoint(activeSector.center.lat, activeSector.center.lon, rwyHdg, 1.2);
      const r2 = destinationPoint(activeSector.center.lat, activeSector.center.lon, appBrg, 1.2);
      const rp1 = toScreen(r1.lat, r1.lon, w, h);
      const rp2 = toScreen(r2.lat, r2.lon, w, h);

      // Runway strip
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(rp1.x, rp1.y);
      ctx.lineTo(rp2.x, rp2.y);
      ctx.stroke();

      // Extended ILS centerline (16 NM) & localizer cone (+/- 3 deg)
      const ilsEnd = destinationPoint(activeSector.center.lat, activeSector.center.lon, appBrg, 16.0);
      const ilsLeft = destinationPoint(activeSector.center.lat, activeSector.center.lon, (appBrg - 3 + 360) % 360, 16.0);
      const ilsRight = destinationPoint(activeSector.center.lat, activeSector.center.lon, (appBrg + 3) % 360, 16.0);
      const pEnd = toScreen(ilsEnd.lat, ilsEnd.lon, w, h);
      const pL = toScreen(ilsLeft.lat, ilsLeft.lon, w, h);
      const pR = toScreen(ilsRight.lat, ilsRight.lon, w, h);

      ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
      ctx.beginPath();
      ctx.moveTo(rp2.x, rp2.y);
      ctx.lineTo(pL.x, pL.y);
      ctx.lineTo(pR.x, pR.y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(rp2.x, rp2.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#38bdf8";
      ctx.font = fpx(9);
      ctx.fillText(`ILS RWY (${Math.round(rwyHdg).toString().padStart(3, "0")}°)`, pEnd.x + 4, pEnd.y);
    }

    // SUAs
    for (const sua of airspace.suas) {
      if (!sua.active) continue;
      ctx.fillStyle = "rgba(239, 68, 68, 0.14)";
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      sua.polygon.forEach((p, idx) => {
        const pt = toScreen(p.lat, p.lon, w, h);
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Airways
    if (showAirways) {
      ctx.strokeStyle = pal.airway;
      ctx.lineWidth = 1;
      for (const aw of airspace.airways) {
        ctx.beginPath();
        aw.points.forEach((p, idx) => {
          const pt = toScreen(p.lat, p.lon, w, h);
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();
      }
    }

    // Weather cells
    for (const cell of weatherCells) {
      const pt = toScreen(cell.lat, cell.lon, w, h);
      const rPx = cell.radius_nm * pxPerNm;
      const grad = ctx.createRadialGradient(pt.x, pt.y, rPx * 0.2, pt.x, pt.y, rPx);
      grad.addColorStop(0, "rgba(239, 68, 68, 0.35)");
      grad.addColorStop(0.6, "rgba(245, 158, 11, 0.25)");
      grad.addColorStop(1, "rgba(245, 158, 11, 0.0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.font = fpx(9);
      ctx.fillText(`${cell.cell_id} FL${cell.top_fl}`, pt.x - 20, pt.y);
    }

    // Fixes
    if (showFixes) {
      ctx.font = fpx(9);
      for (const fx of airspace.fixes) {
        const pt = toScreen(fx.lat, fx.lon, w, h);
        if (pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) continue;
        ctx.fillStyle = fx.kind === "FIX" ? pal.fixDot : pal.fixText;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - 3);
        ctx.lineTo(pt.x - 2.5, pt.y + 2);
        ctx.lineTo(pt.x + 2.5, pt.y + 2);
        ctx.closePath();
        ctx.fill();
        if (pxPerNm >= 3.0 || fx.kind !== "FIX") {
          ctx.fillStyle = pal.fixText;
          ctx.fillText(fx.ident, pt.x + 4, pt.y + 3);
        }
      }
    }

    const conflictIds = new Set<string>();
    const stcaIds = new Set<string>();
    for (const c of conflicts) {
      conflictIds.add(c.flight_a);
      conflictIds.add(c.flight_b);
      if (c.severity === "STCA" || c.severity === "VIOLATION") {
        stcaIds.add(c.flight_a);
        stcaIds.add(c.flight_b);
      }
    }

    // Aircraft targets
    const sepNm = activeSector.sector_type === "TMA" ? 3.0 : 5.0;
    for (const ac of aircraft) {
      let exitAlpha = 1.0;
      if (ac.controller_sector_id && ac.controller_sector_id !== activeSector.sector_id) {
        exitAlpha = 0.35; // Adjacent sector / AI traffic dimmed
      }
      if (ac.control_state === "EXITED") {
        const age = simTimeSec - (ac.exit_time_sec ?? simTimeSec);
        if (age > 60.0) continue;
        exitAlpha = Math.max(0.05, 1.0 - age / 60.0);
      }
      const outOfBand =
        altFilterEnabled &&
        (ac.fl < activeSector.min_fl - 30 || ac.fl > activeSector.max_fl + 30) &&
        (ac.control_state === "OUTBOUND" || ac.control_state === "EXITED");
      if (outOfBand) continue;

      ctx.save();
      ctx.globalAlpha = exitAlpha;

      const pt = toScreen(ac.lat, ac.lon, w, h);
      const isSelected = ac.flight_id === selectedFlightId;
      const isStca = stcaIds.has(ac.flight_id);
      const isMtcd = conflictIds.has(ac.flight_id);

      let color = pal.controlled;
      if (ac.control_state === "CONTROLLED" && simTimeSec < 90 && ac.handover_status === "ATTENTION") {
        color = "#e879f9"; // Fuchsia: Needs Immediate Attention at Handover
      } else if (ac.control_state === "CONTROLLED" && simTimeSec < 90 && ac.handover_status === "ON_COURSE") {
        color = "#34d399"; // Emerald: Already On Course at Handover
      }
      if (ac.control_state === "INBOUND") color = pal.inbound;
      if (ac.control_state === "OUTBOUND" || ac.control_state === "EXITED") color = pal.outbound;
      if (isMtcd) color = pal.mtcd;
      if (isStca) color = pal.stca;

      // Breadcrumb trail
      ctx.fillStyle = "rgba(148, 163, 184, 0.35)";
      for (const tr of ac.trail) {
        const tp = toScreen(tr.lat, tr.lon, w, h);
        ctx.fillRect(tp.x - 1, tp.y - 1, 2, 2);
      }

      // Selected route line to exit
      if (isSelected) {
        const ex = toScreen(ac.exit_lat, ac.exit_lon, w, h);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(ex.x, ex.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(ex.x, ex.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Separation Halo
      if (showHalos || isSelected || isStca) {
        ctx.strokeStyle = isStca
          ? "rgba(239, 68, 68, 0.7)"
          : "rgba(34, 211, 238, 0.25)";
        ctx.lineWidth = isStca ? 1.5 : 1;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (sepNm / 2) * pxPerNm, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Predicted Track Line (PTL)
      const ptlDistNm = (ac.gs_kts * ptlMinutes) / 60.0;
      const rad = (ac.heading_deg * Math.PI) / 180;
      const ptlX = pt.x + Math.sin(rad) * ptlDistNm * pxPerNm;
      const ptlY = pt.y - Math.cos(rad) * ptlDistNm * pxPerNm;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(ptlX, ptlY);
      ctx.stroke();

      // Target symbol
      ctx.strokeStyle = isSelected ? "#ffffff" : color;
      ctx.lineWidth = isSelected ? 2 : 1.5;
      ctx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);

      // Leader line + Draggable Data block
      const off = labelOffsets[ac.flight_id] || { dx: 14, dy: -16 };
      const bx = pt.x + off.dx;
      const by = pt.y + off.dy;
      ctx.strokeStyle = pal.leader;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pt.x + 4, pt.y - 4);
      ctx.lineTo(bx, by + 6);
      ctx.stroke();

      const arrow = ac.vs_fpm > 150 ? "↑" : ac.vs_fpm < -150 ? "↓" : "=";
      const flStr = String(Math.round(ac.fl)).padStart(3, "0");
      const clStr = String(ac.cleared_fl).padStart(3, "0");
      const gsStr = String(Math.round(ac.gs_kts / 10)).padStart(2, "0");
      const vBadge = ac.cpdlc_equipped ? "" : " [V]";
      const nonRvsm = ac.fpl ? !ac.fpl.rvsm_capable : false;

      // Dull red border around label for GNSS failure
      if (ac.gnss_failure) {
        const boxW = Math.round(112 * fs);
        const boxH = Math.round(38 * fs);
        ctx.fillStyle = "rgba(69, 10, 10, 0.35)";
        ctx.fillRect(bx - 4, by - Math.round(11 * fs), boxW, boxH);
        ctx.strokeStyle = "#991b1b";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx - 4, by - Math.round(11 * fs), boxW, boxH);
      }

      // Top-line indicators: Yellow diamond (CPDLC) & Red dot (RVSM incapable)
      let textX = bx;
      const iconY = by - Math.round(3.5 * fs);
      if (ac.cpdlc_equipped) {
        const r = 3.5 * fs;
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.moveTo(textX + r, iconY - r);
        ctx.lineTo(textX + r * 2, iconY);
        ctx.lineTo(textX + r, iconY + r);
        ctx.lineTo(textX, iconY);
        ctx.closePath();
        ctx.fill();
        textX += Math.round(r * 2 + 3);
      }
      if (nonRvsm) {
        const r = 3 * fs;
        ctx.fillStyle = "#ef4444";
        ctx.beginPath();
        ctx.arc(textX + r, iconY, r, 0, Math.PI * 2);
        ctx.fill();
        textX += Math.round(r * 2 + 3);
      }

      ctx.fillStyle = isSelected ? "#ffffff" : color;
      ctx.font = `bold ${fpx(11)}`;
      ctx.fillText(`${ac.callsign} ${ac.ac_type}${vBadge}`, textX, by);
      ctx.font = fpx(10);
      ctx.fillStyle = pal.dataLine2;
      ctx.fillText(`${flStr}${arrow}${clStr} N${gsStr}`, bx, by + Math.round(12 * fs));
      ctx.fillStyle = pal.dataLine3;
      ctx.fillText(
        ac.gnss_failure ? `HDG ONLY →${ac.exit_fix}` : `→${ac.exit_fix} (${ac.exit_fl})`,
        bx,
        by + Math.round(23 * fs)
      );
      ctx.restore();
    }

    // Hover Path & Conflict/SUA Preview
    const hoveredAc = hoveredFlightId
      ? aircraft.find((a) => a.flight_id === hoveredFlightId && a.control_state !== "EXITED")
      : null;

    if (hoveredAc) {
      // 1. Filed / Planned route (violet dashed)
      if (hoveredAc.planned_route && hoveredAc.planned_route.length >= 2) {
        ctx.strokeStyle = "rgba(167, 139, 250, 0.75)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        hoveredAc.planned_route.forEach((wp, idx) => {
          const p = toScreen(wp.lat, wp.lon, w, h);
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 2. Approved / Active path (emerald solid)
      const acPt = toScreen(hoveredAc.lat, hoveredAc.lon, w, h);
      let activeBrg = hoveredAc.heading_deg;
      let targetEnd: LatLon | null = null;

      if (hoveredAc.cleared_heading !== undefined && hoveredAc.cleared_heading !== null) {
        activeBrg = hoveredAc.cleared_heading;
        targetEnd = destinationPoint(hoveredAc.lat, hoveredAc.lon, activeBrg, (hoveredAc.gs_kts * 8) / 60);
      } else if (hoveredAc.cleared_direct_fix) {
        const fx = airspace.fixes.find((f) => f.ident === hoveredAc.cleared_direct_fix);
        if (fx) {
          activeBrg = bearingDeg({ lat: hoveredAc.lat, lon: hoveredAc.lon }, { lat: fx.lat, lon: fx.lon });
          targetEnd = { lat: fx.lat, lon: fx.lon };
        }
      }
      if (!targetEnd) {
        activeBrg = bearingDeg({ lat: hoveredAc.lat, lon: hoveredAc.lon }, { lat: hoveredAc.exit_lat, lon: hoveredAc.exit_lon });
        targetEnd = { lat: hoveredAc.exit_lat, lon: hoveredAc.exit_lon };
      }

      const endPt = toScreen(targetEnd.lat, targetEnd.lon, w, h);
      ctx.strokeStyle = "rgba(52, 211, 153, 0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(acPt.x, acPt.y);
      ctx.lineTo(endPt.x, endPt.y);
      if (hoveredAc.cleared_direct_fix && (targetEnd.lat !== hoveredAc.exit_lat || targetEnd.lon !== hoveredAc.exit_lon)) {
        const exPt = toScreen(hoveredAc.exit_lat, hoveredAc.exit_lon, w, h);
        ctx.lineTo(exPt.x, exPt.y);
      }
      ctx.stroke();

      // 3. Predict potential Losses of Separation & SUA penetrations (up to 6 min, 15s steps)
      let foundSuaWarn = false;
      const warnedPairs = new Set<string>();

      for (let t = 15; t <= 360; t += 15) {
        const predPos = destinationPoint(hoveredAc.lat, hoveredAc.lon, activeBrg, (hoveredAc.gs_kts * t) / 3600);
        const predFl =
          hoveredAc.fl < hoveredAc.cleared_fl
            ? Math.min(hoveredAc.cleared_fl, hoveredAc.fl + 18 * (t / 60))
            : hoveredAc.fl > hoveredAc.cleared_fl
            ? Math.max(hoveredAc.cleared_fl, hoveredAc.fl - 20 * (t / 60))
            : hoveredAc.fl;

        // Check Segregated Areas (SUAs)
        if (!foundSuaWarn) {
          for (const sua of airspace.suas) {
            if (!sua.active) continue;
            if (predFl >= sua.min_fl && predFl <= sua.max_fl && pointInPolygon(predPos.lat, predPos.lon, sua.polygon)) {
              foundSuaWarn = true;
              const sp = toScreen(predPos.lat, predPos.lon, w, h);
              ctx.strokeStyle = "#ef4444";
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
              ctx.stroke();
              ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
              ctx.fillRect(sp.x + 9, sp.y - 10, 155, 16);
              ctx.fillStyle = "#f87171";
              ctx.font = "bold 10px monospace";
              ctx.fillText(`⚠ SUA ${sua.name} (${Math.round(t)}s)`, sp.x + 12, sp.y + 1);
              break;
            }
          }
        }

        // Check other active aircraft
        for (const other of aircraft) {
          if (other.flight_id === hoveredAc.flight_id || other.control_state === "EXITED") continue;
          if (warnedPairs.has(other.flight_id)) continue;

          const oPos = destinationPoint(other.lat, other.lon, other.heading_deg, (other.gs_kts * t) / 3600);
          const oFl = other.fl + (other.vs_fpm / 100) * (t / 60);
          const hDist = haversineNm(predPos, oPos);
          const vDist = Math.abs(predFl - oFl) * 100;

          if (hDist < sepNm && vDist < 1000) {
            warnedPairs.add(other.flight_id);
            const pA = toScreen(predPos.lat, predPos.lon, w, h);
            const pB = toScreen(oPos.lat, oPos.lon, w, h);

            ctx.strokeStyle = "rgba(239, 68, 68, 0.85)";
            ctx.lineWidth = 1.5;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = "#ef4444";
            ctx.font = "bold 12px monospace";
            ctx.fillText("✕", pA.x - 4, pA.y + 4);

            ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
            ctx.fillRect(pA.x + 8, pA.y - 12, 175, 16);
            ctx.fillStyle = "#fca5a5";
            ctx.font = "bold 10px monospace";
            ctx.fillText(
              `⚠ LOS ${other.callsign} ${t}s (${hDist.toFixed(1)}NM)`,
              pA.x + 11,
              pA.y - 1
            );
          }
        }
      }
    }

    // Hover Pilot Request Path Preview
    if (hoveredRequest) {
      const reqAc = aircraft.find(
        (a) => a.flight_id === hoveredRequest.flight_id && a.control_state !== "EXITED"
      );
      if (reqAc) {
        const acPt = toScreen(reqAc.lat, reqAc.lon, w, h);
        const cmd = hoveredRequest.suggested_command;
        let reqBrg = reqAc.heading_deg;
        let reqEnd: LatLon = { lat: reqAc.exit_lat, lon: reqAc.exit_lon };

        if (cmd?.heading_deg !== undefined && cmd.heading_deg !== null) {
          reqBrg = cmd.heading_deg;
          reqEnd = destinationPoint(reqAc.lat, reqAc.lon, reqBrg, (reqAc.gs_kts * 8) / 60);
        } else if (cmd?.direct_fix) {
          const fx = airspace.fixes.find((f) => f.ident === cmd.direct_fix);
          if (fx) {
            reqBrg = bearingDeg({ lat: reqAc.lat, lon: reqAc.lon }, { lat: fx.lat, lon: fx.lon });
            reqEnd = { lat: fx.lat, lon: fx.lon };
          } else {
            reqBrg = bearingDeg({ lat: reqAc.lat, lon: reqAc.lon }, reqEnd);
          }
        } else {
          reqBrg = bearingDeg({ lat: reqAc.lat, lon: reqAc.lon }, reqEnd);
        }

        const reqEndPt = toScreen(reqEnd.lat, reqEnd.lon, w, h);

        // Highlight aircraft ring
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(acPt.x, acPt.y, 12, 0, Math.PI * 2);
        ctx.stroke();

        // Draw requested path
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(acPt.x, acPt.y);
        ctx.lineTo(reqEndPt.x, reqEndPt.y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.arc(reqEndPt.x, reqEndPt.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `bold ${fpx(10)}`;
        ctx.fillText(`REQ: ${hoveredRequest.summary}`, reqEndPt.x + 8, reqEndPt.y - 4);

        // Predict conflicts & SUA penetrations along requested path
        const reqTargetFl = cmd?.target_fl ?? reqAc.cleared_fl;
        const warnedReq = new Set<string>();
        let reqSuaWarn = false;
        for (let t = 15; t <= 360; t += 15) {
          const predPos = destinationPoint(reqAc.lat, reqAc.lon, reqBrg, (reqAc.gs_kts * t) / 3600);
          const predFl =
            reqAc.fl < reqTargetFl
              ? Math.min(reqTargetFl, reqAc.fl + 18 * (t / 60))
              : reqAc.fl > reqTargetFl
              ? Math.max(reqTargetFl, reqAc.fl - 20 * (t / 60))
              : reqAc.fl;

          if (!reqSuaWarn) {
            for (const sua of airspace.suas) {
              if (!sua.active) continue;
              if (predFl >= sua.min_fl && predFl <= sua.max_fl && pointInPolygon(predPos.lat, predPos.lon, sua.polygon)) {
                reqSuaWarn = true;
                const sp = toScreen(predPos.lat, predPos.lon, w, h);
                ctx.fillStyle = "#ef4444";
                ctx.font = `bold ${fpx(11)}`;
                ctx.fillText(`⚠ REQ SUA ${sua.name}`, sp.x + 8, sp.y + 4);
                break;
              }
            }
          }

          for (const other of aircraft) {
            if (other.flight_id === reqAc.flight_id || other.control_state === "EXITED" || warnedReq.has(other.flight_id)) continue;
            const oPos = destinationPoint(other.lat, other.lon, other.heading_deg, (other.gs_kts * t) / 3600);
            const oFl = other.fl + (other.vs_fpm / 100) * (t / 60);
            const hDist = haversineNm(predPos, oPos);
            const vDist = Math.abs(predFl - oFl) * 100;
            if (hDist < sepNm && vDist < 1000) {
              warnedReq.add(other.flight_id);
              const pA = toScreen(predPos.lat, predPos.lon, w, h);
              ctx.fillStyle = "#ef4444";
              ctx.font = `bold ${fpx(11)}`;
              ctx.fillText(`✕ REQ LOS ${other.callsign} (${t}s)`, pA.x + 8, pA.y + 4);
            }
          }
        }
      }
    }

    // Long-Term Conflict Detection (LTCD) 15-min Trajectory & Crossing Traffic
    const ltcdAc = ltcdFlightId
      ? aircraft.find((a) => a.flight_id === ltcdFlightId && a.control_state !== "EXITED")
      : null;

    if (ltcdAc) {
      const getBrg = (a: SimAircraft) => {
        if (a.cleared_heading !== undefined && a.cleared_heading !== null) return a.cleared_heading;
        if (a.cleared_direct_fix) {
          const fx = airspace.fixes.find((f) => f.ident === a.cleared_direct_fix);
          if (fx) return bearingDeg({ lat: a.lat, lon: a.lon }, { lat: fx.lat, lon: fx.lon });
        }
        return a.heading_deg;
      };
      const projFl = (a: SimAircraft, tSec: number) => {
        const raw = a.fl + (a.vs_fpm / 100) * (tSec / 60);
        if (a.vs_fpm > 0) return Math.min(a.cleared_fl, raw);
        if (a.vs_fpm < 0) return Math.max(a.cleared_fl, raw);
        return a.fl;
      };

      const targetBrg = getBrg(ltcdAc);
      const startPt = toScreen(ltcdAc.lat, ltcdAc.lon, w, h);
      const endPos = destinationPoint(ltcdAc.lat, ltcdAc.lon, targetBrg, (ltcdAc.gs_kts * 900) / 3600);
      const endPt = toScreen(endPos.lat, endPos.lon, w, h);

      // Draw target 15-min trajectory
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(startPt.x, startPt.y);
      ctx.lineTo(endPt.x, endPt.y);
      ctx.stroke();

      // Minute ticks (3m, 6m, 9m, 12m, 15m)
      ctx.fillStyle = "#fde047";
      ctx.font = fpx(9);
      for (const mins of [3, 6, 9, 12, 15]) {
        const mp = destinationPoint(ltcdAc.lat, ltcdAc.lon, targetBrg, (ltcdAc.gs_kts * (mins * 60)) / 3600);
        const spt = toScreen(mp.lat, mp.lon, w, h);
        ctx.beginPath();
        ctx.arc(spt.x, spt.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(`${mins}m`, spt.x + 4, spt.y - 3);
      }

      // Check every other active aircraft for crossing / close approach within 15 min (10 NM)
      for (const other of aircraft) {
        if (other.flight_id === ltcdAc.flight_id || other.control_state === "EXITED") continue;
        const oBrg = getBrg(other);
        let bestT = -1;
        let bestH = 999;
        let bestV = 99999;
        let bestPosA: LatLon | null = null;
        let bestPosB: LatLon | null = null;

        for (let t = 30; t <= 900; t += 30) {
          const pA = destinationPoint(ltcdAc.lat, ltcdAc.lon, targetBrg, (ltcdAc.gs_kts * t) / 3600);
          const pB = destinationPoint(other.lat, other.lon, oBrg, (other.gs_kts * t) / 3600);
          const hDist = haversineNm(pA, pB);
          const vDist = Math.abs(projFl(ltcdAc, t) - projFl(other, t)) * 100;
          if (hDist < bestH) {
            bestH = hDist;
            bestV = vDist;
            bestT = t;
            bestPosA = pA;
            bestPosB = pB;
          }
        }

        if (bestH <= 12.0 && bestPosA && bestPosB) {
          const oStart = toScreen(other.lat, other.lon, w, h);
          const oEndPos = destinationPoint(other.lat, other.lon, oBrg, (other.gs_kts * 900) / 3600);
          const oEnd = toScreen(oEndPos.lat, oEndPos.lon, w, h);

          // Highlight crossing aircraft trajectory
          ctx.strokeStyle = bestV < 1200 ? "rgba(239, 68, 68, 0.85)" : "rgba(251, 146, 60, 0.75)";
          ctx.lineWidth = 1.8;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(oStart.x, oStart.y);
          ctx.lineTo(oEnd.x, oEnd.y);
          ctx.stroke();
          ctx.setLineDash([]);

          const sA = toScreen(bestPosA.lat, bestPosA.lon, w, h);
          const sB = toScreen(bestPosB.lat, bestPosB.lon, w, h);
          ctx.strokeStyle = bestV < 1200 ? "#ef4444" : "#fb923c";
          ctx.beginPath();
          ctx.moveTo(sA.x, sA.y);
          ctx.lineTo(sB.x, sB.y);
          ctx.stroke();

          ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
          ctx.fillRect(sA.x + 6, sA.y - 12, 185, 16);
          ctx.fillStyle = bestV < 1200 ? "#fca5a5" : "#fdba74";
          ctx.font = `bold ${fpx(10)}`;
          const m = Math.floor(bestT / 60);
          const s = bestT % 60;
          ctx.fillText(
            `LTCD ${other.callsign} ${m}m${String(s).padStart(2, "0")}s (${bestH.toFixed(1)}NM/${Math.round(bestV)}ft)`,
            sA.x + 9,
            sA.y - 1
          );
        }
      }
    }

    // Clearance "What-If" Trial Probe
    if (whatIfClearance) {
      const wAc = aircraft.find(
        (a) => a.flight_id === whatIfClearance.flight_id && a.control_state !== "EXITED"
      );
      if (
        wAc &&
        (whatIfClearance.heading_deg !== undefined ||
          whatIfClearance.direct_fix ||
          whatIfClearance.target_fl !== undefined)
      ) {
        const acPt = toScreen(wAc.lat, wAc.lon, w, h);
        let trialBrg = wAc.heading_deg;
        let trialEnd: LatLon = destinationPoint(wAc.lat, wAc.lon, trialBrg, (wAc.gs_kts * 8) / 60);

        if (whatIfClearance.heading_deg !== undefined) {
          trialBrg = whatIfClearance.heading_deg;
          trialEnd = destinationPoint(wAc.lat, wAc.lon, trialBrg, (wAc.gs_kts * 8) / 60);
        } else if (whatIfClearance.direct_fix) {
          const fx = airspace.fixes.find((f) => f.ident === whatIfClearance.direct_fix);
          if (fx) {
            trialBrg = bearingDeg({ lat: wAc.lat, lon: wAc.lon }, { lat: fx.lat, lon: fx.lon });
            trialEnd = { lat: fx.lat, lon: fx.lon };
          }
        }

        const endPt = toScreen(trialEnd.lat, trialEnd.lon, w, h);
        ctx.strokeStyle = "#ec4899";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(acPt.x, acPt.y);
        ctx.lineTo(endPt.x, endPt.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const targetFl = whatIfClearance.target_fl ?? wAc.cleared_fl;
        let trialConflict = false;
        for (let t = 15; t <= 360; t += 15) {
          const pA = destinationPoint(wAc.lat, wAc.lon, trialBrg, (wAc.gs_kts * t) / 3600);
          const flA =
            wAc.fl < targetFl
              ? Math.min(targetFl, wAc.fl + 18 * (t / 60))
              : wAc.fl > targetFl
              ? Math.max(targetFl, wAc.fl - 20 * (t / 60))
              : wAc.fl;

          for (const other of aircraft) {
            if (other.flight_id === wAc.flight_id || other.control_state === "EXITED") continue;
            const pB = destinationPoint(other.lat, other.lon, other.heading_deg, (other.gs_kts * t) / 3600);
            const flB = other.fl + (other.vs_fpm / 100) * (t / 60);
            const hD = haversineNm(pA, pB);
            const vD = Math.abs(flA - flB) * 100;
            if (hD < sepNm && vD < 1000) {
              trialConflict = true;
              const cPt = toScreen(pA.lat, pA.lon, w, h);
              ctx.fillStyle = "#ef4444";
              ctx.font = `bold ${fpx(11)}`;
              ctx.fillText(`✕ TRIAL LOS ${other.callsign} (${t}s)`, cPt.x + 8, cPt.y);
              break;
            }
          }
          if (trialConflict) break;
        }

        ctx.fillStyle = trialConflict ? "#f87171" : "#f472b6";
        ctx.font = `bold ${fpx(10)}`;
        ctx.fillText(
          trialConflict ? "TRIAL: CONFLICT!" : `TRIAL: CLEAR (FL${targetFl})`,
          endPt.x + 6,
          endPt.y - 4
        );
      }
    }

    // Attached Real-Time QDMs between aircraft/labels (double-click line to cancel)
    for (const q of attachedQdms) {
      const a = aircraft.find((ac) => ac.flight_id === q.flightA && ac.control_state !== "EXITED");
      const b = aircraft.find((ac) => ac.flight_id === q.flightB && ac.control_state !== "EXITED");
      if (!a || !b) continue;
      const pA = toScreen(a.lat, a.lon, w, h);
      const pB = toScreen(b.lat, b.lon, w, h);
      const hDist = haversineNm({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
      const vDist = Math.abs(a.fl - b.fl) * 100;
      const brg = bearingDeg({ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon });
      const isCrit = hDist < sepNm && vDist < 1000;
      const isWarn = hDist < sepNm * 1.1 && vDist < 1100;
      const qColor = isCrit ? "#ef4444" : isWarn ? "#fb923c" : "#facc15";

      ctx.strokeStyle = qColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const mx = (pA.x + pB.x) / 2;
      const my = (pA.y + pB.y) / 2;
      const label = `${Math.round(brg).toString().padStart(3, "0")}° ${hDist.toFixed(1)}NM / ${Math.round(vDist)}ft`;
      ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
      ctx.fillRect(mx - 65, my - 10, 145, 18);
      ctx.strokeStyle = qColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(mx - 65, my - 10, 145, 18);
      ctx.fillStyle = qColor;
      ctx.font = `bold ${fpx(10)}`;
      ctx.fillText(label, mx - 60, my + 3);
    }

    // Hover ABI Boundary Notice Preview
    if (hoveredAbi) {
      const ep = toScreen(hoveredAbi.entry_lat, hoveredAbi.entry_lon, w, h);
      ctx.strokeStyle = "#818cf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, 9, 0, Math.PI * 2);
      ctx.stroke();

      if (hoveredAbi.expected_path && hoveredAbi.expected_path.length >= 2) {
        ctx.strokeStyle = "rgba(129, 140, 248, 0.85)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        hoveredAbi.expected_path.forEach((p, idx) => {
          const sp = toScreen(p.lat, p.lon, w, h);
          if (idx === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
      ctx.fillRect(ep.x + 10, ep.y - 12, 185, 18);
      ctx.fillStyle = "#a5b4fc";
      ctx.font = `bold ${fpx(10)}`;
      ctx.fillText(
        `ABI ${hoveredAbi.callsign} @ ${hoveredAbi.copn_fix} FL${hoveredAbi.expected_fl}`,
        ep.x + 13,
        ep.y + 1
      );
    }

    // QDM Ruler overlay
    if (dragging?.mode === "QDM" && dragging.qdmStart && dragging.qdmEnd) {
      const p1 = toScreen(dragging.qdmStart.lat, dragging.qdmStart.lon, w, h);
      const p2 = toScreen(dragging.qdmEnd.lat, dragging.qdmEnd.lon, w, h);
      const dist = haversineNm(dragging.qdmStart, dragging.qdmEnd);
      const brg = bearingDeg(dragging.qdmStart, dragging.qdmEnd);
      const etaMin = (dist / 450) * 60;

      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
      ctx.fillRect(p2.x + 8, p2.y - 16, 130, 22);
      ctx.fillStyle = "#facc15";
      ctx.font = "bold 11px monospace";
      ctx.fillText(
        `${Math.round(brg).toString().padStart(3, "0")}° / ${dist.toFixed(1)}NM (${etaMin.toFixed(1)}m)`,
        p2.x + 12,
        p2.y - 1
      );
    }
  }, [
    airspace,
    aircraft,
    conflicts,
    weatherCells,
    simTimeSec,
    selectedFlightId,
    ltcdFlightId,
    hoveredFlightId,
    hoveredRequest,
    hoveredAbi,
    whatIfClearance,
    labelOffsets,
    attachedQdms,
    center,
    pxPerNm,
    ptlMinutes,
    showHalos,
    showFixes,
    showAirways,
    altFilterEnabled,
    contrastScheme,
    textSize,
    dragging,
  ]);

  const findAircraftAtScreen = (x: number, y: number, w: number, h: number): SimAircraft | null => {
    for (const ac of aircraft) {
      if (ac.control_state === "EXITED") continue;
      const pt = toScreen(ac.lat, ac.lon, w, h);
      if (Math.hypot(pt.x - x, pt.y - y) <= 18) return ac;
      const off = labelOffsets[ac.flight_id] || { dx: 14, dy: -16 };
      const bx = pt.x + off.dx;
      const by = pt.y + off.dy;
      if (x >= bx - 6 && x <= bx + 125 && y >= by - 14 && y <= by + 30) return ac;
    }
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (e.shiftKey || qdmMode) {
      const hitAc = findAircraftAtScreen(x, y, canvas.width, canvas.height);
      const ll = hitAc
        ? { lat: hitAc.lat, lon: hitAc.lon }
        : toLatLon(x, y, canvas.width, canvas.height);
      setDragging({
        mode: "QDM",
        startX: x,
        startY: y,
        origCenter: center,
        qdmStart: ll,
        qdmEnd: ll,
        qdmStartFlightId: hitAc?.flight_id || null,
      });
      return;
    }

    // Check aircraft target hit
    for (const ac of aircraft) {
      if (ac.control_state === "EXITED") continue;
      const pt = toScreen(ac.lat, ac.lon, canvas.width, canvas.height);
      if (Math.hypot(pt.x - x, pt.y - y) <= 16) {
        onSelectFlight(ac.flight_id);
        return;
      }
      // Check data block hit -> drag label
      const off = labelOffsets[ac.flight_id] || { dx: 14, dy: -16 };
      const bx = pt.x + off.dx;
      const by = pt.y + off.dy;
      if (x >= bx - 4 && x <= bx + 120 && y >= by - 12 && y <= by + 28) {
        onSelectFlight(ac.flight_id);
        setDragging({
          mode: "LABEL",
          startX: x,
          startY: y,
          origCenter: center,
          flightId: ac.flight_id,
          origOffset: off,
        });
        return;
      }
    }

    // Check fix hit (if onSelectFix provided)
    if (onSelectFix && showFixes) {
      for (const fx of airspace.fixes) {
        const pt = toScreen(fx.lat, fx.lon, canvas.width, canvas.height);
        if (Math.hypot(pt.x - x, pt.y - y) <= 10) {
          onSelectFix(fx.ident);
          return;
        }
      }
    }

    setDragging({ mode: "PAN", startX: x, startY: y, origCenter: center });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (!dragging) {
      let hit: string | null = null;
      for (const ac of aircraft) {
        if (ac.control_state === "EXITED") continue;
        const pt = toScreen(ac.lat, ac.lon, canvasRef.current.width, canvasRef.current.height);
        if (Math.hypot(pt.x - x, pt.y - y) <= 16) {
          hit = ac.flight_id;
          break;
        }
      }
      if (hit !== hoveredFlightId) setHoveredFlightId(hit);
      return;
    }

    if (dragging.mode === "PAN") {
      const dxNm = (x - dragging.startX) / pxPerNm;
      const dyNm = (y - dragging.startY) / pxPerNm;
      setCenter({
        lat: dragging.origCenter.lat + dyNm / NM_PER_DEG_LAT,
        lon: dragging.origCenter.lon - dxNm / (NM_PER_DEG_LAT * cosLat),
      });
    } else if (dragging.mode === "LABEL" && dragging.flightId && dragging.origOffset) {
      const fid = dragging.flightId;
      const orig = dragging.origOffset;
      setLabelOffsets((prev) => ({
        ...prev,
        [fid]: { dx: orig.dx + (x - dragging.startX), dy: orig.dy + (y - dragging.startY) },
      }));
    } else if (dragging.mode === "QDM") {
      const ll = toLatLon(x, y, canvasRef.current.width, canvasRef.current.height);
      setDragging({ ...dragging, qdmEnd: ll });
    }
  };

  const handleMouseUp = (e?: React.MouseEvent<HTMLCanvasElement>) => {
    if (
      e &&
      canvasRef.current &&
      dragging?.mode === "QDM" &&
      dragging.qdmStartFlightId
    ) {
      const rect = canvasRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const endAc = findAircraftAtScreen(x, y, canvasRef.current.width, canvasRef.current.height);
      if (endAc && endAc.flight_id !== dragging.qdmStartFlightId) {
        const aId = dragging.qdmStartFlightId;
        const bId = endAc.flight_id;
        setAttachedQdms((prev) => {
          const exists = prev.some(
            (q) => (q.flightA === aId && q.flightB === bId) || (q.flightA === bId && q.flightB === aId)
          );
          if (exists) return prev;
          return [...prev, { id: `${aId}_${bId}`, flightA: aId, flightB: bId }];
        });
      }
    }
    setDragging(null);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const w = canvasRef.current.width;
    const h = canvasRef.current.height;

    const toRemove = attachedQdms.find((q) => {
      const a = aircraft.find((ac) => ac.flight_id === q.flightA);
      const b = aircraft.find((ac) => ac.flight_id === q.flightB);
      if (!a || !b) return false;
      const pA = toScreen(a.lat, a.lon, w, h);
      const pB = toScreen(b.lat, b.lon, w, h);
      return pointToSegmentDistPx(x, y, pA.x, pA.y, pB.x, pB.y) <= 14;
    });
    if (toRemove) {
      setAttachedQdms((prev) => prev.filter((q) => q.id !== toRemove.id));
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setPxPerNm((prev) => Math.max(0.8, Math.min(20.0, prev * factor)));
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (!canvasRef.current || !onSelectFix) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    for (const fx of airspace.fixes) {
      const pt = toScreen(fx.lat, fx.lon, canvasRef.current.width, canvasRef.current.height);
      if (Math.hypot(pt.x - x, pt.y - y) <= 14) {
        onSelectFix(fx.ident);
        return;
      }
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={(e) => handleMouseUp(e)}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      onMouseLeave={() => {
        handleMouseUp();
        setHoveredFlightId(null);
      }}
      onWheel={handleWheel}
      className="w-full h-full cursor-crosshair block"
    />
  );
};
