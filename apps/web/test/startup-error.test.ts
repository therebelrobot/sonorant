// 06 §4.2 startup-failure tests: core version and checksum errors are classified
// and mapped to distinct, plain-language copy; unknown errors are not captured.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  STARTUP_ERROR_COPY,
  classifyStartupError,
  startupErrorCopy,
} from "../src/startup-error.ts";

const ABI_MESSAGE =
  "Error: sonorant: CORE_ABI_VERSION mismatch (loader 1, core 2). Update both to the same version.";
const HASH_MESSAGE =
  "Error: sonorant: wasm hash mismatch (expected aa, got bb). Reinstall the package.";

test("recognises a CORE_ABI_VERSION mismatch", () => {
  assert.equal(classifyStartupError(ABI_MESSAGE), "abi");
  assert.deepEqual(startupErrorCopy(ABI_MESSAGE), {
    kind: "abi",
    ...STARTUP_ERROR_COPY.abi,
  });
});

test("recognises a wasm hash mismatch", () => {
  assert.equal(classifyStartupError(HASH_MESSAGE), "integrity");
  assert.deepEqual(startupErrorCopy(HASH_MESSAGE), {
    kind: "integrity",
    ...STARTUP_ERROR_COPY.integrity,
  });
});

test("unrecognised and empty messages are not startup failures", () => {
  assert.equal(classifyStartupError("sonorant: something else went wrong"), null);
  assert.equal(classifyStartupError(""), null);
  assert.equal(classifyStartupError(undefined), null);
  assert.equal(startupErrorCopy("permission denied"), null);
});

test("copy is distinct by text, actionable and states nothing was recorded", () => {
  assert.notEqual(STARTUP_ERROR_COPY.abi.heading, STARTUP_ERROR_COPY.integrity.heading);
  assert.notEqual(STARTUP_ERROR_COPY.abi.body, STARTUP_ERROR_COPY.integrity.body);
  for (const copy of Object.values(STARTUP_ERROR_COPY)) {
    assert.equal(copy.action, "Reload");
    assert.match(copy.heading, /analysis core/);
    assert.match(copy.body, /Nothing was recorded/);
    assert.match(copy.body, /Reload the page/);
  }
});
