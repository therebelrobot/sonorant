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
    await context.grantPermissions(["microphone", "clipboard-read", "clipboard-write"], {
      origin: BASE,
    });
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

    const visText = await page.locator("article.vis").innerText();
    check("the visualizations page shows a breadcrumb", (await page.locator("nav.breadcrumb").count()) === 1);
    check(
      "the pad legend names both axes and shapes",
      /Pitch \(Hz\) across/.test(visText) &&
        /Resonance \(st\) up/.test(visText) &&
        /circles/.test(visText) &&
        /squares/.test(visText),
    );
    check(
      "the microphone privacy note is shown before Start",
      /only opened when you press Start/.test(visText),
    );
    check("the no-composite-score note is shown", /No single composite score/.test(visText));
    check(
      "the illustrative boundary caveat is shown",
      /Illustrative data — not a measurement/.test(visText),
    );
    check(
      "the developer guide CTA is present",
      (await page.getByRole("link", { name: "Read the developer guide" }).count()) >= 1,
    );

    await page.goto(`${BASE}#/`, { waitUntil: "networkidle" });
    check(
      "the home header shows the Direction B brand mark",
      (await page.locator("header .brand svg").count()) === 1,
    );
    check("the home shows two audience cards", (await page.locator(".audience-card").count()) === 2);
    check(
      "the practice tool CTA uses the safe fallback",
      (await page.getByRole("link", { name: "Open the practice tool" }).getAttribute("href")) ===
        "#/visualizations",
    );
    check(
      "the audience CTAs route to the right pages",
      (await page.getByRole("link", { name: "Read the developer guide" }).getAttribute("href")) ===
        "#/guide" &&
        (await page.getByRole("link", { name: "Browse packages" }).getAttribute("href")) ===
          "#/packages" &&
        (await page.getByRole("link", { name: "Try the visualizations" }).getAttribute("href")) ===
          "#/visualizations",
    );
    check(
      "the plateau card is marked illustrative",
      /ILLUSTRATIVE — not a measurement/.test(await page.locator(".plateau-card").innerText()),
    );
    check("all eight principles remain", (await page.locator(".principles__row").count()) === 8);

    const themeButton = page.getByRole("button", { name: /theme$/ });
    const beforeTheme = await page.evaluate(() => document.documentElement.dataset.theme);
    await themeButton.click();
    const savedTheme = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem("sonorant-docs-theme"),
    }));
    check(
      "theme toggle flips and persists",
      savedTheme.theme !== beforeTheme && savedTheme.stored === savedTheme.theme,
    );
    await themeButton.click();

    await page.setViewportSize({ width: 390, height: 844 });
    const menuButton = page.getByRole("button", { name: "Open navigation menu" });
    const menuBox = await menuButton.boundingBox();
    check(
      "mobile menu button is at least 44×44",
      Boolean(menuBox && menuBox.width >= 44 && menuBox.height >= 44),
      menuBox ? `${Math.round(menuBox.width)}×${Math.round(menuBox.height)}` : "missing",
    );
    await menuButton.click();
    const primaryNav = page.getByRole("navigation", { name: "Primary" });
    const mobileLinks = await primaryNav.getByRole("link").count();
    check(
      "mobile menu opens the four-route panel",
      mobileLinks === 4 && (await primaryNav.getByRole("link").first().isVisible()),
      `${mobileLinks} link(s)`,
    );
    await page.keyboard.press("Escape");
    check(
      "mobile menu closes on Escape",
      (await page
        .getByRole("button", { name: "Open navigation menu" })
        .getAttribute("aria-expanded")) === "false",
    );
    await page.setViewportSize({ width: 1280, height: 720 });

    for (const [hash, heading] of [
      ["#/guide", "Developer guide"],
      ["#/packages", "Packages"],
      ["#/", "See what is actually changing in your voice."],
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

    await page.goto(`${BASE}#/guide`, { waitUntil: "domcontentloaded" });
    const tocLinks = page.getByRole("navigation", { name: "On this page" }).getByRole("link");
    check("the guide outline lists all seven sections", (await tocLinks.count()) === 7);
    const sectionAnchors = await page.locator("article.prose h2[id]").count();
    check("all seven guide sections have stable ids", sectionAnchors === 7, `${sectionAnchors}`);
    check(
      "the guide breadcrumb links back home",
      (await page
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByRole("link", { name: "Home" })
        .getAttribute("href")) === "#/",
    );
    check("the guide uses three callouts", (await page.locator(".callout").count()) === 3);
    check(
      "the guide ends with the Continue CTA",
      (await page.getByRole("link", { name: "Continue to Visualizations" }).getAttribute("href")) ===
        "#/visualizations",
    );

    await tocLinks.getByText("Architecture").click();
    await page.waitForTimeout(400);
    check(
      "the outline link moves keyboard focus to its section",
      (await page.evaluate(() => document.activeElement?.id)) === "architecture",
    );

    const firstCopy = page.locator(".code").first().getByRole("button", { name: /^Copy/ });
    await firstCopy.click();
    await page.waitForFunction(
      () => document.querySelector(".code__status")?.textContent?.includes("Copied."),
      null,
      { timeout: 3000 },
    );
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check(
      "the Copy control copies the exact code sample",
      copied === (await page.locator(".code__pre code").first().textContent()),
    );

    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error("denied")) },
      });
    });
    await page.locator(".code").nth(1).getByRole("button", { name: /^Copy/ }).click();
    const failed = await page
      .waitForFunction(
        () => document.querySelectorAll(".code__status")[1]?.textContent?.includes("Copy failed"),
        null,
        { timeout: 3000 },
      )
      .then(() => true)
      .catch(() => false);
    check(
      "clipboard failure leaves a recoverable selection",
      failed && (await page.evaluate(() => (window.getSelection()?.toString() ?? "").length > 0)),
    );

    // Guide mobile layout against D03 (issue #50).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}#/guide`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Developer guide", exact: false }).first().waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    const tocColumns = await page.locator(".toc__list").evaluate((list) => {
      const style = getComputedStyle(list);
      const items = [...list.querySelectorAll("li")].map((li) => li.getBoundingClientRect());
      const left = items.filter((box) => Math.abs(box.x - items[0].x) < 1).length;
      return {
        tracks: style.gridTemplateColumns.split(" ").filter(Boolean).length,
        left,
        right: items.length - left,
      };
    });
    check(
      "the guide outline is a two-column grid at 390px",
      tocColumns.tracks === 2 && tocColumns.left === 4 && tocColumns.right === 3,
      JSON.stringify(tocColumns),
    );
    const guideMobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    check("the guide page does not overflow at 390px", !guideMobileOverflow);
    const codeBlocks = await page.locator(".code__pre").evaluateAll((pres) =>
      pres.map((pre) => {
        const style = getComputedStyle(pre);
        const code = pre.querySelector("code");
        const codeStyle = code ? getComputedStyle(code) : null;
        return {
          scroll: pre.scrollWidth - pre.clientWidth,
          whiteSpace: codeStyle?.whiteSpace,
          overflowWrap: codeStyle?.overflowWrap,
        };
      }),
    );
    check(
      "guide code blocks fit 390px without arbitrary wrapping or overflow",
      codeBlocks.length === 6 &&
        codeBlocks.every(
          (block) =>
            block.scroll <= 1 &&
            block.whiteSpace === "pre" &&
            block.overflowWrap !== "anywhere",
        ),
      JSON.stringify(codeBlocks),
    );
    const calloutShape = await page.locator(".callout").evaluateAll((nodes) =>
      nodes.map((node) => ({
        kicker: node.querySelector(".callout__kicker")?.textContent ?? null,
        title: node.querySelector(".callout__title")?.textContent ?? "",
        body: node.querySelector(".callout__body")?.textContent ?? "",
        border: getComputedStyle(node).borderLeftWidth,
      })),
    );
    check(
      "guide callouts show accent bar, title and body without kickers",
      calloutShape.length === 3 &&
        calloutShape.every(
          (callout) => callout.kicker === null && callout.title.length > 0 && callout.body.length > 0,
        ) &&
        calloutShape.every((callout) => callout.border === "4px"),
      JSON.stringify(calloutShape),
    );
    const architectureRows = await page
      .locator(".guide-architecture li")
      .evaluateAll((items) =>
        items.map((item) => {
          const style = getComputedStyle(item);
          return {
            border: style.borderLeftWidth,
            marker: style.listStyleType,
            text: item.textContent?.trim() ?? "",
          };
        }),
      );
    check(
      "the architecture statements render as accent-bar rows",
      architectureRows.length === 5 &&
        architectureRows.every(
          (row) => row.border === "3px" && row.marker === "none" && row.text.length > 0,
        ),
      JSON.stringify(architectureRows),
    );
    const installBlock = await page.locator(".code").first().boundingBox();
    check(
      "the Install code block is visible within the first 390x844 paint",
      installBlock !== null && installBlock.y >= 0 && installBlock.y + installBlock.height <= 844,
      JSON.stringify(installBlock),
    );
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
