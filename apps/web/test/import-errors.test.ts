// 06 §4.2/S4.3 archive import error states: newer-format, truncated-archive and
// wrong-passphrase classification and copy contract.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ARCHIVE_ERROR_COPY,
  SUPPORTED_ARCHIVE_FORMAT_VERSION,
  archiveErrorCopy,
  classifyArchiveError,
  hasZipSignature,
  isNewerFormatDescription,
} from "../src/import-errors.ts";

const zipBytes = (extra = []) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...extra]);
const textBytes = () => new TextEncoder().encode("not a Sonorant archive");

const description = (version) =>
  `Sonorant voice history (format voice-history v${version}); 0 session(s), 0 utterance(s), 0 recording(s); created 2026-12-21T00:00:00Z; not encrypted.`;

test("copy contract matches phase 6 S4.2/S4.3", () => {
  assert.deepEqual(ARCHIVE_ERROR_COPY.newerFormat, {
    heading: "This file was made by a newer version of the app",
    body: "This version cannot read it. Update the app, then import again. Nothing was changed.",
  });
  assert.deepEqual(ARCHIVE_ERROR_COPY.truncated, {
    heading: "This file is incomplete or damaged",
    body: "Nothing was imported. Try the original file again.",
  });
  assert.deepEqual(ARCHIVE_ERROR_COPY.wrongPassphrase, {
    heading: "That passphrase did not open the file",
    body: "Nothing was changed. Check the passphrase and try again.",
    action: "Try again",
  });
  assert.equal(archiveErrorCopy("newerFormat").heading, ARCHIVE_ERROR_COPY.newerFormat.heading);
  assert.equal(archiveErrorCopy("nope"), null);
  assert.equal(archiveErrorCopy("toString"), null);
});

test("ZIP signatures are recognised", () => {
  assert.equal(hasZipSignature(zipBytes()), true);
  assert.equal(hasZipSignature(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), true);
  assert.equal(hasZipSignature(new Uint8Array([0x50, 0x4b, 0x07, 0x08])), true);
  assert.equal(hasZipSignature(textBytes()), false);
  assert.equal(hasZipSignature(new Uint8Array([0x50, 0x4b, 0x03])), false);
  assert.equal(hasZipSignature(undefined), false);
});

test("newer format and schema are classified from core messages and descriptions", () => {
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message:
        "this archive was made by a newer version of the app (format v2); this version supports v1. Update the app, then import again. Nothing was changed.",
    }),
    "newerFormat",
  );
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message:
        "this archive uses a newer data schema (v2); this version supports v1. Update the app, then import again. Nothing was changed.",
    }),
    "newerFormat",
  );
  assert.equal(isNewerFormatDescription(description(SUPPORTED_ARCHIVE_FORMAT_VERSION)), false);
  assert.equal(isNewerFormatDescription(description(SUPPORTED_ARCHIVE_FORMAT_VERSION + 1)), true);
  assert.equal(isNewerFormatDescription("not a description"), false);
  assert.equal(classifyArchiveError({ description: description(2) }), "newerFormat");
});

test("wrong passphrase is classified from the core message", () => {
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: "the passphrase did not open the archive",
    }),
    "wrongPassphrase",
  );
});

test("truncated Sonorant zips are classified as truncated, not wrong type or passphrase", () => {
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: "zip error: invalid Zip archive: Could not find EOCD",
    }),
    "truncated",
  );
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: "io error: failed to fill whole buffer",
    }),
    "truncated",
  );
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: "malformed archive: encrypted archive has no kdf",
    }),
    "truncated",
  );
});

test("non-archives and foreign zips are left to the wrong-file-type path", () => {
  assert.equal(
    classifyArchiveError({
      bytes: textBytes(),
      message: "zip error: invalid Zip archive: Could not find EOCD",
    }),
    null,
  );
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: "zip error: specified file not found in archive",
    }),
    null,
  );
  assert.equal(
    classifyArchiveError({
      bytes: zipBytes(),
      message: 'malformed archive: not a voice-history archive (found "other")',
    }),
    null,
  );
  assert.equal(classifyArchiveError({ bytes: zipBytes() }), null);
  assert.equal(classifyArchiveError(), null);
});
