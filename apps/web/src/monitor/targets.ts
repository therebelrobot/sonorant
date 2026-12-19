// Target bands and "below target" detection for the full-screen monitor (issue #14).
//
// This lets a member set the pitch and resonance they want to hold during a
// call, and flags frames that fall below the band. It is display/orchestration
// only, and is deliberately distinct from the deferred SPL calibration flow
// (S7): no sound-pressure maths and no persistence of demographic data here.

import { PITCH_MAX_HZ, PITCH_MIN_HZ, RESONANCE_MAX_SEMITONES, RESONANCE_MIN_SEMITONES } from "../pad/pad-model.ts";

/** Sensible starting bands; the member can change them in the hidden menu. */
export const DEFAULT_TARGETS = {
  pitch: { min: 100, max: 220 },
  resonance: { min: -2, max: 2 },
};

export const TARGETS_COPY = {
  heading: "Set your targets",
  pitch: "Target pitch (Hz)",
  resonance: "Target resonance (semitones)",
  flashLabel: "Flash when below target",
  start: "Start monitoring",
  reopen: "Targets",
  belowPitch: "Pitch is below your target.",
  belowResonance: "Resonance is below your target.",
  onTarget: "Within your targets.",
  lowConfidence: "Reading is not trustworthy yet.",
};

const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

/**
 * Validate a band: both edges finite, ordered, and clamped to the pad's display
 * range. A malformed band falls back to `fallback` rather than producing a
 * target that can never be met.
 */
export function normalizeBand(band, fallback, lo, hi) {
  const min = finiteOr(band?.min, fallback.min);
  const max = finiteOr(band?.max, fallback.max);
  let low = clamp(Math.min(min, max), lo, hi);
  let high = clamp(Math.max(min, max), lo, hi);
  if (high < low) [low, high] = [high, low];
  return { min: low, max: high };
}

type Band = { min: number; max: number };
type TargetInput = { pitch?: Band; resonance?: Band };

export function normalizeTargets(input: TargetInput = {}): { pitch: Band; resonance: Band } {
  return {
    pitch: normalizeBand(input.pitch, DEFAULT_TARGETS.pitch, PITCH_MIN_HZ, PITCH_MAX_HZ),
    resonance: normalizeBand(
      input.resonance,
      DEFAULT_TARGETS.resonance,
      RESONANCE_MIN_SEMITONES,
      RESONANCE_MAX_SEMITONES,
    ),
  };
}

/** A value is below target only when it is finite and under the band's low edge. */
export function belowTarget(value, band) {
  return Number.isFinite(value) && Number.isFinite(band?.min) && value < band.min;
}

/**
 * @param {{f0Hz:number,scaleSemitones:number,trustworthy:boolean}} reading
 * @param {{pitch:object,resonance:object}} targets
 * @returns {{pitchBelow:boolean,resonanceBelow:boolean,anyBelow:boolean,usable:boolean}}
 */
export function evaluateTargets(reading, targets) {
  const usable = reading.trustworthy === true;
  const pitchBelow = usable && belowTarget(reading.f0Hz, targets.pitch);
  const resonanceBelow = usable && belowTarget(reading.scaleSemitones, targets.resonance);
  return {
    pitchBelow,
    resonanceBelow,
    anyBelow: pitchBelow || resonanceBelow,
    usable,
  };
}
