// Full-screen glanceable monitor page (issue #14). DOM wiring only: the pure
// logic lives in monitor/stats.ts and monitor/targets.ts, and every acoustic
// value comes from the Rust core through the shared capture pipeline.

import { COPY, isSecure, openMicrophone } from "./capture.ts";
import { startCapture } from "./capture-shim.ts";
import { FRAME_WORDS, decodeFrames } from "./vendor/sonorant/dist/index.js";
import {
  confidenceBand,
  isTrustworthy,
  mapPitch,
  mapResonance,
  prefersReducedMotion,
} from "./pad/pad-model.ts";
import { isEnabled } from "./flags.ts";
import {
  DEFAULT_TARGETS,
  TARGETS_COPY,
  evaluateTargets,
  normalizeTargets,
} from "./monitor/targets.ts";
import { STATS_COPY, sessionStats, statLine } from "./monitor/stats.ts";
import { buildMonitorTrace } from "./monitor/trace.ts";

const el = (id) => document.getElementById(id);
const MAX_SESSION_FRAMES = 20000;
const MAX_TRACE_FRAMES = 240;
const FLASH_CLASS = "flashing";
const MARGIN = { left: 44, right: 12, top: 12, bottom: 28 };
const PITCH_TICKS = [100, 200, 400, 800];
const RESONANCE_TICKS = [-6, -3, 0, 3, 6];
const TRACE_COLOR = "#3a6ea5";

let pipeline = null;
let targets = normalizeTargets();
let flashEnabled = false;
let sessionFrames = [];
let traceFrames = [];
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

function drawTrace(trace, trustworthy) {
  const canvas = el("monitor-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const plot = {
    x: MARGIN.left,
    y: MARGIN.top,
    w: width - MARGIN.left - MARGIN.right,
    h: height - MARGIN.top - MARGIN.bottom,
  };
  ctx.save();
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillStyle = "#ccc";
  ctx.strokeStyle = "#777";
  ctx.lineWidth = 1;
  for (const hz of PITCH_TICKS) {
    const x = plot.x + mapPitch(hz) * plot.w;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, plot.y);
    ctx.lineTo(x, plot.y + plot.h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillText(String(hz), x - 9, plot.y + plot.h + 15);
  }
  for (const st of RESONANCE_TICKS) {
    const y = plot.y + plot.h - mapResonance(st) * plot.h;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
    ctx.fillText(String(st), 8, y + 4);
  }
  ctx.strokeStyle = "#777";
  ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);

  if (!trustworthy) {
    // Low-confidence overlay: hatch plus text, never colour alone.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.x, plot.y, plot.w, plot.h);
    ctx.clip();
    ctx.strokeStyle = "rgba(255,207,51,0.22)";
    ctx.lineWidth = 1;
    for (let d = -plot.h; d < plot.w; d += 10) {
      ctx.beginPath();
      ctx.moveTo(plot.x + d, plot.y);
      ctx.lineTo(plot.x + d + plot.h, plot.y + plot.h);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = "#ffcf33";
    ctx.fillText("Confidence: low", plot.x + 6, plot.y + 16);
  }
  ctx.restore();

  const px = (point) => plot.x + point.x * plot.w;
  const py = (point) => plot.y + plot.h - point.y * plot.h;

  for (const run of trace.runs) {
    if (run.points.length < 2) continue;
    if (!run.stale) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = TRACE_COLOR;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      run.points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(px(point), py(point));
        else ctx.lineTo(px(point), py(point));
      });
      ctx.stroke();
      ctx.restore();
      continue;
    }
    // Stale runs are dashed and drawn in alpha steps so a held value fades
    // after holdMs; with reduced motion the alpha is one static value.
    let start = 0;
    while (start < run.points.length - 1) {
      const bucket = Math.round(run.points[start].alpha * 10) / 10;
      let end = start + 1;
      while (
        end < run.points.length &&
        Math.round(run.points[end].alpha * 10) / 10 === bucket
      ) {
        end++;
      }
      const slice = run.points.slice(start, Math.min(end + 1, run.points.length));
      if (bucket > 0 && slice.length > 1) {
        ctx.save();
        ctx.globalAlpha = bucket;
        ctx.strokeStyle = TRACE_COLOR;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        slice.forEach((point, index) => {
          if (index === 0) ctx.moveTo(px(point), py(point));
          else ctx.lineTo(px(point), py(point));
        });
        ctx.stroke();
        ctx.restore();
      }
      start = end;
    }
  }

  for (const point of trace.points) {
    if (!point) continue;
    ctx.save();
    ctx.globalAlpha = point.stale ? point.alpha : 1;
    ctx.strokeStyle = TRACE_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px(point), py(point), point.stale ? 2.5 : 2, 0, Math.PI * 2);
    if (point.stale) ctx.stroke();
    else {
      ctx.fillStyle = TRACE_COLOR;
      ctx.fill();
    }
    ctx.restore();
  }

  const last = [...trace.points].reverse().find((point) => point);
  if (last) {
    ctx.save();
    ctx.globalAlpha = last.stale ? Math.max(last.alpha, 0.5) : 1;
    ctx.strokeStyle = last.stale ? "#ffcf33" : "#1b1b1b";
    ctx.lineWidth = 2;
    ctx.strokeRect(px(last) - 4, py(last) - 4, 8, 8);
    ctx.beginPath();
    ctx.arc(px(last), py(last), 5, 0, Math.PI * 2);
    ctx.stroke();
    if (last.stale) {
      ctx.fillStyle = "#ffcf33";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText("Stale — no new data", px(last) + 8, py(last) - 8);
    }
    ctx.restore();
  }
}

function renderTrace(current) {
  const trace = buildMonitorTrace(traceFrames, { reducedMotion: prefersReducedMotion() });
  const canvas = el("monitor-canvas");
  if (canvas) canvas.setAttribute("aria-label", trace.textAlternative);
  const caption = el("monitor-trace-caption");
  if (caption) caption.textContent = trace.textAlternative;
  const staleNote = el("monitor-stale");
  if (staleNote) {
    staleNote.textContent = trace.currentStale
      ? "Current position is held across a gap; no clear voice is being detected."
      : "";
  }
  drawTrace(trace, current ? isTrustworthy(current) : true);
}

function onFrames(frames, count) {
  if (!monitoring) return;
  const total = count ?? frames.length / FRAME_WORDS;
  framesSeen += total;
  const counter = el("monitor-frames");
  if (counter) counter.textContent = `${framesSeen} frames analysed`;
  const decoded = decodeFrames(frames);
  for (const frame of decoded) {
    traceFrames.push(frame);
    if (traceFrames.length > MAX_TRACE_FRAMES) traceFrames.shift();
    if (sessionFrames.length < MAX_SESSION_FRAMES) sessionFrames.push(frame);
  }
  const current = decoded[decoded.length - 1];
  if (current) renderTargets(renderReading(current));
  renderTrace(current);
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
    sessionFrames = [];
    traceFrames = [];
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
  traceFrames = [];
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
