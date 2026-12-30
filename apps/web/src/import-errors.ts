// 06 §4.2/S4.3 archive import failures: classify the core's describe/import
// errors into the dedicated newer-format, truncated-archive and
// wrong-passphrase error states. Pure helpers only — no archive parsing and no
// acoustic logic lives here.

export const ARCHIVE_ERROR_COPY = {
  newerFormat: {
    heading: "This file was made by a newer version of the app",
    body: "This version cannot read it. Update the app, then import again. Nothing was changed.",
  },
  truncated: {
    heading: "This file is incomplete or damaged",
    body: "Nothing was imported. Try the original file again.",
  },
  wrongPassphrase: {
    heading: "That passphrase did not open the file",
    body: "Nothing was changed. Check the passphrase and try again.",
    action: "Try again",
  },
};

/** Mirrors `FORMAT_VERSION` in `crates/sonorant-archive/src/lib.rs`. */
export const SUPPORTED_ARCHIVE_FORMAT_VERSION = 1;

const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
  [0x50, 0x4b, 0x07, 0x08],
];

/** True when the bytes start with a ZIP local, empty-archive or spanned signature. */
export function hasZipSignature(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return ZIP_SIGNATURES.some((signature) =>
    signature.every((byte, index) => bytes[index] === byte),
  );
}

/**
 * True when a core description names a voice-history format version newer than
 * this build supports. The core's `describe` reads only the manifest.
 */
export function isNewerFormatDescription(description) {
  const match = /\(format voice-history v(\d+)\)/.exec(String(description ?? ""));
  return match !== null && Number(match[1]) > SUPPORTED_ARCHIVE_FORMAT_VERSION;
}

type ArchiveFailureInput = {
  bytes?: Uint8Array | null;
  message?: string | null;
  description?: string | null;
};

/**
 * Map a describe/import failure to `newerFormat`, `truncated` or
 * `wrongPassphrase`, or null when it is not one of those (for example a zip
 * without a Sonorant manifest, which is the wrong-file-type case).
 */
export function classifyArchiveError({
  bytes,
  message,
  description,
}: ArchiveFailureInput = {}) {
  if (isNewerFormatDescription(description)) return "newerFormat";

  const text = String(message ?? "");
  if (!text) return null;

  if (/newer version of the app|newer data schema/i.test(text)) return "newerFormat";
  if (/the passphrase did not open the archive/i.test(text)) return "wrongPassphrase";

  // A foreign manifest is the wrong file type, not a damaged archive.
  if (/not a voice-history archive/i.test(text)) return null;
  // A zip that lacks the manifest entry is a foreign zip, not truncated.
  if (/specified file not found in archive/i.test(text)) return null;

  // Only a file that carries a ZIP signature can be a truncated Sonorant
  // archive; a text file or other non-archive is left to the wrong-type path.
  if (bytes && !hasZipSignature(bytes)) return null;

  if (
    /zip error|invalid zip archive|could not find eocd|malformed archive|json error|io error|unexpected end of file|unexpected eof|failed to fill whole buffer|invalid checksum/i.test(
      text,
    )
  ) {
    return "truncated";
  }
  return null;
}

export function archiveErrorCopy(kind) {
  if (!Object.hasOwn(ARCHIVE_ERROR_COPY, kind)) return null;
  return { kind, ...ARCHIVE_ERROR_COPY[kind] };
}
