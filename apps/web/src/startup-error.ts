// Startup failures from the analysis core (phase 6 S1.1-adjacent; 06 §4.2 gap).
//
// The npm loader throws plain-language errors on a wasm checksum mismatch or a
// CORE_ABI_VERSION mismatch. The worker forwards them; this module classifies
// them and gives the dedicated startup-failure screen its copy. No acoustic
// maths and no network here.

export const STARTUP_ERROR_COPY = {
  abi: {
    heading: "This app and its analysis core do not match",
    body: "The analysis core and this app are from different versions, so audio cannot be analysed safely. Reload the page to load matching files. Nothing was recorded.",
    action: "Reload",
  },
  integrity: {
    heading: "The analysis core file could not be checked",
    body: "The analysis core file did not match its expected checksum, so the app stopped before using it. Reload the page to try again. Nothing was recorded.",
    action: "Reload",
  },
};

/** Which startup failure `message` is, or null when it is something else. */
export function classifyStartupError(message) {
  const text = String(message ?? "");
  if (/CORE_ABI_VERSION mismatch/i.test(text)) return "abi";
  if (/wasm hash mismatch/i.test(text)) return "integrity";
  return null;
}

/** Copy for a recognised startup failure, or null for any other error. */
export function startupErrorCopy(message) {
  const kind = classifyStartupError(message);
  return kind ? { kind, ...STARTUP_ERROR_COPY[kind] } : null;
}
