"""CPDLC & Voice communications manager, readback error generator, and hearback resolution."""

from __future__ import annotations
import random
from typing import Dict, List, Optional, Tuple
import uuid

from .config import (
    CPDLC_MAX_DELAY_SEC,
    CPDLC_MIN_DELAY_SEC,
    CPDLC_PENALTY_PTS,
    MISSED_READBACK_PENALTY,
    READBACK_WINDOW_SEC,
    VOICE_CHANNEL_OCCUPANCY_SEC,
    VOICE_DELAY_SEC,
    VOICE_PENALTY_PTS,
)
from .models import (
    ClearanceCommand,
    CommChannel,
    NavFix,
    PendingUplink,
    ReadbackEvent,
    RealismOptions,
    ScoreBreakdown,
    SimAircraft,
)
from .performance import get_aircraft_perf, validate_clearance_limits


def _format_cmd(cmd: ClearanceCommand) -> str:
    parts: List[str] = []
    if cmd.resume_nav:
        parts.append("RESUME OWN NAV")
    if cmd.direct_fix:
        parts.append(f"DCT {cmd.direct_fix}")
    if cmd.heading_deg is not None:
        parts.append(f"HDG {int(round(cmd.heading_deg)) % 360:03d}")
    if cmd.target_fl is not None:
        parts.append(f"FL{cmd.target_fl:03d}")
    if cmd.target_ias is not None:
        parts.append(f"{cmd.target_ias} KTS")
    if cmd.target_mach is not None:
        parts.append(f"M{cmd.target_mach:.2f}")
    if cmd.hold_fix:
        parts.append(f"HOLD {cmd.hold_fix}")
    return ", ".join(parts) if parts else "MAINTAIN"


class CommsManager:
    """Manages CPDLC delayed uplinks, Voice channel occupancy, and readback errors."""

    def __init__(self, rng: Optional[random.Random] = None) -> None:
        self.rng = rng or random.Random()
        self.pending_uplinks: List[PendingUplink] = []
        self.readback_queue: List[ReadbackEvent] = []
        self.comms_log: List[str] = []
        self.voice_busy_until: float = 0.0

    def log(self, sim_time: float, msg: str) -> None:
        mm = int(sim_time // 60)
        ss = int(sim_time % 60)
        self.comms_log.append(f"[{mm:02d}:{ss:02d}] {msg}")
        if len(self.comms_log) > 80:
            self.comms_log = self.comms_log[-80:]

    def issue_clearance(
        self,
        sim_time: float,
        ac: SimAircraft,
        cmd: ClearanceCommand,
        realism: RealismOptions,
        fixes: List[NavFix],
        score: ScoreBreakdown,
    ) -> Tuple[bool, str]:
        """Queue a CPDLC or Voice clearance. Returns (accepted, message)."""
        perf = get_aircraft_perf(ac.ac_type)
        if ac.gnss_failure and (cmd.direct_fix or cmd.resume_nav):
            msg = f"UNABLE {cmd.direct_fix or 'OWN NAV'} — GNSS/FMS FAILURE, VECTOR VIA HEADING"
            self.log(sim_time, f"{ac.callsign} ({cmd.channel.value}): {msg}")
            return False, msg
        unable_reason = validate_clearance_limits(perf, cmd.target_fl, cmd.target_ias, cmd.target_mach)
        if unable_reason:
            self.log(sim_time, f"{ac.callsign} ({cmd.channel.value}): {unable_reason}")
            return False, unable_reason

        if cmd.channel == CommChannel.CPDLC:
            if not ac.cpdlc_equipped:
                msg = f"{ac.callsign} IS VOICE-ONLY (NO CPDLC)"
                self.log(sim_time, msg)
                return False, msg

            delay = self.rng.randint(CPDLC_MIN_DELAY_SEC, CPDLC_MAX_DELAY_SEC)
            summary = _format_cmd(cmd)
            self.pending_uplinks.append(
                PendingUplink(
                    uplink_id=str(uuid.uuid4())[:8],
                    flight_id=ac.flight_id,
                    callsign=ac.callsign,
                    channel=CommChannel.CPDLC,
                    command=cmd,
                    issued_at=sim_time,
                    execute_at=sim_time + delay,
                    summary=summary,
                )
            )
            score.cpdlc_count += 1
            score.cpdlc_penalties += CPDLC_PENALTY_PTS
            self.log(sim_time, f"CPDLC -> {ac.callsign}: {summary} (lead {delay}s)")
            return True, f"CPDLC queued ({delay}s lead)"

        # VOICE channel
        if realism.voice_channel_blocking and sim_time < self.voice_busy_until:
            wait_s = int(round(self.voice_busy_until - sim_time))
            return False, f"VOICE FREQUENCY BUSY ({wait_s}s)"

        self.voice_busy_until = sim_time + VOICE_CHANNEL_OCCUPANCY_SEC
        score.voice_count += 1
        score.voice_penalties += VOICE_PENALTY_PTS

        intended_summary = _format_cmd(cmd)
        is_error = self.rng.random() < realism.readback_error_prob
        actual_cmd = cmd.model_copy(deep=True)

        if is_error:
            actual_cmd = self._corrupt_command(cmd, ac, fixes)
            score.readback_errors_total += 1

        spoken_summary = _format_cmd(actual_cmd)
        rb_id = str(uuid.uuid4())[:8]

        if is_error:
            self.readback_queue.append(
                ReadbackEvent(
                    readback_id=rb_id,
                    flight_id=ac.flight_id,
                    callsign=ac.callsign,
                    intended_summary=intended_summary,
                    spoken_summary=spoken_summary,
                    is_error=True,
                    intended_command=cmd,
                    actual_command=actual_cmd,
                    created_at=sim_time,
                    expires_at=sim_time + READBACK_WINDOW_SEC,
                )
            )
            self.log(sim_time, f"VOICE -> {ac.callsign}: {intended_summary}")
            self.log(sim_time, f"READBACK <- {ac.callsign}: \"{spoken_summary}\" [VERIFY!]")
        else:
            # Clean voice readback executes after VOICE_DELAY_SEC
            self.pending_uplinks.append(
                PendingUplink(
                    uplink_id=rb_id,
                    flight_id=ac.flight_id,
                    callsign=ac.callsign,
                    channel=CommChannel.VOICE,
                    command=cmd,
                    issued_at=sim_time,
                    execute_at=sim_time + VOICE_DELAY_SEC,
                    summary=intended_summary,
                )
            )
            self.log(sim_time, f"VOICE -> {ac.callsign}: {intended_summary} | RB OK")

        return True, "Voice transmitted"

    def _corrupt_command(
        self,
        cmd: ClearanceCommand,
        ac: SimAircraft,
        fixes: List[NavFix],
    ) -> ClearanceCommand:
        bad = cmd.model_copy(deep=True)
        if bad.target_fl is not None:
            delta = self.rng.choice([-20, -10, 10, 20])
            bad.target_fl = max(30, min(450, bad.target_fl + delta))
            return bad
        if bad.heading_deg is not None:
            delta = self.rng.choice([-30, -20, 20, 30])
            bad.heading_deg = (bad.heading_deg + delta) % 360
            return bad
        if bad.direct_fix is not None and len(fixes) > 5:
            other = self.rng.choice(fixes[:50])
            bad.direct_fix = other.ident
            return bad
        if bad.target_ias is not None:
            bad.target_ias = max(180, bad.target_ias + self.rng.choice([-20, 20]))
            return bad
        return bad

    def correct_readback(
        self,
        sim_time: float,
        readback_id: str,
        score: ScoreBreakdown,
    ) -> Optional[ClearanceCommand]:
        """Controller catches and corrects an erroneous pilot readback."""
        for rb in self.readback_queue:
            if rb.readback_id == readback_id and not rb.resolved:
                rb.resolved = True
                rb.caught_by_controller = True
                score.readback_errors_caught += 1
                self.log(sim_time, f"CORRECTION -> {rb.callsign}: NEGATIVE, {rb.intended_summary}")
                return rb.intended_command
        return None

    def tick(
        self,
        sim_time: float,
        aircraft_map: Dict[str, SimAircraft],
        score: ScoreBreakdown,
    ) -> List[Tuple[str, ClearanceCommand]]:
        """Process due uplinks and expired readbacks. Returns list of (flight_id, command) to apply."""
        to_apply: List[Tuple[str, ClearanceCommand]] = []

        remaining_uplinks: List[PendingUplink] = []
        for up in self.pending_uplinks:
            if sim_time >= up.execute_at:
                to_apply.append((up.flight_id, up.command))
                if up.channel == CommChannel.CPDLC:
                    self.log(sim_time, f"CPDLC WILCO <- {up.callsign}: {up.summary}")
            else:
                remaining_uplinks.append(up)
        self.pending_uplinks = remaining_uplinks

        remaining_rb: List[ReadbackEvent] = []
        for rb in self.readback_queue:
            if rb.resolved:
                continue
            if sim_time >= rb.expires_at:
                rb.resolved = True
                score.missed_readback_penalties += MISSED_READBACK_PENALTY
                to_apply.append((rb.flight_id, rb.actual_command))
                self.log(
                    sim_time,
                    f"MISSED READBACK! {rb.callsign} flying WRONG clearance: {rb.spoken_summary} (-{MISSED_READBACK_PENALTY} pts)",
                )
            else:
                remaining_rb.append(rb)
        self.readback_queue = remaining_rb

        return to_apply
