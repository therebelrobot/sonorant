// 06 §4.2 wrong-file-type import: non-archives and foreign manifests are
// classified distinctly from truncated archives and wrong passphrases.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  IMPORT_ERROR_COPY,
  classifyImportFailure,
  importErrorCopy,
  isZipContainer,
} from "../src/import-error.ts";

const zipBytes = (extra = []) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...extra]);
const textBytes = () => new TextEncoder().encode("not a Sonorant archive");

test("recognises ZIP container signatures only", () => {
  assert.equal(isZipContainer(zipBytes()), true);
  assert.equal(isZipContainer(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), true);
  assert.equal(isZipContainer(new Uint8Array([0x50, 0x4b, 0x07, 0x08])), true);
  assert.equal(isZipContainer(textBytes()), false);
  assert.equal(isZipContainer(new Uint8Array()), false);
  assert.equal(isZipContainer(new Uint8Array([0x50, 0x4b, 0x03])), false);
  assert.equal(isZipContainer(undefined), false);
});

test("non-archive bytes are the wrong file type", () => {
  assert.equal(classifyImportFailure({ bytes: textBytes() }), "wrongType");
  assert.equal(
    classifyImportFailure({
      bytes: textBytes(),
      message: "zip error: invalid Zip archive: Could not find EOCD",
    }),
    "wrongType",
  );
});

test("a ZIP without a Sonorant manifest is the wrong file type", () => {
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      message: "zip error: specified file not found in archive",
    }),
    "wrongType",
  );
});

test("a foreign manifest format is the wrong file type", () => {
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      message: 'malformed archive: not a voice-history archive (found "other")',
    }),
    "wrongType",
  );
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      description: "Sonorant voice history (format other v1); 0 session(s), 0 utterance(s), 0 recording(s); created x; not encrypted.",
    }),
    "wrongType",
  );
});

test("a valid voice-history description is not a wrong file type", () => {
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      description: "Sonorant voice history (format voice-history v1); 0 session(s), 0 utterance(s), 0 recording(s); created x; not encrypted.",
    }),
    null,
  );
});

test("truncated archives, wrong passphrases and other errors stay other errors", () => {
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      message: "zip error: invalid Zip archive: Could not find EOCD",
    }),
    null,
  );
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      message: "the passphrase did not open the archive",
    }),
    null,
  );
  assert.equal(
    classifyImportFailure({
      bytes: zipBytes(),
      message: "json error: expected ident at line 1 column 2",
    }),
    null,
  );
  assert.equal(classifyImportFailure({}), null);
  assert.equal(classifyImportFailure(), null);
});

test("copy states nothing was imported, names the wrong file type and offers recovery", () => {
  const copy = importErrorCopy("wrongType");
  assert.deepEqual(copy, { kind: "wrongType", ...IMPORT_ERROR_COPY.wrongType });
  assert.equal(copy.heading, "This file is not a Sonorant history archive");
  assert.match(copy.body, /Nothing was imported/);
  assert.match(copy.body, /exported from Sonorant/);
  assert.equal(copy.action, "Choose another file");
  assert.equal(importErrorCopy("other"), null);
});
