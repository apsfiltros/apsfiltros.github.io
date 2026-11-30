// Behaviour tests for main.js in a real browser (Chromium via Playwright).
//
//   npm test                      skips these if Playwright isn't installed
//   REQUIRE_BROWSER=1 npm test    fails instead of skipping (CI sets this)
//
// Playwright isn't a dependency of the site; CI installs it just for this.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, extname, normalize } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

let chromium = null;
try {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
} catch {
  if (process.env.REQUIRE_BROWSER) throw new Error("REQUIRE_BROWSER is set but Playwright isn't installed");
}
const skip = chromium ? false : "Playwright not installed";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

let server, browser, base;

before(async () => {
  if (skip) return;
  server = createServer(async (req, res) => {
    let path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (path.endsWith("/")) path += "index.html";
    try {
      const body = await readFile(join(ROOT, path));
      res.writeHead(200, { "Content-Type": TYPES[extname(path)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function page(viewport = { width: 1280, height: 800 }) {
  const p = await browser.newPage({ viewport });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e));
  await p.goto(`${base}/`);
  p.assertNoErrors = () => assert.deepEqual(errors, []);
  return p;
}

const lightboxState = (p) =>
  p.evaluate(() => {
    const lb = document.getElementById("lightbox");
    return { hidden: lb.hidden, isOpen: lb.classList.contains("is-open") };
  });

const menuOpen = (p) =>
  p.evaluate(() => [
    document.getElementById("nav-menu").classList.contains("open"),
    document.getElementById("nav-toggle").getAttribute("aria-expanded"),
  ]);

const langOpen = (p) => p.evaluate(() => document.querySelector(".lang-switcher details").open);

test("lightbox fades out when closed, then is hidden", { skip }, async () => {
  const p = await page();
  await p.click(".gallery-trigger");
  await p.waitForFunction(() => document.getElementById("lightbox").classList.contains("is-open"));
  await p.keyboard.press("Escape");
  // Still on screen (fading), not cut off at once
  assert.deepEqual(await lightboxState(p), { hidden: false, isOpen: false });
  await p.waitForFunction(() => document.getElementById("lightbox").hidden, null, { timeout: 2000 });
  assert.equal(await p.evaluate(() => document.activeElement.classList.contains("gallery-trigger")), true);
  p.assertNoErrors();
  await p.close();
});

test("opening and closing within one frame doesn't leave the lightbox stuck open", { skip }, async () => {
  const p = await page();
  await p.evaluate(() => {
    document.querySelector(".gallery-trigger").click();
    document.getElementById("lightbox-close").click();
  });
  await p.waitForFunction(() => document.getElementById("lightbox").hidden, null, { timeout: 2000 });
  assert.deepEqual(await lightboxState(p), { hidden: true, isOpen: false });
  p.assertNoErrors();
  await p.close();
});

test("reopening the lightbox while it fades out keeps it open", { skip }, async () => {
  const p = await page();
  await p.click(".gallery-trigger");
  await p.waitForFunction(() => document.getElementById("lightbox").classList.contains("is-open"));
  await p.evaluate(() => {
    document.getElementById("lightbox-close").click();
    document.querySelector(".gallery-trigger").click();
  });
  await p.waitForTimeout(600);
  assert.deepEqual(await lightboxState(p), { hidden: false, isOpen: true });
  await p.close();
});

test("lightbox: arrows, counter, Tab wraps, background and back-to-top are inert", { skip }, async () => {
  const p = await page();
  await p.evaluate(() => window.scrollTo({ top: 2000, behavior: "instant" }));
  await p.click(".gallery-trigger");
  const counter = () => p.textContent(".lightbox-counter");
  const first = await counter();
  await p.keyboard.press("ArrowRight");
  assert.notEqual(await counter(), first);
  await p.keyboard.press("ArrowLeft");
  assert.equal(await counter(), first);

  assert.equal(await p.evaluate(() => document.activeElement.id), "lightbox-close");
  await p.keyboard.press("Tab");
  await p.keyboard.press("Tab");
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.id), "lightbox-close");

  assert.deepEqual(
    await p.evaluate(() => [document.querySelector("main").inert, document.getElementById("back-to-top").inert]),
    [true, true]
  );
  await p.keyboard.press("Escape");
  assert.deepEqual(
    await p.evaluate(() => [document.querySelector("main").inert, document.getElementById("back-to-top").inert]),
    [false, false]
  );
  await p.close();
});

test("a drag from the photo onto the backdrop doesn't close the lightbox; a click on the backdrop does", { skip }, async () => {
  const p = await page();
  await p.click(".gallery-trigger");
  await p.waitForFunction(() => document.getElementById("lightbox").classList.contains("is-open"));
  const img = await p.locator(".lightbox-content img").boundingBox();
  await p.mouse.move(img.x + img.width / 2, img.y + img.height / 2);
  await p.mouse.down();
  await p.mouse.move(5, 400);
  await p.mouse.up();
  assert.equal((await lightboxState(p)).isOpen, true);

  await p.mouse.click(5, 400);
  assert.equal((await lightboxState(p)).isOpen, false);
  await p.close();
});

test("Escape closes the language menu first, then the mobile menu", { skip }, async () => {
  const p = await page({ width: 400, height: 800 });
  await p.click("#nav-toggle");
  await p.click(".lang-switcher summary");
  assert.deepEqual([await menuOpen(p), await langOpen(p)], [[true, "true"], true]);

  await p.keyboard.press("Escape");
  assert.deepEqual([await menuOpen(p), await langOpen(p)], [[true, "true"], false]);
  assert.equal(await p.evaluate(() => document.activeElement.tagName), "SUMMARY");

  await p.keyboard.press("Escape");
  assert.deepEqual(await menuOpen(p), [false, "false"]);
  assert.equal(await p.evaluate(() => document.activeElement.id), "nav-toggle");
  p.assertNoErrors();
  await p.close();
});

test("clicking outside the language menu closes it", { skip }, async () => {
  const p = await page();
  await p.click(".lang-switcher summary");
  assert.equal(await langOpen(p), true);
  await p.mouse.click(600, 500);
  assert.equal(await langOpen(p), false);
  await p.close();
});

test("the mobile menu doesn't reappear after the window is widened and narrowed again", { skip }, async () => {
  const p = await page({ width: 400, height: 800 });
  await p.click("#nav-toggle");
  assert.deepEqual(await menuOpen(p), [true, "true"]);
  await p.setViewportSize({ width: 1280, height: 800 });
  // A real resize passes through frames; wait for the wide layout to apply
  await p.waitForFunction(() => !matchMedia("(max-width: 940px)").matches);
  await p.waitForFunction(() => !document.getElementById("nav-menu").classList.contains("open"), null, { timeout: 2000 });
  await p.setViewportSize({ width: 400, height: 800 });
  assert.deepEqual(await menuOpen(p), [false, "false"]);
  await p.close();
});

test("opening the lightbox closes the menus underneath it", { skip }, async () => {
  const p = await page({ width: 400, height: 800 });
  await p.click("#nav-toggle");
  await p.click(".lang-switcher summary");
  await p.evaluate(() => document.querySelector(".gallery-trigger").click());
  assert.deepEqual([await menuOpen(p), await langOpen(p)], [[false, "false"], false]);
  await p.keyboard.press("Escape");
  assert.equal((await lightboxState(p)).isOpen, false);
  await p.close();
});

const activeLink = (p) =>
  p.evaluate(() => [...document.querySelectorAll(".nav-menu a.active")].map((a) => a.getAttribute("href")).join(" "));

const jumpTo = (p, top) => p.evaluate((top) => window.scrollTo({ top: top ?? document.body.scrollHeight, behavior: "instant" }), top);

test("the nav link of the section being read is highlighted", { skip }, async () => {
  const p = await page();
  await p.evaluate(() => document.getElementById("industrial").scrollIntoView({ behavior: "instant" }));
  await p.waitForFunction(() => document.querySelector(".nav-menu a.active")?.getAttribute("href") === "#industrial");
  await jumpTo(p);
  await p.waitForTimeout(300);
  assert.equal(await activeLink(p), "#contato");
  await p.close();
});

test("on a tall screen: first link at the very top, last at the bottom, and back off it when scrolling up", { skip }, async () => {
  // A tall window: at the very bottom the band is still inside the section
  // before the last one, which is the case the old code got stuck in.
  const p = await page({ width: 1280, height: 1400 });
  await p.waitForTimeout(300);
  assert.equal(await activeLink(p), "#home", "at the very top");
  await jumpTo(p);
  await p.waitForTimeout(300);
  assert.equal(await activeLink(p), "#contato");
  await p.evaluate(() => window.scrollBy({ top: -400, behavior: "instant" }));
  await p.waitForTimeout(300);
  assert.equal(await activeLink(p), "#fitas");
  await p.close();
});
