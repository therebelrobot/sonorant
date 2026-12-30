// Automated browser check for the web app (phase 8). Runs the built bundle against
// a fake microphone and asserts the first-run, live, history and archive paths.
// Exits non-zero on any failure.

import { spawn } from "node:child_process";

import { chromium } from "playwright";

const PORT = Number(process.env.SONORANT_WEB_PORT ?? 4173);
const BASE = `http://localhost:${PORT}`;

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
