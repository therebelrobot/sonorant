// 06 §4.2 wrong-file-type import: classify a chosen file that is not a
// Sonorant voice-history archive and map it to a dedicated error state.
//
// Pure helpers only: byte-signature and core-error inspection, no archive
// parsing and no acoustic logic.

export const IMPORT_ERROR_COPY = {
  wrongType: {
    heading: "This file is not a Sonorant history archive",
    body: "Nothing was imported. Choose a file exported from Sonorant.",
    action: "Choose another file",
  },
};

const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

const VOICE_HISTORY_DESCRIPTION = /^Sonorant voice history \(format voice-history v\d+\)/;

/** True when the bytes start with a ZIP local, empty-archive or spanned signature. */
export function isZipContainer(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return ZIP_SIGNATURES.some((signature) =>
    signature.every((byte, index) => bytes[index] === byte),
  );
}

/**
 * Classify a wrong-file-type import from the selected bytes, an optional core
 * description and an optional core error message.
 *
 * A truncated Sonorant archive also fails with a ZIP EOCD error, so bytes that
 * carry a ZIP signature are never treated as the wrong type on that message
 * alone; only a missing manifest, a non-`voice-history` format or a non-ZIP
 * file are wrong-type.
 */
type ImportFailureInput = {
  bytes?: Uint8Array | null;
  message?: string | null;
  description?: string | null;
};

export function classifyImportFailure({
  bytes,
  message,
  description,
}: ImportFailureInput = {}) {
  if (bytes && !isZipContainer(bytes)) return "wrongType";
  if (typeof description === "string" && !VOICE_HISTORY_DESCRIPTION.test(description)) {
    return "wrongType";
  }
  const text = String(message ?? "");
  if (/not a voice-history archive/i.test(text)) return "wrongType";
  if (/specified file not found in archive/i.test(text)) return "wrongType";
  return null;
}

export function importErrorCopy(kind) {
  if (kind !== "wrongType") return null;
  return { kind, ...IMPORT_ERROR_COPY[kind] };
}
