// Session-level voice outcome (TDD §4.1; phase 6 §4.2 gap: silence).
//
// A session whose captured frames are all unvoiced is a distinct outcome, not an
// empty session. `f0_hz <= 0.0` means unvoiced; the core already decides that.

export const NO_VOICE_COPY = {
  heading: "No voiced sound was captured.",
  body: "Nothing in this session was voiced, so nothing was saved. Try speaking a little longer or a little louder.",
};

export const SessionVoiceState = {
  EMPTY: "empty",
  UNVOICED: "unvoiced",
  VOICED: "voiced",
};

/** True when at least one frame has a voiced pitch (`f0_hz > 0`). */
export function hasVoicedFrame(frames) {
  return (frames ?? []).some((frame) => frame?.f0_hz > 0);
}

/** Classify the frames captured in this session. */
export function sessionVoiceState(frames) {
  if (!frames || frames.length === 0) return SessionVoiceState.EMPTY;
  return hasVoicedFrame(frames) ? SessionVoiceState.VOICED : SessionVoiceState.UNVOICED;
}

/** The plain-language status shown when a session finishes with no voiced sound. */
export function noVoiceStatus() {
  return `${NO_VOICE_COPY.heading} ${NO_VOICE_COPY.body}`;
}
