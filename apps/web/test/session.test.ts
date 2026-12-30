// Session voice state tests (phase 6 §4.2 gap: silence).

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  NO_VOICE_COPY,
  SessionVoiceState,
  hasVoicedFrame,
  noVoiceStatus,
  sessionVoiceState,
} from "../src/store/session.ts";

const frame = (over = {}) => ({
  t_ms: 0,
  f0_hz: 180,
  f0_confidence: 0.9,
  ...over,
});

test("an empty frame list is empty, not unvoiced", () => {
  assert.equal(sessionVoiceState([]), SessionVoiceState.EMPTY);
  assert.equal(sessionVoiceState(null), SessionVoiceState.EMPTY);
  assert.equal(hasVoicedFrame([]), false);
});

test("a session with only unvoiced frames is unvoiced", () => {
  const frames = [frame({ f0_hz: 0 }), frame({ f0_hz: -1 }), frame({ f0_hz: Number.NaN })];
  assert.equal(sessionVoiceState(frames), SessionVoiceState.UNVOICED);
  assert.equal(hasVoicedFrame(frames), false);
});

test("one voiced frame makes the session voiced", () => {
  const frames = [frame({ f0_hz: 0 }), frame({ f0_hz: 150 }), frame({ f0_hz: -1 })];
  assert.equal(sessionVoiceState(frames), SessionVoiceState.VOICED);
  assert.equal(hasVoicedFrame(frames), true);
});

test("the no-voice status is plain text and distinct from the empty-session message", () => {
  const text = noVoiceStatus();
  assert.match(text, /No voiced sound was captured/);
  assert.match(text, /nothing was saved/);
  assert.ok(!/Nothing to save \(history may be off/.test(text));
  assert.equal(text, `${NO_VOICE_COPY.heading} ${NO_VOICE_COPY.body}`);
});
