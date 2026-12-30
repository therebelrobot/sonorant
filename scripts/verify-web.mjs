// Automated browser check for the web app (phase 8). Runs the built bundle against
// a fake microphone and asserts the first-run, live, history and archive paths.
// Exits non-zero on any failure.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

const PORT = Number(process.env.SONORANT_WEB_PORT ?? 4173);
const BASE = `http://localhost:${PORT}`;
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const VOWEL_WAV = join(REPO_ROOT, "fixtures", "reference", "vowel-150.wav");

/** A 16-bit PCM silence WAV that Chromium's fake capture device can loop. */
function writeSilenceWav(path, { seconds = 2, sampleRate = 44100 } = {}) {
  const dataSize = sampleRate * seconds * 2;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(dataSize, 40);
  writeFileSync(path, wav);
}

const waitForFrames = (page) =>
  page.waitForFunction(
    () => /\d+ frames analysed/.test(document.getElementById("frame-count")?.textContent ?? ""),
    null,
    { timeout: 20000 },
  );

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

async function checkStartupFailure(browser, label, routePattern, handler, expectedHeading) {
  const context = await browser.newContext();
  let routeSeen = false;
  await context.route(routePattern, (route) => {
    routeSeen = true;
    return handler(route);
  });
  const page = await context.newPage();
  try {
    await page.goto(BASE);
    await page.getByRole("button", { name: "Allow microphone" }).click();
    await page.getByRole("radio", { name: "Sustained tone" }).check();
    const heading = page.getByRole("heading", { name: expectedHeading });
    await heading.waitFor({ timeout: 20000 }).catch(() => {});
    check(`${label}: startup failure panel shows`, await heading.isVisible());
    check(`${label}: route intercept applied`, routeSeen);
    check(
      `${label}: panel is role=alert`,
      (await page.locator("#startup-error").getAttribute("role")) === "alert",
    );
    check(
      `${label}: body says nothing was recorded`,
      /Nothing was recorded/.test(await page.locator("#startup-error-body").textContent()),
    );
    check(`${label}: practice is hidden`, await page.locator("#practice").evaluate((n) => n.hidden));
    check(
      `${label}: not shown as microphone blocked`,
      await page.locator("#denied").evaluate((n) => n.hidden),
    );
    check(
      `${label}: reload action is shown`,
      await page.locator("#startup-error-reload").isVisible(),
    );
  } finally {
    await context.close();
  }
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

  const workDir = mkdtempSync(join(tmpdir(), "sonorant-web-"));
  const silenceWav = join(workDir, "silence.wav");
  writeSilenceWav(silenceWav);

  let browser;
  let silentBrowser;
  try {
    await waitForServer();
    browser = await chromium.launch({
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${VOWEL_WAV}`,
      ],
    });
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__SONORANT_FLAGS__ = {
        "enable-local-history": true,
        "enable-history-ab": true,
        "enable-longitudinal-trends": true,
        "enable-fullscreen-monitor": true,
      };
    });
    const page = await context.newPage();
    await page.goto(BASE);

    check(
      "the full-screen monitor link is offered when enabled",
      await page.getByRole("link", { name: "Open the full-screen monitor" }).isVisible(),
    );

    check(
      "microphone permission panel shows",
      await page.getByRole("heading", { name: "This app needs your microphone" }).isVisible(),
    );

    await page.getByRole("button", { name: "Allow microphone" }).click();
    await page
      .getByText("Checking your audio input…")
      .waitFor({ timeout: 2000 })
      .then(() => check("input-integrity check state shows", true))
      .catch(() => check("input-integrity check state shows", false));
    await page
      .getByText("Input looks good.")
      .waitFor({ timeout: 2000 })
      .then(() => check("clean audio input shows the clean state", true))
      .catch(() => check("clean audio input shows the clean state", false));
    await page
      .getByRole("heading", { name: "Live practice" })
      .waitFor({ timeout: 15000 })
      .then(() => check("reaches the live practice view", true))
      .catch(() => check("reaches the live practice view", false));

    check(
      "the exercise chooser shows after permission",
      await page.getByRole("heading", { name: "Choose an exercise" }).isVisible(),
    );
    check("practice body waits for an exercise choice", await page.locator("#practice-body").isHidden());

    await page.getByRole("radio", { name: "Sustained tone" }).check();
    check(
      "choosing an exercise opens the practice body",
      await page.locator("#practice-body").isVisible(),
    );

    await waitForFrames(page)
      .then(() => check("frames flow through the wasm core", true))
      .catch(() => check("frames flow through the wasm core", false));

    await page
      .waitForFunction(
        () => /Pitch: \d+ Hz/.test(document.getElementById("summary-lines")?.textContent ?? ""),
        null,
        { timeout: 20000 },
      )
      .catch(() => {});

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
    check(
      "the stored session records the chosen exercise",
      /Sustained tone/.test(await page.locator("#history-list").textContent()),
    );

    async function canvasHasInk(selector) {
      return page.evaluate((sel) => {
        const canvas = document.querySelector(sel);
        if (!(canvas instanceof HTMLCanvasElement)) return false;
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] !== 0) return true;
        }
        return false;
      }, selector);
    }

    async function waitRecording(text) {
      await page.waitForFunction(
        (expected) =>
          (document.getElementById("recording-status")?.textContent ?? "").startsWith(expected),
        text,
        { timeout: 10000 },
      );
    }

    async function waitHistorySaved() {
      await page.waitForFunction(
        () => /saved|Nothing to save/.test(document.getElementById("history-status")?.textContent ?? ""),
        null,
        { timeout: 10000 },
      );
    }

    // Record a second session (finishing while recording is on closes it).
    await page.getByRole("button", { name: "Turn on recording" }).click();
    await waitRecording("Recording on.");
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      const status = document.getElementById("history-status");
      if (status) status.textContent = "";
    });
    await page.getByRole("button", { name: "Finish session" }).click();
    await waitHistorySaved();
    await waitRecording("Recording is off.");
    check(
      "finishing while recording on stops and saves the session",
      /saved/.test(await page.locator("#history-status").textContent()),
    );

    await page.getByRole("button", { name: "Compare the two most recent" }).click();
    await page.waitForFunction(
      () => {
        const view = document.getElementById("compare-view");
        return view && !view.hidden;
      },
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(400);
    check(
      "one recorded and one unrecorded session shows the no-audio caveat",
      (await page.locator("#compare-caveats").textContent())?.includes(
        "This session has no recording, so only the measurements can be compared.",
      ),
    );
    check(
      "only the available side renders a waveform trace",
      (await page.locator("#compare-earlier-figure").isHidden()) &&
        (await page.locator("#compare-now-figure").isVisible()) &&
        (await canvasHasInk("#compare-now-trace")),
    );

    // Record a third session and stop explicitly before finishing.
    await page.getByRole("button", { name: "Turn on recording" }).click();
    await waitRecording("Recording on.");
    await page.waitForTimeout(900);
    await page.getByRole("button", { name: "Stop recording" }).click();
    await waitRecording("Recording is off.");
    await page.evaluate(() => {
      const status = document.getElementById("history-status");
      if (status) status.textContent = "";
    });
    await page.getByRole("button", { name: "Finish session" }).click();
    await waitHistorySaved();
    await page.getByRole("button", { name: "Compare the two most recent" }).click();
    await page
      .waitForFunction(
        () =>
          !document.getElementById("compare-earlier-figure")?.hidden &&
          !document.getElementById("compare-now-figure")?.hidden,
        null,
        { timeout: 5000 },
      )
      .catch(() => {});
    await page.waitForTimeout(300);
    check(
      "two recorded sessions omit the no-audio caveat",
      !(await page.locator("#compare-caveats").textContent())?.includes(
        "This session has no recording",
      ) && (await page.locator("#compare-labels").textContent()) === "Comparing Earlier with Now.",
    );
    check(
      "both recorded sides render labelled waveform traces",
      (await page.locator("#compare-earlier-figure").isVisible()) &&
        (await page.locator("#compare-now-figure").isVisible()) &&
        (await canvasHasInk("#compare-earlier-trace")) &&
        (await canvasHasInk("#compare-now-trace")),
    );

    await page.locator("#export-passphrase").fill("verify");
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

    const processedContext = await browser.newContext();
    const processedPage = await processedContext.newPage();
    await processedPage.goto(BASE);
    await processedPage.evaluate(() => {
      const original = MediaStreamTrack.prototype.getSettings;
      MediaStreamTrack.prototype.getSettings = function () {
        return { ...original.call(this), autoGainControl: true, channelCount: 2 };
      };
    });
    await processedPage.getByRole("button", { name: "Allow microphone" }).click();
    const warningShown = await processedPage
      .getByRole("heading", { name: "Your device is applying audio processing" })
      .waitFor({ timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    check("platform processing shows the S1.3 warning", warningShown);
    const warningRegion = await processedPage.evaluate(() => {
      const warning = document.getElementById("integrity-warning");
      const button = document.getElementById("integrity-continue");
      const box = button.getBoundingClientRect();
      return {
        role: warning?.getAttribute("role"),
        body: document.getElementById("integrity-body")?.textContent,
        buttonText: button?.textContent,
        buttonWidth: box.width,
        buttonHeight: box.height,
      };
    });
    check(
      "the warning is a status region with the S1.3 copy",
      warningRegion.role === "status" &&
        warningRegion.body ===
          "This app cannot turn that off. Measurements that depend on level may be less accurate. You can keep going." &&
        warningRegion.buttonText === "Continue",
      JSON.stringify(warningRegion),
    );
    check(
      "Continue is at least 44x44 CSS px",
      warningRegion.buttonWidth >= 44 && warningRegion.buttonHeight >= 44,
      `${warningRegion.buttonWidth}x${warningRegion.buttonHeight}`,
    );
    await processedPage.getByRole("button", { name: "Continue" }).click();
    await processedPage
      .getByRole("heading", { name: "Live practice" })
      .waitFor({ timeout: 15000 })
      .then(() => check("Continue advances to practice", true))
      .catch(() => check("Continue advances to practice", false));
    await processedContext.close();

    // S4.3 migration prompt: a schema version the previous release cannot read.
    const legacySeeded = await page.evaluate(async () => {
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open("sonorant");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = database.transaction("session", "readwrite");
      const store = tx.objectStore("session");
      const rows = await new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      for (const row of rows) {
        row.schema_version = 0;
        store.put(row);
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      database.close();
      return rows.length;
    });
    check("seeded a legacy schema row", legacySeeded > 0);

    // The app's DB_VERSION is 1, so a store from the previous release is that
    // same version. Map a versioned open to 2 to simulate the next schema
    // version: any open before Continue would then perform a real upgrade, and
    // Continue is expected to open at the current version and upgrade after.
    await page.addInitScript(() => {
      window.__idb = { calls: [] };
      const realOpen = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, version) {
        const call = { name, version: version ?? null, upgraded: false };
        window.__idb.calls.push(call);
        const request =
          version === undefined || version === null
            ? realOpen.call(this, name)
            : realOpen.call(this, name, version + 1);
        request.addEventListener("upgradeneeded", () => {
          call.upgraded = true;
        });
        return request;
      };
    });

    await page.reload();
    await page
      .getByRole("heading", { name: "This update changes how history is stored" })
      .waitFor({ timeout: 5000 })
      .then(() => check("migration prompt shows for a legacy schema version", true))
      .catch(() => check("migration prompt shows for a legacy schema version", false));
    check(
      "migration prompt body matches S4.3 copy",
      (await page.locator("#migration-body").textContent()) ===
        "The previous version of the app will not be able to open it. Export a backup first if you may need to go back.",
    );
    check(
      "migration prompt replaces the permission panel",
      !(await page.getByRole("heading", { name: "This app needs your microphone" }).isVisible()),
    );
    check(
      "migration actions are present",
      (await page.getByRole("button", { name: "Export a backup" }).isVisible()) &&
        (await page.getByRole("button", { name: "Continue" }).isVisible()),
    );

    await page.getByRole("button", { name: "Export a backup" }).click();
    await page
      .waitForFunction(
        () =>
          document.getElementById("migration-status")?.textContent ===
          "Enter a passphrase to encrypt the backup.",
        null,
        { timeout: 3000 },
      )
      .then(() => check("backup export requires a passphrase", true))
      .catch(() => check("backup export requires a passphrase", false));

    await page.locator("#migration-passphrase").fill("verify-backup");
    const backupDownloadPromise = page.waitForEvent("download", { timeout: 20000 }).catch(() => null);
    await page.getByRole("button", { name: "Export a backup" }).click();
    const backupDownload = await backupDownloadPromise;
    check(
      "backup export downloads an archive",
      backupDownload !== null && /^sonorant-backup-\d+\.zip$/.test(backupDownload.suggestedFilename()),
    );
    await page
      .waitForFunction(
        () => /Backup saved/.test(document.getElementById("migration-status")?.textContent ?? ""),
        null,
        { timeout: 5000 },
      )
      .then(() => check("backup export reports success", true))
      .catch(() => check("backup export reports success", false));

    const callsBeforeContinue = await page.evaluate(() => window.__idb.calls);
    check(
      "the store is read without upgrading before the prompt is answered",
      callsBeforeContinue.length > 0 &&
        callsBeforeContinue.every((call) => call.version === null && !call.upgraded),
    );

    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("heading", { name: "This app needs your microphone" })
      .waitFor({ timeout: 5000 })
      .then(() => check("Continue proceeds to the normal first-run flow", true))
      .catch(() => check("Continue proceeds to the normal first-run flow", false));
    const callsAfterContinue = await page.evaluate(() => window.__idb.calls);
    check(
      "Continue opens the store at the current version and upgrades it",
      callsAfterContinue.length > callsBeforeContinue.length &&
        callsAfterContinue
          .slice(callsBeforeContinue.length)
          .some((call) => call.version !== null && call.upgraded),
    );

    await page.reload();
    await page
      .getByRole("heading", { name: "This app needs your microphone" })
      .waitFor({ timeout: 5000 })
      .then(() => check("migration prompt does not return after acknowledge", true))
      .catch(() => check("migration prompt does not return after acknowledge", false));
    check(
      "migration prompt stays hidden after acknowledge",
      !(await page
        .getByRole("heading", { name: "This update changes how history is stored" })
        .isVisible()),
    );

    await page.getByRole("button", { name: "Allow microphone" }).click();
    await page
      .getByRole("heading", { name: "Live practice" })
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    await page.getByRole("radio", { name: "Sustained tone" }).check();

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

    const exportPath = download ? await download.path().catch(() => null) : null;

    await page.locator("#import-file").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("This is a plain text file, not a Sonorant archive."),
    });
    const importError = page.locator("#import-error");
    await importError.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    check("wrong file type shows the import error panel", await importError.isVisible());
    check(
      "import error panel is role=alert",
      (await importError.getAttribute("role")) === "alert",
    );
    check(
      "import error heading names the wrong file type",
      (await page.locator("#import-error-heading").textContent()) ===
        "This file is not a Sonorant history archive",
    );
    check(
      "import error body says nothing was imported",
      /Nothing was imported/.test(await page.locator("#import-error-body").textContent()),
    );
    check(
      "import error action offers recovery",
      await page.getByRole("button", { name: "Choose another file" }).isVisible(),
    );
    check(
      "wrong file type clears the prior description",
      (await page.locator("#import-describe").textContent()) === "",
    );
    await page.getByRole("button", { name: "Import", exact: true }).click();
    check(
      "wrong file type is not ready to import",
      /Choose a file first/.test(await page.locator("#import-report").textContent()),
    );

    if (exportPath) {
      const chooserPromise = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
      await page.getByRole("button", { name: "Choose another file" }).click();
      const chooser = await chooserPromise;
      check("choosing another file opens the picker", chooser !== null);
      if (chooser) await chooser.setFiles(exportPath);
      await page
        .waitForFunction(
          () =>
            document.getElementById("import-error")?.hidden === true &&
            /Sonorant voice history/.test(
              document.getElementById("import-describe")?.textContent ?? "",
            ),
          null,
          { timeout: 10000 },
        )
        .catch(() => {});
      check("a valid archive clears the import error", await importError.isHidden());
      check(
        "a valid archive is described again",
        /Sonorant voice history/.test(await page.locator("#import-describe").textContent()),
      );
    }

    const brokenContext = await browser.newContext();
    const brokenPage = await brokenContext.newPage();
    await brokenPage.goto(BASE);
    await brokenPage.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open("sonorant", 999);
          request.onupgradeneeded = () => {};
          request.onsuccess = () => {
            request.result.close();
            resolve(true);
          };
          request.onerror = () => reject(request.error);
        }),
    );
    await brokenPage.getByRole("button", { name: "Allow microphone" }).click();
    await brokenPage
      .getByRole("heading", { name: "Live practice" })
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    await brokenPage.getByRole("radio", { name: "Sustained tone" }).check();
    const historyError = brokenPage.locator("#history-error");
    await historyError.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    check("unreadable local store shows the history error", await historyError.isVisible());
    check(
      "history error is role=alert",
      (await historyError.getAttribute("role")) === "alert",
    );
    check(
      "history error heading names the load failure",
      (await brokenPage.locator("#history-error-heading").textContent()) ===
        "History could not be loaded",
    );
    check(
      "history error body says data is still on the device",
      (await brokenPage.locator("#history-error-body").textContent()) ===
        "The local store could not be read. Your data is still on this device. Try reloading.",
    );
    check(
      "history error does not render the message as a list item",
      (await brokenPage.locator("#history-list").textContent()) === "",
    );
    const historyReload = brokenPage.getByRole("button", { name: "Reload" });
    check("history load error offers a Reload action", await historyReload.isVisible());
    const reloaded = brokenPage
      .waitForEvent("framenavigated", {
        predicate: (frame) => frame === brokenPage.mainFrame(),
        timeout: 5000,
      })
      .catch(() => null);
    await historyReload.click();
    check("Reload action reloads the page", (await reloaded) !== null);
    await brokenContext.close();

    const wasm = await readFile(
      new URL("../apps/web/dist/vendor/sonorant/pkg/sonorant_ffi_bg.wasm", import.meta.url),
    );
    const tampered = Buffer.from(wasm);
    tampered[tampered.length - 1] ^= 0xff;
    await checkStartupFailure(
      browser,
      "wasm checksum mismatch",
      "**/vendor/sonorant/pkg/sonorant_ffi_bg.wasm",
      (route) => route.fulfill({ status: 200, contentType: "application/wasm", body: tampered }),
      "The analysis core file could not be checked",
    );

    await checkStartupFailure(
      browser,
      "CORE_ABI_VERSION mismatch",
      "**/vendor/sonorant/dist/index.js",
      async (route) => {
        const response = await route.fetch();
        const original = await response.text();
        const modified = original.replace(
          "var CORE_ABI_VERSION = 1;",
          "var CORE_ABI_VERSION = 999;",
        );
        if (modified === original) throw new Error("could not alter CORE_ABI_VERSION");
        await route.fulfill({
          response,
          body: modified,
          headers: { ...response.headers(), "content-type": "text/javascript; charset=utf-8" },
        });
      },
      "This app and its analysis core do not match",
    );

    await page.getByRole("button", { name: "Turn on recording" }).click();
    await page
      .waitForFunction(
        () => document.getElementById("recording-status")?.textContent?.startsWith("Recording on"),
        null,
        { timeout: 5000 },
      )
      .catch(() => {});

    const readRecording = () =>
      page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        for await (const [name, handle] of root.entries()) {
          if (handle.kind !== "file" || !name.endsWith(".wav")) continue;
          const file = await handle.getFile();
          if (file.size <= 44) continue;
          const bytes = new Uint8Array(await file.arrayBuffer());
          const view = new DataView(bytes.buffer);
          return {
            name,
            size: file.size,
            riffSize: view.getUint32(4, true),
            dataSize: view.getUint32(40, true),
          };
        }
        return null;
      });

    let recorded = null;
    for (let i = 0; i < 40 && recorded === null; i++) {
      recorded = await readRecording();
      if (recorded === null) await page.waitForTimeout(100);
    }
    const validWav = (file) =>
      file !== null &&
      file.riffSize === file.size - 8 &&
      file.dataSize === file.size - 44 &&
      file.dataSize % 4 === 0;
    check(
      "recording commits a valid WAV to OPFS before close",
      validWav(recorded),
      JSON.stringify(recorded),
    );

    await page.reload();
    const persisted = await readRecording();
    check(
      "an opt-in recording survives reloading the page",
      validWav(persisted),
      JSON.stringify(persisted),
    );

    // Full-screen monitor page (issue #14).
    await page.goto(`${BASE}/monitor.html`);
    check(
      "monitor opens on its target setup",
      await page.getByRole("heading", { name: "Set your targets" }).isVisible(),
    );

    await page.getByRole("button", { name: "Start monitoring" }).click();
    await page
      .locator("#monitor-live")
      .waitFor({ state: "visible", timeout: 15000 })
      .then(() => check("monitor reaches the live view", true))
      .catch(() => check("monitor reaches the live view", false));

    await page
      .waitForFunction(
        () => /\d+ frames analysed/.test(document.getElementById("monitor-frames")?.textContent ?? ""),
        null,
        { timeout: 20000 },
      )
      .then(() => check("monitor receives frames from the core", true))
      .catch(() => check("monitor receives frames from the core", false));
    check(
      "monitor trace caption states the smoothing mode",
      /Smoothed, 120 ms/.test(await page.locator("#monitor-trace-caption").textContent()),
    );
    check(
      "monitor canvas accessible name states the smoothing mode",
      /Smoothed, 120 ms/.test((await page.locator("#monitor-canvas").getAttribute("aria-label")) ?? ""),
    );

    await page.getByRole("button", { name: "End session" }).click();
    await page
      .getByRole("heading", { name: "Session statistics" })
      .waitFor({ state: "visible", timeout: 5000 })
      .then(() => check("monitor reports statistics after a session", true))
      .catch(() => check("monitor reports statistics after a session", false));

    const statsLines = await page.locator("#monitor-stats-lines li").allTextContents();
    check(
      "statistics cover both pitch and resonance",
      statsLines.length === 2 && /Pitch:/.test(statsLines[0]) && /Resonance:/.test(statsLines[1]),
    );
    check(
      "each channel gives the four measures or an honest no-data line",
      statsLines.length === 2 &&
        statsLines.every(
          (line) =>
            (/average/.test(line) && /median/.test(line) && /max/.test(line) && /min/.test(line)) ||
            /no data/.test(line),
        ),
    );

    await browser.close();
    browser = null;

    // A session with no voiced frames (silence, TDD §4.1) gets its own state and
    // is not written to history (§4.2 gap).
    silentBrowser = await chromium.launch({
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${silenceWav}`,
      ],
    });
    const silentContext = await silentBrowser.newContext();
    await silentContext.addInitScript(() => {
      window.__SONORANT_FLAGS__ = { "enable-local-history": true };
    });
    const silentPage = await silentContext.newPage();
    await silentPage.goto(BASE);
    await silentPage.getByRole("button", { name: "Allow microphone" }).click();
    await silentPage.getByRole("radio", { name: "Sustained tone" }).check();
    await waitForFrames(silentPage).catch(() => {});
    await silentPage
      .waitForFunction(
        () => /unvoiced/.test(document.getElementById("summary-lines")?.textContent ?? ""),
        null,
        { timeout: 10000 },
      )
      .catch(() => {});
    await silentPage.getByRole("button", { name: "Finish session" }).click();
    await silentPage
      .waitForFunction(
        () => /No voiced sound was captured/.test(document.getElementById("history-status")?.textContent ?? ""),
        null,
        { timeout: 5000 },
      )
      .catch(() => {});
    const silentStatus = await silentPage.locator("#history-status").textContent();
    check(
      "a silent session says no voiced sound was captured",
      /No voiced sound was captured/.test(silentStatus),
    );
    check(
      "a silent session is not saved",
      !/Session saved to this device/.test(silentStatus),
    );
    await silentPage.getByRole("button", { name: "Open history" }).click();
    await silentPage.waitForTimeout(200);
    check(
      "a silent session is absent from history",
      /No sessions yet/.test(await silentPage.locator("#history-list").textContent()),
    );
  } finally {
    if (browser) await browser.close();
    if (silentBrowser) await silentBrowser.close();
    server.kill();
    rmSync(workDir, { recursive: true, force: true });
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
