// Automated browser check for the web app (phase 8). Runs the built bundle against
// a fake microphone and asserts the first-run, live, history and archive paths.
// Exits non-zero on any failure.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
