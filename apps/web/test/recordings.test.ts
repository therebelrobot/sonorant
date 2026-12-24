// S5.3/S3.2 tests: recording filenames, WAV readback and display-only waveform
// peaks for the A/B comparison.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseWavFloat32,
  recordingFileName,
  waveformPeaks,
} from "../src/store/recordings.ts";
import { COMPARE_COPY, toComparisonViewModel } from "../src/store/history.ts";
import { wavHeader } from "../src/store/wav.ts";

function wavBytes(samples, sampleRate = 44100) {
  const header = wavHeader(sampleRate, samples.length * 4);
  const body = new Uint8Array(new Float32Array(samples).buffer);
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

test("recording filenames are deterministic and tied to the session id", () => {
  assert.equal(recordingFileName("s-123"), "recording-s-123.wav");
  assert.equal(recordingFileName("s-123"), recordingFileName("s-123"));
  assert.notEqual(recordingFileName("s-123"), recordingFileName("s-124"));
  assert.equal(recordingFileName("a/b"), "recording-a_b.wav");
  assert.equal(recordingFileName(""), "recording-session.wav");
});

test("parses the app's float WAV back into samples", () => {
  const parsed = parseWavFloat32(wavBytes([0.25, -0.5, 0.75], 48000));
  assert.equal(parsed.sampleRate, 48000);
  assert.equal(parsed.samples.length, 3);
  assert.deepEqual(Array.from(parsed.samples), [0.25, -0.5, 0.75]);
});

test("missing, empty, truncated and non-WAV bytes are rejected", () => {
  assert.equal(parseWavFloat32(null), null);
  assert.equal(parseWavFloat32(new Uint8Array(0)), null);
  assert.equal(parseWavFloat32(new Uint8Array(20)), null);
  assert.equal(parseWavFloat32(new Uint8Array(64)), null);

  const valid = wavBytes([0.1, 0.2, 0.3, 0.4]);
  assert.equal(parseWavFloat32(valid.subarray(0, valid.length - 4)), null);

  const zeroData = wavHeader(44100, 0);
  assert.equal(parseWavFloat32(zeroData), null);

  const wrongFormat = new Uint8Array(valid);
  wrongFormat[20] = 1;
  wrongFormat[21] = 0;
  assert.equal(parseWavFloat32(wrongFormat), null);
});

test("waveform peaks are a display envelope within the unit range", () => {
  const peaks = waveformPeaks(new Float32Array([0, 0.5, -1, 2, 0.25, -0.25]), 3);
  assert.equal(peaks.length, 3);
  assert.deepEqual(peaks[0], { min: 0, max: 0.5 });
  assert.deepEqual(peaks[1], { min: -1, max: 1 });
  assert.ok(peaks.every((p) => p.min >= -1 && p.max <= 1));
  assert.deepEqual(waveformPeaks(new Float32Array(), 4), []);
});

const goodSummary = () => ({
  duration_ms: 1000,
  f0: { median: 180 },
  scale_semitones: { median: -1 },
  confidence: { mean_formant: 0.8, voicing_p05: 0.5 },
});

test("the no-audio caveat follows actual per-side audio presence", () => {
  const both = toComparisonViewModel(
    { summary: goodSummary(), hasAudio: true },
    { summary: goodSummary(), hasAudio: true },
  );
  assert.deepEqual(both.caveats, []);

  const one = toComparisonViewModel(
    { summary: goodSummary(), hasAudio: true },
    { summary: goodSummary(), hasAudio: false },
  );
  assert.deepEqual(one.caveats, [COMPARE_COPY.noAudio]);

  const neither = toComparisonViewModel(
    { summary: goodSummary(), hasAudio: false },
    { summary: goodSummary(), hasAudio: false },
  );
  assert.deepEqual(neither.caveats, [COMPARE_COPY.noAudio]);
});
