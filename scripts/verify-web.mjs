// Automated browser check for the web app (phase 8). Runs the built bundle against
// a fake microphone and asserts the first-run, live, history and archive paths.
// Exits non-zero on any failure.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
