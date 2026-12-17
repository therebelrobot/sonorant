// S4.1 / §4.2 gap tests: a failed export has a complete, accessible error state.

import { test } from "node:test";
import assert from "node:assert/strict";

import { EXPORT_COPY, exportFailure } from "../src/store/export.ts";

test("a failed export uses the exact S4.1 copy", () => {
  assert.deepEqual(exportFailure(), {
    heading: "Export could not be saved",
    body: "There may not be enough space, or the browser blocked the download. Nothing was changed.",
    action: "Try again",
  });
});

test("the error states plainly that nothing was changed", () => {
  assert.match(EXPORT_COPY.error.body, /Nothing was changed\./);
  assert.doesNotMatch(EXPORT_COPY.error.body, /lost|deleted|failed again/i);
});
