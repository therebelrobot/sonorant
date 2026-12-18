// Local-only diagnostics (phase 6 S6.1, S6.2; TDD §11).
//
// Nothing here is transmitted and nothing here is a measurement. Counters,
// timings, confidence aggregates, versions and audio-path settings are collected
// locally; the copy action builds a redacted JSON blob from an explicit allowlist
// so measurements and audio cannot leak into it.

import { FLAGS } from "./pad/pad-model.ts";

export const DIAGNOSTICS_THRESHOLDS = {
  latencyP95Ms: 20,
  dropoutRatePct: 0.5,
  meanFormantConfidence: 0.6,
  voicingConfidenceP05: 0.4,
  inputIntegrityWarnings: 3,
};

/** The exact copy from phase 6 (S6.1, S6.2). */
export const DIAGNOSTICS_COPY = {
  heading: "Diagnostics",
  localOnly: "This information stays on your device. It is never sent anywhere.",
  copy: "Copy diagnostics",
  copyHelper:
    "This includes counters, timings, and version numbers. It does not include your measurements or your audio.",
  preparing: "Preparing diagnostics\u2026",
  copied: "Diagnostics copied.",
  copyFailed: "Could not copy. You can select the text below and copy it yourself.",
  noData: "Not enough data yet.",
  unknown: "Unknown",
};

export const DIAGNOSTICS_THRESHOLD_COPY = {
  latencyP95:
    "Analysis latency p95 over 20 ms \u2014 the device is struggling. Try a lower resolution.",
  dropoutRate:
    "Capture dropout over 0.5% of frames \u2014 another app may be using the audio.",
  meanFormantConfidence:
    "Mean formant confidence below 0.6 \u2014 results are not trustworthy. Usually a mic or room problem.",
  voicingConfidenceP05:
    "Voicing confidence p05 below 0.4 \u2014 input or environment problem.",
  inputIntegrityWarnings:
    "More than 3 input-integrity warnings this session \u2014 the mic path is compromised.",
};

const INPUT_INTEGRITY_MASK = FLAGS.CLIPPED | FLAGS.LOW_SNR;

const round = (value, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/** Nearest-rank percentile of an already-sorted array. Null when empty. */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index];
}

/** p50/p95 of the finite latency samples, or null when there are none. */
export function latencyPercentiles(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return { p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), count: sorted.length };
}

/** Dropout percent of capture frames, or null when no frames were observed. */
export function dropoutRatePct({ capturedSamples = 0, droppedSamples = 0 } = {}) {
  if (!Number.isFinite(capturedSamples) || !Number.isFinite(droppedSamples)) return null;
  const total = capturedSamples + droppedSamples;
  if (total <= 0) return null;
  return (droppedSamples / total) * 100;
}

/** The audio path the browser reports after permission was granted. */
export function audioPathFromStream(stream, { sampleRate = null } = {}) {
  const track = stream?.getAudioTracks?.()[0];
  const settings = track?.getSettings?.() ?? {};
  const rate = Number.isFinite(settings.sampleRate)
    ? settings.sampleRate
    : Number.isFinite(sampleRate)
      ? sampleRate
      : null;
  return {
    sampleRate: rate,
    channelCount: Number.isFinite(settings.channelCount) ? settings.channelCount : null,
    echoCancellation: typeof settings.echoCancellation === "boolean" ? settings.echoCancellation : null,
    noiseSuppression: typeof settings.noiseSuppression === "boolean" ? settings.noiseSuppression : null,
    autoGainControl: typeof settings.autoGainControl === "boolean" ? settings.autoGainControl : null,
  };
}

const boolText = (value) => (value === true ? "yes" : value === false ? "no" : "unknown");

/** Collects local session diagnostics and produces the panel report + copy blob. */
export function createDiagnostics({ appVersion = "unknown", schemaVersion = null } = {}) {
  let framesAnalysed = 0;
  let formantSum = 0;
  let formantCount = 0;
  const voicingConfidences = [];
  let inputIntegrityWarnings = 0;
  const latencies = [];
  let capturedSamples = 0;
  let droppedSamples = 0;
  let coreVersion = "unknown";
  let abiVersion = null;
  let audioPath = {
    sampleRate: null,
    channelCount: null,
    echoCancellation: null,
    noiseSuppression: null,
    autoGainControl: null,
  };

  function addFrames(
    frames,
    meta: { latencyMs?: number; capture?: { capturedSamples?: number; droppedSamples?: number } } = {},
  ) {
    for (const frame of frames ?? []) {
      framesAnalysed += 1;
      for (const formant of frame.formants ?? []) {
        if (formant && formant.hz > 0 && Number.isFinite(formant.confidence)) {
          formantSum += formant.confidence;
          formantCount += 1;
        }
      }
      if (frame.f0_hz > 0 && Number.isFinite(frame.f0_confidence)) {
        voicingConfidences.push(frame.f0_confidence);
      }
      if (((frame.flags ?? 0) & INPUT_INTEGRITY_MASK) !== 0) inputIntegrityWarnings += 1;
    }
    if (Number.isFinite(meta.latencyMs)) latencies.push(meta.latencyMs);
    if (meta.capture) {
      if (Number.isFinite(meta.capture.capturedSamples)) {
        capturedSamples = Math.max(capturedSamples, meta.capture.capturedSamples);
      }
      if (Number.isFinite(meta.capture.droppedSamples)) {
        droppedSamples = Math.max(droppedSamples, meta.capture.droppedSamples);
      }
    }
  }

  function snapshot() {
    const latency = latencyPercentiles(latencies);
    const sortedVoicing = [...voicingConfidences].sort((a, b) => a - b);
    return {
      counters: { framesAnalysed, inputIntegrityWarnings, capturedSamples, droppedSamples },
      timings: {
        latencyP50Ms: latency?.p50 ?? null,
        latencyP95Ms: latency?.p95 ?? null,
        captureDropoutPct: dropoutRatePct({ capturedSamples, droppedSamples }),
      },
      confidence: {
        meanFormant: formantCount > 0 ? formantSum / formantCount : null,
        voicingP05: percentile(sortedVoicing, 0.05),
      },
      versions: { appVersion, coreVersion, abiVersion, schemaVersion },
      audioPath: { ...audioPath },
    };
  }

  return {
    addFrames,
    setVersions(
      { coreVersion: nextCore, abiVersion: nextAbi }: { coreVersion?: string; abiVersion?: number | null } = {},
    ) {
      if (typeof nextCore === "string" && nextCore) coreVersion = nextCore;
      if (Number.isFinite(nextAbi)) abiVersion = nextAbi;
    },
    setAudioPath(path: Record<string, unknown> = {}) {
      for (const key of Object.keys(audioPath)) {
        if (key in path && path[key] !== undefined) audioPath[key] = path[key];
      }
    },
    snapshot,
    report() {
      return diagnosticsReport(snapshot());
    },
    redactedText() {
      return JSON.stringify(redactedDiagnosticsBlob(snapshot()), null, 2);
    },
  };
}

function crossedThresholds(state) {
  const { timings, confidence, counters } = state;
  const warnings = [];
  if (timings.latencyP95Ms !== null && timings.latencyP95Ms > DIAGNOSTICS_THRESHOLDS.latencyP95Ms) {
    warnings.push({ id: "latency_p95", text: DIAGNOSTICS_THRESHOLD_COPY.latencyP95 });
  }
  if (timings.captureDropoutPct !== null && timings.captureDropoutPct > DIAGNOSTICS_THRESHOLDS.dropoutRatePct) {
    warnings.push({ id: "capture_dropout", text: DIAGNOSTICS_THRESHOLD_COPY.dropoutRate });
  }
  if (
    confidence.meanFormant !== null &&
    confidence.meanFormant < DIAGNOSTICS_THRESHOLDS.meanFormantConfidence
  ) {
    warnings.push({ id: "mean_formant_confidence", text: DIAGNOSTICS_THRESHOLD_COPY.meanFormantConfidence });
  }
  if (
    confidence.voicingP05 !== null &&
    confidence.voicingP05 < DIAGNOSTICS_THRESHOLDS.voicingConfidenceP05
  ) {
    warnings.push({ id: "voicing_confidence_p05", text: DIAGNOSTICS_THRESHOLD_COPY.voicingConfidenceP05 });
  }
  if (counters.inputIntegrityWarnings > DIAGNOSTICS_THRESHOLDS.inputIntegrityWarnings) {
    warnings.push({ id: "input_integrity_warnings", text: DIAGNOSTICS_THRESHOLD_COPY.inputIntegrityWarnings });
  }
  return warnings;
}

/** The panel's text rows and threshold warnings. */
export function diagnosticsReport(state) {
  const { counters, timings, confidence, versions, audioPath } = state;
  const noData = DIAGNOSTICS_COPY.noData;
  const unknown = DIAGNOSTICS_COPY.unknown;
  const latency =
    timings.latencyP50Ms !== null && timings.latencyP95Ms !== null
      ? `${round(timings.latencyP50Ms, 1)} / ${round(timings.latencyP95Ms, 1)} ms`
      : noData;
  const dropout =
    timings.captureDropoutPct !== null ? `${round(timings.captureDropoutPct, 2)}%` : noData;
  const meanFormant = confidence.meanFormant !== null ? confidence.meanFormant.toFixed(2) : noData;
  const voicingP05 = confidence.voicingP05 !== null ? confidence.voicingP05.toFixed(2) : noData;
  const sampleRate = Number.isFinite(audioPath.sampleRate) ? `${audioPath.sampleRate} Hz` : unknown;
  const channelCount = Number.isFinite(audioPath.channelCount)
    ? String(audioPath.channelCount)
    : unknown;
  const processing = `Echo cancellation: ${boolText(audioPath.echoCancellation)}; Noise suppression: ${boolText(audioPath.noiseSuppression)}; Auto gain control: ${boolText(audioPath.autoGainControl)}`;

  const metrics = [
    { id: "latency", label: "Analysis latency p50 / p95", value: latency },
    { id: "dropout", label: "Capture dropout rate", value: dropout },
    { id: "mean_formant", label: "Mean formant confidence", value: meanFormant },
    { id: "voicing_p05", label: "Voicing confidence p05", value: voicingP05 },
    { id: "integrity", label: "Input-integrity warnings", value: String(counters.inputIntegrityWarnings) },
    { id: "frames", label: "Frames analysed", value: String(counters.framesAnalysed) },
    { id: "app_version", label: "App version", value: versions.appVersion ?? unknown },
    { id: "core_version", label: "Core version", value: versions.coreVersion ?? unknown },
    {
      id: "abi_version",
      label: "ABI version",
      value: versions.abiVersion !== null ? String(versions.abiVersion) : unknown,
    },
    {
      id: "schema_version",
      label: "Schema version",
      value: versions.schemaVersion !== null ? String(versions.schemaVersion) : unknown,
    },
    { id: "sample_rate", label: "Sample rate", value: sampleRate },
    { id: "channels", label: "Channel count", value: channelCount },
    { id: "processing", label: "Processing applied", value: processing },
  ];

  return {
    metrics,
    warnings: crossedThresholds(state),
    blob: redactedDiagnosticsBlob(state),
    blobText: JSON.stringify(redactedDiagnosticsBlob(state), null, 2),
  };
}

/**
 * The support blob: an explicit allowlist of counters, timings, versions and
 * audio-path configuration. No measurements and no audio can enter it.
 */
export function redactedDiagnosticsBlob(state) {
  const warnings = crossedThresholds(state);
  return {
    format: "sonorant-diagnostics",
    format_version: 1,
    app_version: state.versions.appVersion,
    core_version: state.versions.coreVersion,
    abi_version: state.versions.abiVersion,
    schema_version: state.versions.schemaVersion,
    audio_path: {
      sample_rate_hz: state.audioPath.sampleRate,
      channel_count: state.audioPath.channelCount,
      echo_cancellation: state.audioPath.echoCancellation,
      noise_suppression: state.audioPath.noiseSuppression,
      auto_gain_control: state.audioPath.autoGainControl,
    },
    counters: {
      frames_analysed: state.counters.framesAnalysed,
      input_integrity_warnings: state.counters.inputIntegrityWarnings,
      capture_samples: state.counters.capturedSamples,
      capture_dropped_samples: state.counters.droppedSamples,
    },
    timings: {
      analysis_latency_ms_p50:
        state.timings.latencyP50Ms === null ? null : round(state.timings.latencyP50Ms, 2),
      analysis_latency_ms_p95:
        state.timings.latencyP95Ms === null ? null : round(state.timings.latencyP95Ms, 2),
      capture_dropout_pct:
        state.timings.captureDropoutPct === null ? null : round(state.timings.captureDropoutPct, 2),
    },
    thresholds_crossed: warnings.map((warning) => warning.id),
  };
}
