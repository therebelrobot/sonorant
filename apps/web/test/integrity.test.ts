// S1.3 tests: the input-integrity check reads the granted track's settings and
// warns when platform processing the app could not turn off is still applied.

import { test } from "node:test";
import assert from "node:assert/strict";

import { INTEGRITY_COPY, checkInputIntegrity, readAudioPath } from "../src/integrity.ts";

const streamWith = (settings) => ({
  getAudioTracks: () => [{ getSettings: () => settings }],
});

test("reads the audio-path properties from the first granted track", () => {
  const path = readAudioPath(
    streamWith({
      sampleRate: 48000,
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    }),
  );
  assert.deepEqual(path, {
    sampleRate: 48000,
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    voiceIsolation: null,
  });
});

test("clean settings yield no warnings, and absent settings are not a warning", () => {
  assert.deepEqual(checkInputIntegrity({ channelCount: 1, autoGainControl: false }), {
    clean: true,
    warnings: [],
  });
  assert.deepEqual(checkInputIntegrity({}), { clean: true, warnings: [] });
  assert.deepEqual(readAudioPath({ getAudioTracks: () => [] }), {
    sampleRate: null,
    channelCount: null,
    echoCancellation: null,
    noiseSuppression: null,
    autoGainControl: null,
    voiceIsolation: null,
  });
});

test("warns on each suggested processing", () => {
  assert.deepEqual(checkInputIntegrity({ autoGainControl: true }), {
    clean: false,
    warnings: ["automatic gain control"],
  });
  assert.deepEqual(
    checkInputIntegrity({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      voiceIsolation: true,
    }),
    {
      clean: false,
      warnings: [
        "echo cancellation",
        "noise suppression",
        "automatic gain control",
        "voice isolation",
      ],
    },
  );
  assert.deepEqual(checkInputIntegrity({ channelCount: 2, autoGainControl: false }), {
    clean: true,
    warnings: [],
  });
});

test("copy matches phase 6 S1.3", () => {
  assert.equal(INTEGRITY_COPY.checking, "Checking your audio input…");
  assert.equal(INTEGRITY_COPY.clean, "Input looks good.");
  assert.equal(INTEGRITY_COPY.warning.heading, "Your device is applying audio processing");
  assert.equal(
    INTEGRITY_COPY.warning.body,
    "This app cannot turn that off. Measurements that depend on level may be less accurate. You can keep going.",
  );
  assert.equal(INTEGRITY_COPY.warning.action, "Continue");
});
