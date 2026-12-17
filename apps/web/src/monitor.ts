// Full-screen glanceable monitor page (issue #14). DOM wiring only: the pure
// logic lives in monitor/stats.ts and monitor/targets.ts, and every acoustic
// value comes from the Rust core through the shared capture pipeline.

import { COPY, isSecure, openMicrophone } from "./capture.ts";
import { startCapture } from "./capture-shim.ts";
import { FRAME_WORDS, decodeFrames } from "./vendor/sonorant/dist/index.js";
import { PadView } from "./pad/pad-view.ts";
import { confidenceBand, isTrustworthy, prefersReducedMotion } from "./pad/pad-model.ts";
import { isEnabled } from "./flags.ts";
import {
  DEFAULT_TARGETS,
  TARGETS_COPY,
  evaluateTargets,
  normalizeTargets,
} from "./monitor/targets.ts";
import { STATS_COPY, sessionStats, statLine } from "./monitor/stats.ts";

const el = (id) => document.getElementById(id);
const MAX_SESSION_FRAMES = 20000;
const FLASH_CLASS = "flashing";

let pipeline = null;
let pad = null;
let targets = normalizeTargets();
let flashEnabled = false;
let sessionFrames = [];
let framesSeen = 0;
let monitoring = false;
let wakeLock = null;

function setWakeNote(text) {
  const node = el("monitor-wake");
  if (node) node.textContent = text;
}

async function acquireWakeLock() {
  if (!("wakeLock" in navigator) || !navigator.wakeLock?.request) {
    setWakeNote("This browser cannot keep the screen awake automatically.");
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    setWakeNote("The screen will stay awake while this session is active.");
    wakeLock.addEventListener?.("release", () => {
      wakeLock = null;
      if (monitoring) setWakeNote("Screen wake was paused; it resumes when you return here.");
    });
  } catch {
    setWakeNote("The screen could not be kept awake automatically.");
  }
}

function releaseWakeLock() {
  const lock = wakeLock;
  wakeLock = null;
  lock?.release?.().catch(() => {});
}

async function enterFullscreen() {
  try {
    await document.documentElement.requestFullscreen?.();
  } catch {
    // Fullscreen is an enhancement; monitoring works without it.
  }
}

async function exitFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen?.();
  } catch {
    // Already out of fullscreen.
  }
}

function renderReading(frame) {
  const pitchNode = el("current-pitch");
  const resonanceNode = el("current-resonance");
  const hasPitch = Number.isFinite(frame.f0_hz) && frame.f0_hz > 0;
  const presentFormants = (frame.formants ?? []).filter((f) => f.hz > 0);
  const hasResonance = Number.isFinite(frame.scale_semitones) && presentFormants.length > 0;

  pitchNode.textContent = hasPitch ? String(Math.round(frame.f0_hz)) : "—";
  resonanceNode.textContent = hasResonance ? frame.scale_semitones.toFixed(1) : "—";
  el("pitch-detail").textContent = hasPitch
    ? `Hz · confidence ${confidenceBand(frame.f0_confidence)}`
    : "not detected";
  const formantConfidence = presentFormants.length
    ? presentFormants.reduce((sum, f) => sum + f.confidence, 0) / presentFormants.length
    : 0;
  el("resonance-detail").textContent = hasResonance
    ? `semitones · confidence ${confidenceBand(formantConfidence)}`
    : "not measured";

  const trustworthy = isTrustworthy(frame);
  el("monitor-confidence").textContent = trustworthy ? "" : TARGETS_COPY.lowConfidence;
  return {
    trustworthy,
    hasPitch,
    hasResonance,
    f0Hz: hasPitch ? frame.f0_hz : Number.NaN,
    scaleSemitones: hasResonance ? frame.scale_semitones : Number.NaN,
  };
}

function renderTargets(reading) {
  const state = evaluateTargets(
    {
      f0Hz: reading.f0Hz,
      scaleSemitones: reading.scaleSemitones,
      trustworthy: reading.trustworthy,
    },
    targets,
  );

  const notes = [];
  if (state.pitchBelow) notes.push(TARGETS_COPY.belowPitch);
  if (state.resonanceBelow) notes.push(TARGETS_COPY.belowResonance);
  if (reading.trustworthy && !state.anyBelow && reading.hasPitch && reading.hasResonance) {
    notes.push(TARGETS_COPY.onTarget);
  }
  el("monitor-below").textContent = notes.join(" ");

  el("reading-pitch").classList.toggle("below", state.pitchBelow);
  el("reading-resonance").classList.toggle("below", state.resonanceBelow);
  const shouldFlash =
    state.anyBelow && flashEnabled && !prefersReducedMotion();
  document.body.classList.toggle(FLASH_CLASS, shouldFlash);
}

function onFrames(frames, count) {
  if (!monitoring || !pad) return;
  const total = count ?? frames.length / FRAME_WORDS;
  framesSeen += total;
  const counter = el("monitor-frames");
  if (counter) counter.textContent = `${framesSeen} frames analysed`;
  const decoded = decodeFrames(frames);
  for (const frame of decoded) {
    pad.push(frame);
    if (sessionFrames.length < MAX_SESSION_FRAMES) sessionFrames.push(frame);
  }
  const current = decoded[decoded.length - 1];
  if (current) renderTargets(renderReading(current));
}

function readTargetsFromForm() {
  const inputs = {
    pitch: { min: el("target-pitch-min").value, max: el("target-pitch-max").value },
    resonance: {
      min: el("target-resonance-min").value,
      max: el("target-resonance-max").value,
    },
  };
  targets = normalizeTargets({
    pitch: { min: Number(inputs.pitch.min), max: Number(inputs.pitch.max) },
    resonance: { min: Number(inputs.resonance.min), max: Number(inputs.resonance.max) },
  });
  flashEnabled = el("target-flash").checked;
}

function fillTargetsForm() {
  el("target-pitch-min").value = String(DEFAULT_TARGETS.pitch.min);
  el("target-pitch-max").value = String(DEFAULT_TARGETS.pitch.max);
  el("target-resonance-min").value = String(DEFAULT_TARGETS.resonance.min);
  el("target-resonance-max").value = String(DEFAULT_TARGETS.resonance.max);
}

function showPanel(id) {
  for (const panel of ["monitor-targets", "monitor-live", "monitor-results"]) {
    el(panel).hidden = panel !== id;
  }
}

async function startSession() {
  if (!isSecure(window)) return;
  readTargetsFromForm();
  el("monitor-permission").textContent = COPY.waiting;
  const AudioContextCtor = window.AudioContext ?? window.webkitAudioContext;
  const context = AudioContextCtor ? new AudioContextCtor() : null;
  try {
    const stream = await openMicrophone(window);
    pipeline = await startCapture(stream, { onFrames, context });
    pad = new PadView(el("monitor-canvas"));
    sessionFrames = [];
    framesSeen = 0;
    monitoring = true;
    showPanel("monitor-live");
    el("monitor-end").hidden = false;
    el("monitor-bar").hidden = false;
    await Promise.all([enterFullscreen(), acquireWakeLock()]);
  } catch {
    el("monitor-permission").textContent = `${COPY.denied.heading} ${COPY.denied.body}`;
    monitoring = false;
  }
}

function renderResults() {
  const { pitch, resonance } = sessionStats(sessionFrames);
  const lines = [
    statLine(STATS_COPY.pitchLabel, pitch, { unit: STATS_COPY.unit, digits: 0 }),
    statLine(STATS_COPY.resonanceLabel, resonance, {
      unit: STATS_COPY.resonanceUnit,
      digits: 1,
    }),
  ];
  el("monitor-stats-lines").replaceChildren(
    ...lines.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
}

async function endSession() {
  monitoring = false;
  document.body.classList.remove(FLASH_CLASS);
  pipeline?.stop();
  pipeline = null;
  pad = null;
  releaseWakeLock();
  await exitFullscreen();
  renderResults();
  showPanel("monitor-results");
  el("monitor-end").hidden = true;
}

function start() {
  fillTargetsForm();
  if (!isEnabled("enable-fullscreen-monitor")) {
    el("monitor-permission").textContent = "This view is not available yet.";
    el("monitor-start").disabled = true;
    return;
  }
  if (!isSecure(window)) {
    el("monitor-permission").textContent = `${COPY.insecure.heading} ${COPY.insecure.body}`;
    el("monitor-start").disabled = true;
    return;
  }
  showPanel("monitor-targets");
  el("monitor-bar").hidden = true;
}

el("monitor-start").addEventListener("click", () => {
  startSession().catch(() => {});
});
el("monitor-end").addEventListener("click", () => {
  endSession().catch(() => {});
});
el("monitor-restart").addEventListener("click", () => {
  sessionFrames = [];
  framesSeen = 0;
  el("monitor-frames").textContent = "";
  fillTargetsForm();
  showPanel("monitor-targets");
  el("monitor-bar").hidden = true;
});
el("monitor-targets-open").addEventListener("click", () => {
  el("monitor-targets").hidden = !el("monitor-targets").hidden;
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && monitoring && !wakeLock) acquireWakeLock();
});
window.addEventListener("pagehide", () => {
  pipeline?.stop();
  releaseWakeLock();
  document.body.classList.remove(FLASH_CLASS);
});

start();
