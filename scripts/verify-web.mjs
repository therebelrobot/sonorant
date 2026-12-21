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
