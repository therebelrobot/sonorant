// Issue #14: end-of-session statistics over already-measured values.

import { test } from "node:test";
import assert from "node:assert/strict";

import { describe, sessionStats, statLine } from "../src/monitor/stats.ts";

test("describe reports all four statistics", () => {
  assert.deepEqual(describe([100, 200, 300, 400]), {
    count: 4,
    min: 100,
    average: 250,
    median: 250,
    max: 400,
  });
});

test("describe uses the middle pair for an even count", () => {
  assert.equal(describe([1, 2, 3, 4]).median, 2.5);
});

test("describe uses the middle value for an odd count", () => {
  assert.equal(describe([3, 1, 2]).median, 2);
});

test("gaps are dropped, never turned into zeros or clamps", () => {
  const stats = describe([Number.NaN, 10, Number.POSITIVE_INFINITY, 20]);
  assert.equal(stats.count, 2);
  assert.equal(stats.min, 10);
  assert.equal(stats.max, 20);
  assert.equal(stats.average, 15);
});

test("describe returns null when there is no usable data", () => {
  assert.equal(describe([]), null);
  assert.equal(describe([Number.NaN, null, undefined]), null);
});

test("sessionStats separates pitch from resonance and drops gaps", () => {
  const withFormants = (hz, scaleSemitones) => ({
    f0_hz: hz,
    scale_semitones: scaleSemitones,
    formants: [{ hz: 700, confidence: 0.8 }],
  });
  const frames = [
    withFormants(100, -1),
    withFormants(200, 3),
    withFormants(0, 0),
    withFormants(Number.NaN, Number.NaN),
  ];
  const result = sessionStats(frames);
  assert.equal(result.pitch.count, 2, "unvoiced frames are gaps, not zeros");
  assert.equal(result.pitch.max, 200);
  assert.equal(result.resonance.count, 3, "resonance is still valid on an unvoiced frame");
  assert.equal(result.resonance.min, -1);
});

test("statLine prints average, median, max and min with a sample count", () => {
  const line = statLine("Pitch", describe([100, 200, 300]), { unit: "Hz" });
  assert.match(line, /^Pitch:/);
  assert.match(line, /average 200 Hz/);
  assert.match(line, /median 200 Hz/);
  assert.match(line, /max 300 Hz/);
  assert.match(line, /min 100 Hz/);
  assert.match(line, /\(3 samples\)/);
});

test("statLine does not present missing data as zero", () => {
  assert.match(statLine("Pitch", null), /no data/);
});
