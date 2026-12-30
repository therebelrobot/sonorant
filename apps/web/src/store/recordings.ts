// Recording filenames and the readback used by the A/B comparison (S5.3/S3.2).
//
// The worker writes opt-in recordings to OPFS under a name derived from the
// stored session id, so the comparison can later find the same session's audio.
// Parsing here only decodes the app's own 32-bit float mono WAV for display and
// computes waveform envelope peaks. No acoustic measurement, smoothing or
// re-analysis happens in TypeScript.

import { WAV_HEADER_BYTES } from "./wav.ts";

const FORMAT_IEEE_FLOAT = 3;

/** Deterministic OPFS filename for an opt-in recording of `sessionId`. */
export function recordingFileName(sessionId) {
  const safe = String(sessionId ?? "").replace(/[^A-Za-z0-9._-]/g, "_");
  return `recording-${safe || "session"}.wav`;
}

function fourcc(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/**
 * Decode the app's WAV writer output into `{ sampleRate, samples }`, or null
 * when the bytes are missing, truncated, empty or not that format.
 */
export function parseWavFloat32(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (data.length < WAV_HEADER_BYTES) return null;

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (fourcc(view, 0) !== "RIFF" || fourcc(view, 8) !== "WAVE" || fourcc(view, 12) !== "fmt ") {
    return null;
  }

  const format = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bits = view.getUint16(34, true);
  if (format !== FORMAT_IEEE_FLOAT || channels !== 1 || bits !== 32 || sampleRate <= 0) {
    return null;
  }
  if (fourcc(view, 36) !== "data") return null;

  const dataBytes = view.getUint32(40, true);
  if (dataBytes === 0 || dataBytes % 4 !== 0) return null;
  if (WAV_HEADER_BYTES + dataBytes > data.length) return null;

  const slice = data.slice(WAV_HEADER_BYTES, WAV_HEADER_BYTES + dataBytes);
  return { sampleRate, samples: new Float32Array(slice.buffer, slice.byteOffset, slice.byteLength / 4) };
}

/** Display-only min/max envelope per bucket for drawing a waveform trace. */
export function waveformPeaks(samples, buckets = 128) {
  if (!samples || samples.length === 0 || buckets <= 0) return [];
  const count = Math.max(1, Math.floor(buckets));
  const size = samples.length / count;
  const peaks = [];
  for (let bucket = 0; bucket < count; bucket += 1) {
    const start = Math.floor(bucket * size);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((bucket + 1) * size)));
    let min = Infinity;
    let max = -Infinity;
    for (let i = start; i < end; i += 1) {
      const value = samples[i];
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (!Number.isFinite(min)) {
      peaks.push({ min: 0, max: 0 });
    } else {
      peaks.push({ min: Math.max(-1, min), max: Math.min(1, max) });
    }
  }
  return peaks;
}
