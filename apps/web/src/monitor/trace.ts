// Display trace for the full-screen monitor (issue #14).
//
// Presentation only: the shared display-smoothing pipeline lives once in
// `sonorant-react` (`docs/rules/visualization-smoothing.md`), and this module
// feeds it the raw core frames and turns its display positions into a drawable
// trace. It contains no acoustic maths and never changes a reading: the numeric
// values and end-of-session statistics stay raw.
//
// Unvoiced, low-confidence and out-of-range frames are gaps, never clamps. The
// last displayable value is held and then faded, and every held point is marked
// stale for its whole duration so it cannot be read as a measurement.

import {
  SMOOTHING_DEFAULTS,
  smoothSeries,
  withDefaults,
} from "../../../../packages/sonorant-react/src/smoothing.ts";
import {
  PITCH_MAX_HZ,
  PITCH_MIN_HZ,
  RESONANCE_MAX_SEMITONES,
  RESONANCE_MIN_SEMITONES,
  TRUST_FORMANT_CONFIDENCE,
  TRUST_VOICING_CONFIDENCE,
  mapPitch,
  mapResonance,
  meanFormantConfidence,
} from "../pad/pad-model.ts";

export const MONITOR_SMOOTHING = SMOOTHING_DEFAULTS;

/** Reduced-motion stale alpha: a static marker, never a fade. */
export const REDUCED_MOTION_STALE_ALPHA = 0.35;

/** Caption stating which mode the trace is in. */
export function traceModeNote(options = {}) {
  const opts = withDefaults(options);
  return opts.mode === "none"
    ? "Raw frames — no smoothing."
    : `Smoothed, ${opts.emaTimeConstantMs} ms.`;
}

/** Accessible description of the trace, including mode and stale state. */
export function traceTextAlternative({ modeNote, stale }) {
  const base = `Live pitch by resonance graph. Pitch runs across, resonance runs up. ${modeNote}`;
  return stale
    ? `${base} Dashed, hollow stretches marked "stale" are held across a gap where no clear voice was detected; they are not measurements.`
    : base;
}

/**
 * Build the monitor's display trace from raw frame objects.
 *
 * Returns `null` for points that cannot be drawn (a gap that has fully faded),
 * and a point `{ t_ms, x, y, stale, alpha }` with normalised `x`/`y` otherwise.
 * `runs` splits the trace where the stale state changes so held segments can be
 * drawn dashed and marked stale, and `alpha` fades a held segment after
 * `holdMs` unless `reducedMotion` asks for the static marker.
 *
 * @param {Array<object>} frames
 * @param {{smoothing?: object, reducedMotion?: boolean}} [options]
 */
export function buildMonitorTrace(frames, { smoothing = {}, reducedMotion = false } = {}) {
  const opts = withDefaults(smoothing);
  const modeNote = traceModeNote(smoothing);

  const pitchSeries = smoothSeries(
    frames.map((frame) => ({
      t_ms: frame.t_ms,
      value: frame.f0_hz,
      confidence: frame.f0_confidence,
    })),
    {
      ...smoothing,
      range: [PITCH_MIN_HZ, PITCH_MAX_HZ],
      minConfidence: TRUST_VOICING_CONFIDENCE,
    },
  );
  const resonanceSeries = smoothSeries(
    frames.map((frame) => ({
      t_ms: frame.t_ms,
      value: frame.scale_semitones,
      confidence: meanFormantConfidence(frame),
    })),
    {
      ...smoothing,
      range: [RESONANCE_MIN_SEMITONES, RESONANCE_MAX_SEMITONES],
      minConfidence: TRUST_FORMANT_CONFIDENCE,
    },
  );

  let lastLiveT = Number.NEGATIVE_INFINITY;
  const points = frames.map((frame, index) => {
    const pitch = pitchSeries[index];
    const resonance = resonanceSeries[index];
    if (!pitch || !resonance) return null;
    // A held value can still be finite on one channel while the other has fully
    // faded; if either is not finite there is no drawable point.
    if (!Number.isFinite(pitch.value) || !Number.isFinite(resonance.value)) return null;
    const stale = pitch.stale || resonance.stale;
    let alpha = 1;
    if (!stale) {
      lastLiveT = frame.t_ms;
    } else if (reducedMotion) {
      alpha = REDUCED_MOTION_STALE_ALPHA;
    } else {
      const ageMs = frame.t_ms - lastLiveT;
      alpha =
        ageMs <= opts.holdMs
          ? 1
          : Math.max(0, 1 - (ageMs - opts.holdMs) / Math.max(1, opts.fadeMs));
    }
    return {
      t_ms: frame.t_ms,
      // Only displayable, in-range values reach the mapping, so its clamp is a
      // no-op: an out-of-range frame was a gap, never pinned to the axis edge.
      x: mapPitch(pitch.value),
      y: mapResonance(resonance.value),
      stale,
      alpha,
    };
  });

  const runs = [];
  let run = [];
  let runStale = false;
  const flush = () => {
    if (run.length > 0) runs.push({ points: run, stale: runStale });
    run = [];
  };
  for (const point of points) {
    if (!point) {
      flush();
      continue;
    }
    if (run.length > 0 && point.stale !== runStale) flush();
    runStale = point.stale;
    run.push(point);
  }
  flush();

  const last = points[points.length - 1] ?? null;
  const stale = points.some((point) => point?.stale === true);
  return {
    points,
    runs,
    mode: opts.mode,
    modeNote,
    stale,
    currentStale: last?.stale === true,
    textAlternative: traceTextAlternative({ modeNote, stale }),
  };
}
