import { test } from "node:test";
import assert from "node:assert/strict";

import { DOCS_PREVIEW_HOST, docsPreviewArgs, docsPreviewUrl } from "./docs-preview.mjs";

test("docs preview binds and probes the same explicit loopback host", () => {
  const args = docsPreviewArgs(4180);
  const hostFlag = args.indexOf("--host");

  assert.equal(DOCS_PREVIEW_HOST, "127.0.0.1");
  assert.ok(hostFlag >= 0, "passes --host explicitly");
  assert.equal(args[hostFlag + 1], DOCS_PREVIEW_HOST);

  const url = new URL(docsPreviewUrl(4180));
  assert.equal(url.hostname, DOCS_PREVIEW_HOST);
  assert.equal(url.port, "4180");
  assert.equal(url.pathname, "/sonorant/");
  assert.ok(!args.includes("localhost"), "does not rely on ambiguous localhost");
  assert.ok(!docsPreviewUrl(4180).includes("localhost"));
});

test("docs preview URL preserves a configured base path", () => {
  assert.equal(docsPreviewUrl(4190, "/"), "http://127.0.0.1:4190/");
  assert.equal(docsPreviewUrl(4190, "/custom/"), "http://127.0.0.1:4190/custom/");
});
