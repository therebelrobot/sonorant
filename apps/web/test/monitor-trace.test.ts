// Issue #14: the monitor's display trace uses the shared smoothing pipeline,
// treats gaps as gaps (never clamps), and marks held points stale.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  REDUCED_MOTION_STALE_ALPHA,
  buildMonitorTrace,
  traceModeNote,
} from "../src/monitor/trace.ts";

function frame(t_ms, f0_hz, scale_semitones, { f0_confidence = 0.9, formantConfidence = 0.8 } = {}) {
  return {
    t_ms,
    f0_hz,
    f0_confidence,
    scale_semitones,
    formants:
      formantConfidence > 0
        ? [{ hz: 700, bandwidth_hz: 80, confidence: formantConfidence }]
        : [],
  };
}

const liveFrames = (count, gapFrom = null, gapTo = null) =>
  Array.from({ length: count }, (_, i) => {
    const t = i * 10;
    if (gapFrom !== null && gapTo !== null && t >= gapFrom && t < gapTo) {
      return frame(t, 0, 0, { formantConfidence: 0 });
    }
    return frame(t, 220, 0);
  });

test("mode caption states the pipeline and its time constant", () => {
  assert.equal(traceModeNote(), "Smoothed, 120 ms.");
  assert.equal(traceModeNote({ mode: "none" }), "Raw frames — no smoothing.");
  assert.equal(traceModeNote({ emaTimeConstantMs: 250 }), "Smoothed, 250 ms.");
});

test("displayable frames draw live points and the text alternative states the mode", () => {
  const trace = buildMonitorTrace(liveFrames(5));
  assert.equal(trace.stale, false);
  assert.equal(trace.currentStale, false);
  assert.ok(trace.points.every((point) => point && point.stale === false && point.alpha === 1));
  assert.match(trace.textAlternative, /Smoothed, 120 ms/);
  assert.doesNotMatch(trace.textAlternative, /stale/i);
  assert.equal(trace.runs.length, 1);
  assert.equal(trace.runs[0].stale, false);
});

test("an unvoiced frame holds the last drawable value stale rather than snapping to the axis", () => {
  const frames = [
    ...liveFrames(4),
    frame(40, 0, 0, { formantConfidence: 0 }),
    frame(50, 0, 0, { formantConfidence: 0 }),
  ];
  const trace = buildMonitorTrace(frames);
  const live = trace.points[3];
  assert.ok(live && live.stale === false);
  for (const point of trace.points.slice(4)) {
    assert.ok(point, "held value is still drawable during holdMs");
    assert.equal(point.stale, true, "every held point is stale, not only the first");
    assert.ok(point.x > 0.3 && point.x < 0.7, "held mid-range pitch is not pinned to an edge");
    assert.ok(Math.abs(point.x - live.x) < 1e-9, "held value stays at the last live position");
  }
  assert.equal(trace.currentStale, true);
  assert.equal(trace.stale, true);
  assert.match(trace.textAlternative, /stale/i);
  assert.ok(
    trace.runs.some((run) => run.stale && run.points.length === 2),
    "the whole gap is one stale run",
  );
});

test("out-of-range pitch is a gap, never clamped to the top of the range", () => {
  const noHistory = buildMonitorTrace([frame(0, 3000, 0)]);
  assert.equal(noHistory.points[0], null, "out-of-range pitch with no prior value is not drawn");

  const frames = [...liveFrames(3), frame(30, 3000, 0), frame(40, 3000, 0)];
  const trace = buildMonitorTrace(frames);
  const lastLive = trace.points[2];
  assert.ok(lastLive);
  for (const point of trace.points.slice(3)) {
    assert.ok(point);
    assert.equal(point.stale, true);
    assert.ok(point.x < 0.9, "held position is the previous value, not the 1200 Hz ceiling");
    assert.ok(Math.abs(point.x - lastLive.x) < 1e-9);
  }
});

test("out-of-range resonance is a gap, never clamped to the top of the range", () => {
  const noHistory = buildMonitorTrace([frame(0, 220, 9)]);
  assert.equal(noHistory.points[0], null);

  const frames = [...liveFrames(3), frame(30, 220, 9), frame(40, 220, 9)];
  const trace = buildMonitorTrace(frames);
  const lastLive = trace.points[2];
  assert.ok(lastLive);
  for (const point of trace.points.slice(3)) {
    assert.ok(point);
    assert.equal(point.stale, true);
    assert.ok(point.y < 0.9, "held position is the previous value, not the +6 st ceiling");
    assert.ok(Math.abs(point.y - lastLive.y) < 1e-9);
  }
});

test("low-confidence frames are gaps, and a gap longer than hold+fade stops drawing", () => {
  const frames = [
    ...liveFrames(3),
    ...Array.from({ length: 120 }, (_, i) => frame(30 + i * 10, 220, 0, { f0_confidence: 0.1 })),
  ];
  const trace = buildMonitorTrace(frames);
  assert.equal(trace.points[3]?.stale, true);
  assert.equal(
    trace.points[trace.points.length - 1],
    null,
    "once holdMs + fadeMs pass the value fully disappears",
  );
});

test("a short gap is held with a fade after holdMs, and reduced motion uses a static stale marker", () => {
  const frames = [
    ...liveFrames(2),
    ...Array.from({ length: 70 }, (_, i) => frame(20 + i * 10, 0, 0, { formantConfidence: 0 })),
  ];
  const faded = buildMonitorTrace(frames);
  const stale = faded.points.filter((point) => point?.stale === true);
  assert.ok(stale.length > 0);
  const first = stale[0];
  assert.equal(first.alpha, 1, "held solid during holdMs");
  assert.ok(stale.some((point) => point.alpha < 1 && point.alpha > 0), "it fades out after holdMs");
  for (let i = 1; i < stale.length; i++) {
    assert.ok(stale[i].alpha <= stale[i - 1].alpha, "the fade only decreases");
  }

  const reduced = buildMonitorTrace(frames, { reducedMotion: true });
  const reducedStale = reduced.points.filter((point) => point?.stale === true);
  assert.ok(reducedStale.length > 0);
  for (const point of reducedStale) {
    assert.equal(point.alpha, REDUCED_MOTION_STALE_ALPHA, "no fade under reduced motion");
  }
});

test("mode none draws raw frames and still treats gaps as gaps", () => {
  const frames = [frame(0, 220, 0), frame(10, 3000, 0), frame(20, 0, 0)];
  const trace = buildMonitorTrace(frames, { smoothing: { mode: "none" } });
  assert.equal(trace.mode, "none");
  assert.equal(trace.modeNote, "Raw frames — no smoothing.");
  assert.equal(trace.points[0]?.stale, false);
  assert.equal(trace.points[1], null, "out-of-range raw value is not clamped");
  assert.equal(trace.points[2], null, "unvoiced raw value is not mapped to the axis");
});
