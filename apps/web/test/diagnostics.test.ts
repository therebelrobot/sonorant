// S6.1/S6.2 tests: local-only diagnostics thresholds, aggregation and the
// redacted copy blob (TDD §11).

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DIAGNOSTICS_COPY,
  DIAGNOSTICS_THRESHOLD_COPY,
  DIAGNOSTICS_THRESHOLDS,
  audioPathFromStream,
  createDiagnostics,
  diagnosticsReport,
  dropoutRatePct,
  latencyPercentiles,
  percentile,
  redactedDiagnosticsBlob,
} from "../src/diagnostics.ts";
import { FLAGS } from "../src/pad/pad-model.ts";

const frame = (over = {}) => ({
  f0_hz: 180,
  f0_confidence: 0.9,
  formants: [{ hz: 700, confidence: 0.8 }],
  flags: 0,
  ...over,
});

test("copy and thresholds match phase 6 S6.1/S6.2", () => {
  assert.equal(DIAGNOSTICS_COPY.heading, "Diagnostics");
  assert.equal(DIAGNOSTICS_COPY.localOnly, "This information stays on your device. It is never sent anywhere.");
  assert.equal(DIAGNOSTICS_COPY.copy, "Copy diagnostics");
  assert.equal(
    DIAGNOSTICS_COPY.copyHelper,
    "This includes counters, timings, and version numbers. It does not include your measurements or your audio.",
  );
  assert.equal(DIAGNOSTICS_COPY.preparing, "Preparing diagnostics\u2026");
  assert.equal(DIAGNOSTICS_COPY.copied, "Diagnostics copied.");
  assert.equal(
    DIAGNOSTICS_COPY.copyFailed,
    "Could not copy. You can select the text below and copy it yourself.",
  );

  assert.equal(DIAGNOSTICS_THRESHOLDS.latencyP95Ms, 20);
  assert.equal(DIAGNOSTICS_THRESHOLDS.dropoutRatePct, 0.5);
  assert.equal(DIAGNOSTICS_THRESHOLDS.meanFormantConfidence, 0.6);
  assert.equal(DIAGNOSTICS_THRESHOLDS.voicingConfidenceP05, 0.4);
  assert.equal(DIAGNOSTICS_THRESHOLDS.inputIntegrityWarnings, 3);

  assert.equal(
    DIAGNOSTICS_THRESHOLD_COPY.latencyP95,
    "Analysis latency p95 over 20 ms \u2014 the device is struggling. Try a lower resolution.",
  );
  assert.equal(
    DIAGNOSTICS_THRESHOLD_COPY.dropoutRate,
    "Capture dropout over 0.5% of frames \u2014 another app may be using the audio.",
  );
  assert.equal(
    DIAGNOSTICS_THRESHOLD_COPY.meanFormantConfidence,
    "Mean formant confidence below 0.6 \u2014 results are not trustworthy. Usually a mic or room problem.",
  );
  assert.equal(
    DIAGNOSTICS_THRESHOLD_COPY.voicingConfidenceP05,
    "Voicing confidence p05 below 0.4 \u2014 input or environment problem.",
  );
  assert.equal(
    DIAGNOSTICS_THRESHOLD_COPY.inputIntegrityWarnings,
    "More than 3 input-integrity warnings this session \u2014 the mic path is compromised.",
  );
});

test("percentiles and latency summaries use nearest rank and ignore non-finite values", () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(percentile([1, 2, 3, 4, 5], 0.95), 5);

  assert.equal(latencyPercentiles([]), null);
  assert.deepEqual(latencyPercentiles([5, Number.NaN, 1, 10, 2]), {
    p50: 2,
    p95: 10,
    count: 4,
  });
});

test("dropout rate is null without frames and percent otherwise", () => {
  assert.equal(dropoutRatePct({ capturedSamples: 0, droppedSamples: 0 }), null);
  assert.equal(dropoutRatePct({ capturedSamples: 995, droppedSamples: 5 }), 0.5);
  assert.equal(dropoutRatePct({ capturedSamples: 100, droppedSamples: 100 }), 50);
});

test("audio path comes from the track settings with a sample-rate fallback", () => {
  const stream = {
    getAudioTracks: () => [
      {
        getSettings: () => ({
          sampleRate: 48000,
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: true,
        }),
      },
    ],
  };
  assert.deepEqual(audioPathFromStream(stream, { sampleRate: 44100 }), {
    sampleRate: 48000,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true,
  });

  const bare = { getAudioTracks: () => [] };
  assert.deepEqual(audioPathFromStream(bare, { sampleRate: 44100 }), {
    sampleRate: 44100,
    channelCount: null,
    echoCancellation: null,
    noiseSuppression: null,
    autoGainControl: null,
  });
});

test("a fresh session says not enough data rather than faking zeros", () => {
  const diagnostics = createDiagnostics({ appVersion: "0.6.6", schemaVersion: 1 });
  const report = diagnostics.report();
  const values = Object.fromEntries(report.metrics.map((row) => [row.id, row.value]));
  assert.equal(values.latency, DIAGNOSTICS_COPY.noData);
  assert.equal(values.dropout, DIAGNOSTICS_COPY.noData);
  assert.equal(values.mean_formant, DIAGNOSTICS_COPY.noData);
  assert.equal(values.voicing_p05, DIAGNOSTICS_COPY.noData);
  assert.equal(values.integrity, "0");
  assert.equal(values.frames, "0");
  assert.deepEqual(report.warnings, []);
});

test("collector aggregates confidence, voicing p05, warnings and capture stats", () => {
  const diagnostics = createDiagnostics({ appVersion: "0.6.6", schemaVersion: 1 });
  diagnostics.setVersions({ coreVersion: "0.6.6", abiVersion: 3 });
  diagnostics.setAudioPath({
    sampleRate: 44100,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  diagnostics.addFrames(
    [
      frame({ formants: [{ hz: 700, confidence: 0.8 }, { hz: 1200, confidence: 1.0 }] }),
      frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.4 }], flags: FLAGS.CLIPPED }),
      frame({ f0_hz: 0, f0_confidence: 0, formants: [], flags: FLAGS.LOW_SNR | FLAGS.CREAK }),
      frame({ flags: FLAGS.UNCALIBRATED | FLAGS.SUBHARMONIC | FLAGS.FORMANT_UNSTABLE }),
    ],
    { latencyMs: 4, capture: { capturedSamples: 1000, droppedSamples: 0 } },
  );
  diagnostics.addFrames([frame()], {
    latencyMs: 10,
    capture: { capturedSamples: 2000, droppedSamples: 10 },
  });

  const state = diagnostics.snapshot();
  assert.equal(state.counters.framesAnalysed, 5);
  assert.equal(state.counters.inputIntegrityWarnings, 2, "only CLIPPED and LOW_SNR count as input integrity");
  assert.equal(state.counters.capturedSamples, 2000);
  assert.equal(state.counters.droppedSamples, 10);
  assert.equal(state.confidence.meanFormant, (0.8 + 1 + 0.4 + 0.8 + 0.8) / 5);
  assert.equal(state.confidence.voicingP05, 0.2, "unvoiced frames are not voicing samples");
  assert.deepEqual(state.timings, {
    latencyP50Ms: 4,
    latencyP95Ms: 10,
    captureDropoutPct: (10 / 2010) * 100,
  });
  assert.equal(state.versions.appVersion, "0.6.6");
  assert.equal(state.versions.coreVersion, "0.6.6");
  assert.equal(state.versions.abiVersion, 3);
  assert.equal(state.versions.schemaVersion, 1);

  const counts = Object.fromEntries(diagnostics.report().metrics.map((row) => [row.id, row.value]));
  assert.equal(counts.latency, "4 / 10 ms");
  assert.equal(counts.dropout, "0.5%");
  assert.equal(counts.integrity, "2");
  assert.equal(counts.processing, "Echo cancellation: no; Noise suppression: no; Auto gain control: no");
});

test("thresholds are strict: every threshold line appears only when crossed", () => {
  const atBoundary = createDiagnostics({ appVersion: "a", schemaVersion: 1 });
  atBoundary.addFrames(
    [
      frame({ f0_confidence: 0.4, formants: [{ hz: 700, confidence: 0.6 }], flags: FLAGS.CLIPPED }),
      frame({ f0_confidence: 0.4, formants: [{ hz: 700, confidence: 0.6 }], flags: FLAGS.CLIPPED }),
      frame({ f0_confidence: 0.4, formants: [{ hz: 700, confidence: 0.6 }], flags: FLAGS.CLIPPED }),
    ],
    { latencyMs: 20, capture: { capturedSamples: 995, droppedSamples: 5 } },
  );
  assert.deepEqual(atBoundary.report().warnings, []);

  const crossed = createDiagnostics({ appVersion: "a", schemaVersion: 1 });
  crossed.addFrames(
    [
      frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.5 }], flags: FLAGS.CLIPPED }),
      frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.5 }], flags: FLAGS.CLIPPED }),
      frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.5 }], flags: FLAGS.CLIPPED }),
      frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.5 }], flags: FLAGS.CLIPPED }),
    ],
    { latencyMs: 20.01, capture: { capturedSamples: 994, droppedSamples: 6 } },
  );
  crossed.addFrames([frame({ f0_confidence: 0.2, formants: [{ hz: 700, confidence: 0.5 }] })], {
    latencyMs: 30,
  });

  const warnings = crossed.report().warnings;
  assert.deepEqual(
    warnings.map((warning) => warning.id),
    [
      "latency_p95",
      "capture_dropout",
      "mean_formant_confidence",
      "voicing_confidence_p05",
      "input_integrity_warnings",
    ],
  );
  assert.deepEqual(
    warnings.map((warning) => warning.text),
    [
      DIAGNOSTICS_THRESHOLD_COPY.latencyP95,
      DIAGNOSTICS_THRESHOLD_COPY.dropoutRate,
      DIAGNOSTICS_THRESHOLD_COPY.meanFormantConfidence,
      DIAGNOSTICS_THRESHOLD_COPY.voicingConfidenceP05,
      DIAGNOSTICS_THRESHOLD_COPY.inputIntegrityWarnings,
    ],
  );
});

test("the copy blob is a redacted allowlist with no measurements or audio", () => {
  const diagnostics = createDiagnostics({ appVersion: "0.6.6", schemaVersion: 1 });
  diagnostics.setVersions({ coreVersion: "0.6.6", abiVersion: 3 });
  diagnostics.setAudioPath(audioPathFromStream({
    getAudioTracks: () => [{ getSettings: () => ({ sampleRate: 44100, channelCount: 1 }) }],
  }));
  diagnostics.addFrames(
    [frame({ f0_hz: 173, scale_semitones: -2.5, spl_db: 61.2, formants: [{ hz: 789, confidence: 0.42 }] })],
    { latencyMs: 7, capture: { capturedSamples: 512, droppedSamples: 3 } },
  );

  const report = diagnostics.report();
  assert.deepEqual(report.blob, JSON.parse(report.blobText));
  assert.deepEqual(Object.keys(report.blob).sort(), [
    "abi_version",
    "app_version",
    "audio_path",
    "core_version",
    "counters",
    "format",
    "format_version",
    "schema_version",
    "thresholds_crossed",
    "timings",
  ]);
  assert.deepEqual(Object.keys(report.blob.counters).sort(), [
    "capture_dropped_samples",
    "capture_samples",
    "frames_analysed",
    "input_integrity_warnings",
  ]);
  assert.deepEqual(Object.keys(report.blob.timings).sort(), [
    "analysis_latency_ms_p50",
    "analysis_latency_ms_p95",
    "capture_dropout_pct",
  ]);
  assert.deepEqual(Object.keys(report.blob.audio_path).sort(), [
    "auto_gain_control",
    "channel_count",
    "echo_cancellation",
    "noise_suppression",
    "sample_rate_hz",
  ]);

  const text = report.blobText;
  for (const forbidden of ["f0_hz", "formants", "spl_db", "scale_semitones", "173", "789", "61.2", "383"]) {
    assert.ok(!text.includes(forbidden), `blob must not contain ${forbidden}`);
  }

  const state = diagnostics.snapshot();
  const withExtra = { ...state, extra: { audio: "raw-bytes", measurements: [1, 2, 3] } };
  assert.equal(redactedDiagnosticsBlob(withExtra).format, "sonorant-diagnostics");
  assert.ok(!JSON.stringify(redactedDiagnosticsBlob(withExtra)).includes("raw-bytes"));
  assert.deepEqual(Object.keys(redactedDiagnosticsBlob(withExtra)).sort(), Object.keys(report.blob).sort());
});

test("report is a pure function of the snapshot", () => {
  const state = createDiagnostics({ appVersion: "0.6.6", schemaVersion: 1 }).snapshot();
  assert.deepEqual(diagnosticsReport(state).warnings, []);
  assert.equal(diagnosticsReport(state).blob.app_version, "0.6.6");
});
