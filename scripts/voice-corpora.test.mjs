// Guard the attribution records for externally sourced voice recordings.
// A finding from issue #13: source links must stay in the codebase next to the
// recordings they describe. This check fails when a corpus entry loses its
// licence/source/attribution, or when a WAV is added without a sidecar.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = join(ROOT, "fixtures");
const catalog = JSON.parse(readFileSync(join(FIXTURES, "voice-corpora.json"), "utf8"));

const httpsUrl = (value) => {
  assert.equal(typeof value, "string", "URL must be a string");
  assert.match(value, /^https:\/\/\S+$/, `must be an https URL: ${value}`);
};

test("catalog declares a licence gate", () => {
  assert.equal(catalog.catalog_format, 1);
  assert.ok(Array.isArray(catalog.licence_gate.allowed));
  assert.ok(catalog.licence_gate.allowed.length > 0);
  assert.equal(typeof catalog.licence_gate.rule, "string");
});

test("every recommended corpus keeps licence, source and attribution", () => {
  assert.ok(Array.isArray(catalog.corpora));
  assert.ok(catalog.corpora.length > 0);
  for (const entry of catalog.corpora) {
    assert.ok(entry.id && entry.name, "corpus needs id and name");
    assert.ok(
      catalog.licence_gate.allowed.includes(entry.licence),
      `${entry.id}: licence ${entry.licence} is outside the gate`,
    );
    httpsUrl(entry.licence_url);
    httpsUrl(entry.source_url);
    assert.equal(typeof entry.attribution, "string");
    assert.ok(entry.attribution.length >= 20, `${entry.id}: attribution is too short`);
    assert.ok(Array.isArray(entry.use) && entry.use.length > 0, `${entry.id}: needs a use`);
  }
});

test("corpus ids are unique", () => {
  const ids = catalog.corpora.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("review-required licences never appear in the recommended set", () => {
  const reviewLicences = new Set(catalog.review_required.map((entry) => entry.licence));
  for (const entry of catalog.corpora) {
    assert.ok(!reviewLicences.has(entry.licence), `${entry.id}: licence needs review`);
  }
  for (const entry of catalog.review_required) {
    httpsUrl(entry.source_url);
    assert.ok(entry.notes && entry.notes.length > 20, `${entry.id}: needs review notes`);
  }
});

function walk(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...walk(path));
    else found.push(path);
  }
  return found;
}

test("every fixture recording has a source sidecar", () => {
  const wavs = walk(FIXTURES).filter((path) => path.toLowerCase().endsWith(".wav"));
  for (const wav of wavs) {
    const sidecar = `${wav}.source.md`;
    assert.ok(existsSync(sidecar), `missing source sidecar for ${relative(ROOT, wav)}`);
    const text = readFileSync(sidecar, "utf8");
    for (const field of ["Corpus:", "Licence:", "Source:", "Attribution:"]) {
      assert.ok(text.includes(field), `${relative(ROOT, sidecar)} is missing ${field}`);
    }
  }
});
