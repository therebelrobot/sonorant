// Automated browser check for the docs site (issue #4). Builds are assumed done;
// this serves apps/docs/dist through `vite preview` (so the /<repo>/ base applies)
// and asserts the visualization demo renders and every route loads, with no
// console error. Exits non-zero on any failure.
//
// Usage: node scripts/verify-docs.mjs

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

import { docsPreviewArgs, docsPreviewUrl } from "./docs-preview.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.SONORANT_DOCS_PORT ?? 4180);
const BASE_PATH = process.env.DOCS_BASE ?? "/sonorant/";
const BASE = docsPreviewUrl(PORT, BASE_PATH);

const failures = [];
function check(label, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const response = await fetch(BASE);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("docs preview server did not start");
}

async function stopPreview(server) {
  if (!server?.pid) return;
  if (process.platform === "win32") {
    try {
      server.kill("SIGTERM");
    } catch {
      // already gone
    }
    return;
  }
  const alive = () => {
    try {
      process.kill(-server.pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    return;
  }
  for (let i = 0; i < 40 && alive(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (alive()) {
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

async function main() {
  const server = spawn("npm", docsPreviewArgs(PORT), {
    cwd: repoRoot,
    stdio: "ignore",
    detached: process.platform !== "win32",
  });

  const consoleErrors = [];
  let browser;
  try {
    await waitForServer();
    browser = await chromium.launch({
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    });
    const context = await browser.newContext();
    await context.grantPermissions(["microphone"], { origin: BASE });
    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    await page.goto(`${BASE}#/visualizations`, { waitUntil: "networkidle" });
    await page.waitForSelector("figure.sonorant-pad svg", { timeout: 15000 });
    check("the pitch/resonance pad draws points", (await page.locator("figure.sonorant-pad circle").count()) >= 10);

    const summary = await page.locator(".sonorant-summary").innerText();
    check("the frame summary renders a pitch line", /Pitch:/.test(summary));

    check(
      "the trend chart renders a trace",
      (await page.locator("figure.sonorant-trend svg path").count()) >= 1,
    );

    for (const [hash, heading] of [
      ["#/guide", "Developer guide"],
      ["#/packages", "Packages"],
      ["#/", "Sonorant"],
    ]) {
      await page.goto(`${BASE}${hash}`, { waitUntil: "domcontentloaded" });
      const visible = await page
        .getByRole("heading", { name: heading, exact: false })
        .first()
        .waitFor({ timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(`the ${heading} page renders`, visible);
    }

    // Packages page (issue #52): npm cards, crate list, callout, licence and CTAs.
    await page.goto(`${BASE}#/packages`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Packages", exact: false }).first().waitFor();
    const packagesText = await page.locator("article.packages").innerText();
    check(
      "the packages page shows a Home / Packages breadcrumb",
      (await page.locator("article.packages nav.breadcrumb li").allInnerTexts()).join("/") ===
        "Home/Packages",
    );
    const npmCards = await page.locator("article.packages .package-card").allInnerTexts();
    check(
      "all three npm packages show a name, description and install line",
      npmCards.length === 3 &&
        ["sonorant", "sonorant-cli", "sonorant-react"].every((name, i) =>
          npmCards[i].includes(name) && npmCards[i].includes(`npm install ${name}`),
        ),
    );
    const crates = await page.locator("article.packages .crate-list__item").allInnerTexts();
    check(
      "all seven Rust crates are listed and sonorant-cli is marked Rust",
      crates.length === 7 &&
        crates.some((text) => text.includes("sonorant-cli (Rust)")) &&
        crates.some((text) => text.includes("sonorant-core")),
    );
    check(
      "the name-collision callout is shown",
      /Same name, two registries/.test(packagesText) &&
        /crates\.io/.test(packagesText) &&
        /npm/.test(packagesText),
    );
    check(
      "the licence and supply-chain text is retained",
      /Unlicense/.test(packagesText) &&
        /cargo-deny/.test(packagesText) &&
        /provenance/.test(packagesText) &&
        /recorded and compared at startup/.test(packagesText),
    );
    check(
      "the packages page CTAs are present",
      (await page.getByRole("link", { name: "Read the developer guide" }).count()) >= 1 &&
        (await page.getByRole("link", { name: "Try the visualizations" }).count()) >= 1,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    const packagesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    check("the packages page does not overflow at 390px", !packagesOverflow);
    await page.setViewportSize({ width: 1280, height: 800 });

    check("no console errors", consoleErrors.length === 0, consoleErrors.join(" | "));

    // The live path loads the real WASM core and captures the (fake) microphone.
    // The fake device is not a voiced vowel, so the smoothed pad correctly draws
    // no points for those low-confidence frames; frames reaching the summary are
    // what proves the analysis path ran in the browser.
    await page.goto(`${BASE}#/visualizations`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Live microphone" }).click();
    await page.getByRole("button", { name: "Start microphone" }).click();
    const live = await page
      .waitForFunction(
        () =>
          (document.querySelector(".sonorant-summary__lines")?.textContent ?? "").includes("Pitch:"),
        null,
        { timeout: 20000 },
      )
      .then(() => true)
      .catch(() => false);
    check("the live microphone path analyses frames in-browser", live);
    if (!live) {
      const status = await page.locator(".demo-controls__row .note").first().innerText().catch(() => "");
      check("the live path reported why", false, status);
    }
  } catch (error) {
    check("the docs smoke run completed", false, String(error));
  } finally {
    if (browser) await browser.close();
    await stopPreview(server);
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} docs check(s) failed: ${failures.join(", ")}`);
    process.exitCode = 1;
  } else {
    console.log("\nall docs checks passed");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
