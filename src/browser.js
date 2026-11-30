// =============================================================================
// browser.js: opens and manages the Chromium browser that Playwright controls.
//
// WHAT IS PLAYWRIGHT?
//   Playwright is a library that drives a real browser (Chromium) from code.
//   It can open pages, click, scroll and read the HTML, just like a human user.
//
// WHY A REAL BROWSER AND NOT plain fetch()/axios?
//   Amazon, Flipkart and Meesho build their product lists with JavaScript and
//   block simple HTTP bots. A real browser runs that JavaScript, so the
//   products actually appear on the page and we can read them.
// =============================================================================

import { chromium } from "playwright";

// Cache of launched browsers. Launching Chromium is slow (1–2s), so we start
// it ONCE and reuse it for every search during the session.
//   key "headless" -> invisible browser (fast, used for Amazon + Flipkart)
//   key "headed"   -> real window browser (needed for Meesho, see below)
// We store the Promise (not the browser) so that if two sites ask at the same
// time, they both wait for the same launch instead of launching two browsers.
const browsers = {};

/**
 * Returns a shared Chromium browser, launching it the first time.
 *
 * WHY TWO KINDS OF BROWSER?
 *   Meesho's server (Akamai CDN) detects "headless" Chrome and returns
 *   "403 Access Denied". A normal window browser is allowed. So Meesho gets a
 *   headed browser, and we move its window off-screen (-32000,-32000) so it
 *   doesn't pop up in front of the user.
 *   If you set HEADLESS=false in .env, ALL browsers are visible on screen.
 *   That helps when debugging.
 */
export function getBrowser({ forceHeaded = false } = {}) {
  const showWindow = process.env.HEADLESS === "false"; // user wants to watch
  const headed = forceHeaded || showWindow;
  const key = headed ? "headed" : "headless";

  if (!browsers[key]) {
    // This flag hides the "Chrome is being controlled by automated software"
    // signal that some sites use to detect bots.
    const args = ["--disable-blink-features=AutomationControlled"];

    // Headed browser that the user did NOT ask to see: push the window off-screen.
    if (headed && !showWindow) args.push("--window-position=-32000,-32000");

    browsers[key] = chromium.launch({ headless: !headed, args });
  }
  return browsers[key];
}

/**
 * Creates a NEW tab inside a NEW "context" for one search.
 *
 * WHAT IS A CONTEXT?
 *   A context is like a separate incognito window, with its own cookies,
 *   storage and popups. Each site search gets a fresh one, so Flipkart's
 *   login popup or cookies never affect Amazon, and so on.
 */
export async function newPage({ forceHeaded = false } = {}) {
  const browser = await getBrowser({ forceHeaded });

  const context = await browser.newContext({
    // Pretend to be a normal Chrome on Windows. The default Playwright user
    // agent contains "HeadlessChrome", which sites block.
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    // Indian language and time zone, so the sites show INR prices and India stock.
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    // Normal laptop screen size, so the sites render the desktop layout our selectors expect.
    viewport: { width: 1366, height: 900 },
  });

  // Runs inside every page BEFORE the site's own scripts. Automated browsers
  // set navigator.webdriver = true, and bot-detection scripts check it, so we hide it.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });

  const page = await context.newPage();

  // Maximum wait for any page action (goto, waitForSelector…). Default 30s.
  page.setDefaultTimeout(Number(process.env.PAGE_TIMEOUT_MS || 30000));
  return page;
}

/** Closes every browser we launched. Called when the CLI exits so Chromium doesn't keep running. */
export async function closeBrowser() {
  for (const key of Object.keys(browsers)) {
    const b = await browsers[key];
    await b.close().catch(() => {}); // ignore errors if it already closed
    delete browsers[key];
  }
}

/**
 * Scrolls down the page a few times.
 *
 * WHY? Shopping sites "lazy-load": they only render products (and images)
 * when you scroll to them. Without scrolling we would only get the first few.
 */
export async function autoScroll(page, steps = 4) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, 1600); // scroll ~1 screen down
    await page.waitForTimeout(700);  // give the site time to load the new cards
  }
}
