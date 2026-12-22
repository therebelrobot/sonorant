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

    await page
      .getByRole("heading", { name: "This app needs your microphone" })
      .waitFor({ timeout: 5000 })
      .then(() => check("microphone permission panel shows", true))
      .catch(() => check("microphone permission panel shows", false));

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
