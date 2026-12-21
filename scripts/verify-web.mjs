// Automated browser check for the web app (phase 8). Runs the built bundle against
// a fake microphone and asserts the first-run, live, history and archive paths.
// Exits non-zero on any failure.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";

const PORT = Number(process.env.SONORANT_WEB_PORT ?? 4173);
const BASE = `http://localhost:${PORT}`;

const failures = [];
function check(label, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a stored (uncompressed) ZIP from `[name, bytes]` entries. */
function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

function voiceHistoryZip({ formatVersion = 1, schemaVersion = 1 } = {}) {
  const manifest = {
    format: "voice-history",
    format_version: formatVersion,
    schema_version: schemaVersion,
    core_version: "0.6.6",
    abi_version: 1,
    created_at: "2026-12-21T00:00:00Z",
    encrypted: false,
    kdf: null,
    counts: { sessions: 0, utterances: 0, recordings: 0 },
  };
  const payload = JSON.stringify({ sessions: [], utterances: [], metric_series: [] });
  return zipStore([
    ["manifest.json", Buffer.from(JSON.stringify(manifest))],
    ["payload.json", Buffer.from(payload)],
  ]);
}

async function sessionCount(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("sonorant");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains("session")) {
            database.close();
            resolve(0);
            return;
          }
          const get = database.transaction("session", "readonly").objectStore("session").count();
          get.onsuccess = () => {
            database.close();
            resolve(get.result);
          };
          get.onerror = () => reject(get.error);
        };
      }),
  );
}

async function importErrorShown(page, heading, body) {
  const panel = page.locator("#import-error");
  if (!(await panel.isVisible().catch(() => false))) return false;
  if ((await panel.getAttribute("role")) !== "alert") return false;
  const headingText = (await page.locator("#import-error-heading").textContent())?.trim();
  const bodyText = (await page.locator("#import-error-body").textContent())?.trim();
  return headingText === heading && bodyText === body;
}

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("server did not start");
}

async function main() {
  const server = spawn(
    process.execPath,
    ["scripts/serve-web.mjs", "apps/web/dist", String(PORT)],
    { stdio: "ignore" },
  );

  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch({
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    });
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__SONORANT_FLAGS__ = {
        "enable-local-history": true,
        "enable-history-ab": true,
        "enable-longitudinal-trends": true,
      };
    });
    const page = await context.newPage();
    await page.goto(BASE);

    check(
      "microphone permission panel shows",
      await page.getByRole("heading", { name: "This app needs your microphone" }).isVisible(),
    );

    await page.getByRole("button", { name: "Allow microphone" }).click();
    await page
      .getByRole("heading", { name: "Live practice" })
      .waitFor({ timeout: 15000 })
      .then(() => check("reaches the live practice view", true))
      .catch(() => check("reaches the live practice view", false));

    await page
      .waitForFunction(
        () => /\d+ frames analysed/.test(document.getElementById("frame-count")?.textContent ?? ""),
        null,
        { timeout: 20000 },
      )
      .then(() => check("frames flow through the wasm core", true))
      .catch(() => check("frames flow through the wasm core", false));

    await page.getByRole("button", { name: "Diagnostics" }).click();
    check(
      "diagnostics panel opens on request",
      await page.getByRole("heading", { name: "Diagnostics" }).isVisible(),
    );
    check(
      "diagnostics states it stays on the device",
      /never sent anywhere/.test(await page.locator("#diagnostics-local").textContent()),
    );
    const diagnosticsText = await page.locator("#diagnostics-list").textContent();
    check(
      "diagnostics shows latency, versions and audio path",
      /Analysis latency p50 \/ p95/.test(diagnosticsText) &&
        /App version/.test(diagnosticsText) &&
        /Sample rate/.test(diagnosticsText),
    );

    await page.getByRole("button", { name: "Finish session" }).click();
    await page
      .waitForFunction(
        () => /saved|Nothing to save/.test(document.getElementById("history-status")?.textContent ?? ""),
        null,
        { timeout: 5000 },
      )
      .catch(() => {});
    check(
      "a session is stored",
      /saved/.test(await page.locator("#history-status").textContent()),
    );

    await page.getByLabel("Passphrase").first().fill("verify");
    const downloadPromise = page.waitForEvent("download", { timeout: 20000 }).catch(() => null);
    await page.getByRole("button", { name: "Export history" }).click();
    const download = await downloadPromise;
    check(
      "export downloads an archive",
      download !== null && /\.zip$/.test(download.suggestedFilename()),
    );

    // §4.2 gap: a blocked/full write must show the S4.1 alert, not a bare status line.
    await page.evaluate(() => {
      window.__realCreateObjectURL__ = URL.createObjectURL;
      URL.createObjectURL = () => { throw new Error("storage full"); };
    });
    await page.locator("#export-run").click();
    await page
      .waitForFunction(() => !document.getElementById("export-error")?.hidden, null, { timeout: 5000 })
      .then(() => check("export write failure shows the error state", true))
      .catch(() => check("export write failure shows the error state", false));
    const exportErrorText = (await page.locator("#export-error").textContent()) ?? "";
    check(
      "export error states nothing was changed and offers a retry",
      exportErrorText.includes("Export could not be saved") &&
        exportErrorText.includes("Nothing was changed.") &&
        (await page.locator("#export-retry").textContent()) === "Try again",
    );
    check(
      "export error is an alert region",
      (await page.locator("#export-error").getAttribute("role")) === "alert",
    );
    await page.evaluate(() => {
      URL.createObjectURL = window.__realCreateObjectURL__;
    });
    const retryDownload = page.waitForEvent("download", { timeout: 20000 }).catch(() => null);
    await page.locator("#export-retry").click();
    const retried = await retryDownload;
    check(
      "Try again re-runs the export",
      retried !== null && /\.zip$/.test(retried.suggestedFilename()),
    );
    const dir = mkdtempSync(join(tmpdir(), "sonorant-verify-"));
    const exportedPath = join(dir, "exported.zip");
    if (download) await download.saveAs(exportedPath);
    const beforeSessions = await sessionCount(page);

    const newerHeading = "This file was made by a newer version of the app";
    const newerBody =
      "This version cannot read it. Update the app, then import again. Nothing was changed.";
    await page.locator("#import-file").setInputFiles({
      name: "newer.zip",
      mimeType: "application/zip",
      buffer: voiceHistoryZip({ formatVersion: 2 }),
    });
    await page
      .locator("#import-error")
      .waitFor({ state: "visible", timeout: 5000 })
      .catch(() => {});
    check("newer-format archive shows the newer-version alert", await importErrorShown(page, newerHeading, newerBody));
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.waitForTimeout(300);
    check(
      "newer-format archive stays refused on Import and imports nothing",
      (await importErrorShown(page, newerHeading, newerBody)) &&
        (await sessionCount(page)) === beforeSessions,
    );

    const goodZip = voiceHistoryZip({ formatVersion: 1 });
    await page.locator("#import-file").setInputFiles({
      name: "truncated.zip",
      mimeType: "application/zip",
      buffer: goodZip.subarray(0, Math.floor(goodZip.length / 2)),
    });
    await page
      .locator("#import-error")
      .waitFor({ state: "visible", timeout: 5000 })
      .catch(() => {});
    check(
      "truncated archive shows the incomplete-or-damaged alert",
      await importErrorShown(
        page,
        "This file is incomplete or damaged",
        "Nothing was imported. Try the original file again.",
      ),
    );
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await page.waitForTimeout(300);
    check(
      "truncated archive stays refused on Import and imports nothing",
      (await importErrorShown(
        page,
        "This file is incomplete or damaged",
        "Nothing was imported. Try the original file again.",
      )) &&
        (await page.locator("#import-report").textContent())?.trim() === "" &&
        (await page.locator("#import-describe").textContent())?.trim() === "" &&
        (await sessionCount(page)) === beforeSessions,
    );

    if (download) {
      await page.locator("#import-file").setInputFiles({
        name: "exported.zip",
        mimeType: "application/zip",
        buffer: readFileSync(exportedPath),
      });
      await page
        .locator("#import-error")
        .waitFor({ state: "hidden", timeout: 5000 })
        .catch(() => {});
      await page.locator("#import-passphrase").fill("not-the-passphrase");
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await page
        .locator("#import-error")
        .waitFor({ state: "visible", timeout: 20000 })
        .catch(() => {});
      check(
        "wrong passphrase shows the dedicated alert",
        await importErrorShown(
          page,
          "That passphrase did not open the file",
          "Nothing was changed. Check the passphrase and try again.",
        ),
      );
      check(
        "wrong passphrase keeps the passphrase and the chosen file",
        (await page.locator("#import-passphrase").inputValue()) === "not-the-passphrase" &&
          (await page.locator("#import-file").inputValue()) !== "",
      );
      await page.getByRole("button", { name: "Try again" }).click();
      check(
        "Try again focuses the passphrase field",
        await page.evaluate(() => document.activeElement?.id === "import-passphrase"),
      );
      await page.locator("#import-passphrase").fill("verify");
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await page.waitForTimeout(1500);
      check(
        "a valid archive clears the error and imports",
        !(await page.locator("#import-error").isVisible()) &&
          /Added \d+ record/.test(await page.locator("#import-report").textContent()),
      );
    } else {
      check("wrong-passphrase checks ran", false, "no exported archive to re-import");
    }
  } finally {
    if (browser) await browser.close();
    server.kill();
  }

  if (failures.length > 0) {
    console.error(`${failures.length} web check(s) failed: ${failures.join(", ")}`);
    process.exitCode = 1;
  } else {
    console.log("all web checks passed");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
