// Input-integrity check (phase 6 S1.3; TDD §6.1).
//
// The mandatory getUserMedia constraints ask the browser to turn processing off,
// but some platforms apply it below the browser (notably iOS). After permission
// is granted we read what the granted track reports and warn when processing is
// still on. This only inspects reported settings — no acoustic maths here.

export const INTEGRITY_COPY = {
  checking: "Checking your audio input…",
  clean: "Input looks good.",
  warning: {
    heading: "Your device is applying audio processing",
    body: "This app cannot turn that off. Measurements that depend on level may be less accurate. You can keep going.",
    action: "Continue",
  },
};

const PROCESSING_FLAGS = [
  ["echoCancellation", "echo cancellation"],
  ["noiseSuppression", "noise suppression"],
  ["autoGainControl", "automatic gain control"],
  ["voiceIsolation", "voice isolation"],
];

/** The audio-path properties the granted track reports (TDD §6.1, §11). */
export function readAudioPath(stream) {
  const tracks = stream?.getAudioTracks?.() ?? stream?.getTracks?.() ?? [];
  const track = tracks[0] ?? null;
  const settings = track?.getSettings?.() ?? {};
  return {
    sampleRate: settings.sampleRate ?? null,
    channelCount: settings.channelCount ?? null,
    echoCancellation: settings.echoCancellation ?? null,
    noiseSuppression: settings.noiseSuppression ?? null,
    autoGainControl: settings.autoGainControl ?? null,
    voiceIsolation: settings.voiceIsolation ?? null,
  };
}

/**
 * Warnings for processing the app could not turn off. Missing settings are not a
 * warning: only a reported value that contradicts the mandatory constraints is.
 */
export function checkInputIntegrity(audioPath) {
  const warnings = [];
  for (const [key, label] of PROCESSING_FLAGS) {
    if (audioPath?.[key] === true) warnings.push(label);
  }
  return { clean: warnings.length === 0, warnings };
}
