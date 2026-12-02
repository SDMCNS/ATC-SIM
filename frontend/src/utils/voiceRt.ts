import { CommChannel } from "../types";

export interface ParsedVoiceCommand {
  action: "CLEARANCE" | "CORRECT_READBACK" | "ACCEPT" | "HANDOFF" | "UNKNOWN";
  clearance?: {
    flight_id: string;
    channel: CommChannel;
    heading_deg?: number;
    direct_fix?: string;
    target_fl?: number;
    target_ias?: number;
  };
  rawTranscript: string;
}

export function isSpeechRecognitionSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window)
  );
}

export function speakPilotMessage(text: string, seedOffset = 0): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.12;
    utter.pitch = 0.9 + (seedOffset % 5) * 0.06;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore audio errors in restricted environments
  }
}

export function parseAtcTranscript(
  transcript: string,
  targetFlightId: string,
  knownFixes: string[]
): ParsedVoiceCommand {
  const clean = transcript.toUpperCase().replace(/[^A-Z0-9\s]/g, " ").trim();

  if (
    clean.includes("NEGATIVE") ||
    clean.includes("CORRECTION") ||
    clean.includes("READBACK") ||
    clean.includes("DISREGARD")
  ) {
    return { action: "CORRECT_READBACK", rawTranscript: transcript };
  }

  if (clean.includes("ACCEPT") || clean.includes("RADAR CONTACT") || clean.includes("IDENTIFIED")) {
    return { action: "ACCEPT", rawTranscript: transcript };
  }

  if (clean.includes("HANDOFF") || clean.includes("CONTACT") || clean.includes("TRANSFER")) {
    return { action: "HANDOFF", rawTranscript: transcript };
  }

  const clearance: NonNullable<ParsedVoiceCommand["clearance"]> = {
    flight_id: targetFlightId,
    channel: "VOICE",
  };
  let matchedAny = false;

  // Flight level: "FLIGHT LEVEL 340", "FL 340", "LEVEL 340", or "CLIMB 340"
  const flMatch = clean.match(/(?:FLIGHT LEVEL|FL|LEVEL|CLIMB|DESCEND)\s*(\d{2,3})/);
  if (flMatch) {
    let fl = parseInt(flMatch[1], 10);
    if (fl < 60) fl *= 10; // e.g. "level 34" -> 340
    clearance.target_fl = fl;
    matchedAny = true;
  }

  // Heading: "HEADING 270", "TURN LEFT 270"
  const hdgMatch = clean.match(/(?:HEADING|HDG|TURN)\s*(\d{2,3})/);
  if (hdgMatch) {
    clearance.heading_deg = parseInt(hdgMatch[1], 10) % 360;
    matchedAny = true;
  }

  // Speed: "SPEED 250", "250 KNOTS"
  const spdMatch = clean.match(/(?:SPEED|IAS)\s*(\d{3})|(\d{3})\s*KNOTS/);
  if (spdMatch) {
    clearance.target_ias = parseInt(spdMatch[1] || spdMatch[2], 10);
    matchedAny = true;
  }

  // Direct fix: "DIRECT LAM", "PROCEED LAM"
  const dctMatch = clean.match(/(?:DIRECT|DCT|PROCEED)\s+([A-Z0-9]{2,5})/);
  if (dctMatch) {
    clearance.direct_fix = dctMatch[1];
    matchedAny = true;
  } else {
    // Also check if any known fix ident appears as a standalone word
    const words = clean.split(/\s+/);
    for (const w of words) {
      if (w.length >= 3 && knownFixes.includes(w)) {
        clearance.direct_fix = w;
        matchedAny = true;
        break;
      }
    }
  }

  if (!matchedAny) {
    return { action: "UNKNOWN", rawTranscript: transcript };
  }

  return {
    action: "CLEARANCE",
    clearance,
    rawTranscript: transcript,
  };
}

export function startPttRecognition(
  onResult: (transcript: string) => void,
  onError: (err: string) => void,
  onEnd: () => void
): (() => void) | null {
  if (!isSpeechRecognitionSupported()) {
    onError("SpeechRecognition not supported in this browser");
    onEnd();
    return null;
  }

  const SpeechRec =
    (window as unknown as Record<string, unknown>).SpeechRecognition ||
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognition = new (SpeechRec as any)();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  recognition.onresult = (event: any) => {
    const text = event?.results?.[0]?.[0]?.transcript || "";
    if (text) onResult(text);
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  recognition.onerror = (event: any) => {
    const code = event?.error || "Speech recognition error";
    if (code === "network") {
      onError("network (browser cloud STT blocked/unreachable — use PTT phrase bar)");
    } else {
      onError(code);
    }
  };
  recognition.onend = () => onEnd();

  recognition.start();
  return () => {
    try {
      recognition.stop();
    } catch {
      // ignore
    }
  };
}
