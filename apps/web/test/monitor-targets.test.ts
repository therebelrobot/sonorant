// Issue #14: target bands and below-target detection.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_TARGETS,
  belowTarget,
  evaluateTargets,
  normalizeBand,
  normalizeTargets,
} from "../src/monitor/targets.ts";

test("normalizeBand keeps a valid band in order", () => {
  assert.deepEqual(normalizeBand({ min: 100, max: 220 }, DEFAULT_TARGETS.pitch, 60, 1200), {
    min: 100,
    max: 220,
  });
});

test("normalizeBand orders reversed edges", () => {
  assert.deepEqual(normalizeBand({ min: 220, max: 100 }, DEFAULT_TARGETS.pitch, 60, 1200), {
    min: 100,
    max: 220,
  });
});

test("normalizeBand clamps to the display range", () => {
  assert.deepEqual(normalizeBand({ min: 0, max: 9999 }, DEFAULT_TARGETS.pitch, 60, 1200), {
    min: 60,
    max: 1200,
  });
});

test("normalizeBand falls back on malformed input", () => {
  assert.deepEqual(normalizeBand({ min: Number.NaN, max: null }, DEFAULT_TARGETS.pitch, 60, 1200), {
    min: 100,
    max: 220,
  });
});

test("normalizeTargets applies defaults to a missing input", () => {
  assert.deepEqual(normalizeTargets(), {
    pitch: { min: 100, max: 220 },
    resonance: { min: -2, max: 2 },
  });
});

test("belowTarget needs a finite value and a finite low edge", () => {
  assert.equal(belowTarget(90, { min: 100, max: 220 }), true);
  assert.equal(belowTarget(150, { min: 100, max: 220 }), false);
  assert.equal(belowTarget(Number.NaN, { min: 100, max: 220 }), false);
  assert.equal(belowTarget(90, null), false);
});

test("evaluateTargets ignores untrustworthy readings", () => {
  const state = evaluateTargets(
    { f0Hz: 90, scaleSemitones: -5, trustworthy: false },
    normalizeTargets(),
  );
  assert.equal(state.pitchBelow, false);
  assert.equal(state.resonanceBelow, false);
  assert.equal(state.anyBelow, false);
  assert.equal(state.usable, false);
});

test("evaluateTargets flags both channels below their band", () => {
  const state = evaluateTargets(
    { f0Hz: 90, scaleSemitones: -3, trustworthy: true },
    normalizeTargets(),
  );
  assert.equal(state.pitchBelow, true);
  assert.equal(state.resonanceBelow, true);
  assert.equal(state.anyBelow, true);
  assert.equal(state.usable, true);
});

test("evaluateTargets reports on-target when both readings are finite and inside", () => {
  const state = evaluateTargets(
    { f0Hz: 150, scaleSemitones: 0, trustworthy: true },
    normalizeTargets(),
  );
  assert.equal(state.anyBelow, false);
  assert.equal(state.usable, true);
});

test("evaluateTargets treats a missing channel as a gap, not a below-target value", () => {
  const state = evaluateTargets(
    { f0Hz: Number.NaN, scaleSemitones: 0, trustworthy: true },
    normalizeTargets(),
  );
  assert.equal(state.pitchBelow, false);
  assert.equal(state.resonanceBelow, false);
});
