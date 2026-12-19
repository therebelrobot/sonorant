// End-of-session statistics for the full-screen monitor (issue #14).
//
// These are descriptive statistics over values already measured by the Rust
// core (f0_hz and scale_semitones). Aggregating measured values for a written
// summary is a display concern, not acoustic maths — no acoustic computation
// lives here. Gaps (unvoiced / non-finite frames) are dropped, never treated as
// zero, never clamped and never interpolated across.

/**
 * Min / average / median / max of the finite values in `values`.
 * Returns null when there is no usable data, so callers can say "no data"
 * rather than presenting a misleading zero.
 *
 * @param {number[]} values
 * @returns {{count:number,min:number,average:number,median:number,max:number}|null}
 */
export function describe(values) {
  const present = values.filter((v) => Number.isFinite(v));
  if (present.length === 0) return null;

  const sorted = [...present].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const total = present.reduce((sum, v) => sum + v, 0);

  return {
    count: present.length,
    min: sorted[0],
    average: total / present.length,
    median,
    max: sorted[sorted.length - 1],
  };
}

/**
 * @param {{f0_hz:number,scale_semitones:number}[]} frames
 * @returns {{pitch:object|null,resonance:object|null}}
 */
export function sessionStats(frames) {
  const pitch = [];
  const resonance = [];
  for (const frame of frames) {
    if (Number.isFinite(frame.f0_hz) && frame.f0_hz > 0) pitch.push(frame.f0_hz);
    const hasFormants = (frame.formants ?? []).some((f) => f.hz > 0);
    if (hasFormants && Number.isFinite(frame.scale_semitones)) {
      resonance.push(frame.scale_semitones);
    }
  }
  return { pitch: describe(pitch), resonance: describe(resonance) };
}

export const STATS_COPY = {
  emptyPitch: "Pitch: no clear voice was detected in this session.",
  emptyResonance: "Resonance: no resonance was measured in this session.",
  pitchLabel: "Pitch",
  resonanceLabel: "Resonance",
  unit: "Hz",
  resonanceUnit: "semitones",
};

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Render one channel's statistics as a readable line for the screen-reader
 * summary. Values are rounded for display only; `describe` keeps full precision.
 */
export function statLine(label, stats, { unit = "", digits = 0 } = {}) {
  if (!stats) return `${label}: no data.`;
  const suffix = unit ? ` ${unit}` : "";
  const parts = [
    `average ${round(stats.average, digits)}${suffix}`,
    `median ${round(stats.median, digits)}${suffix}`,
    `max ${round(stats.max, digits)}${suffix}`,
    `min ${round(stats.min, digits)}${suffix}`,
  ];
  return `${label}: ${parts.join("; ")} (${stats.count} samples).`;
}
