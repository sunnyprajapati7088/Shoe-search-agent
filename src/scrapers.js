// =============================================================================
// scrapers.js: opens each shopping site's search page and reads the products.
//
// FLOW FOR ONE SITE:
//   1. open a fresh tab (browser.js → newPage)
//   2. go to the site's search URL, e.g. amazon.in/s?k=white+sneakers
//   3. wait until product cards appear, then scroll so more cards load
//   4. read every card → { title, price, mrp, discount, rating, image, url }
//   5. close the tab
//
// This file has NO AI in it. It only collects raw data. Claude (through the
// skill) decides later which products match the user's needs.
// =============================================================================

import { newPage, autoScroll } from "./browser.js";

/**
 * Converts price text to a number: "₹1,299.00" → 1299.
 * We need numbers (not text) so we can filter by budget and compare prices.
 */
export function parsePrice(text) {
  if (!text) return null;
  const m = String(text).replace(/,/g, "").match(/(\d+(?:\.\d+)?)/); // first number in the text
  return m ? Math.round(Number(m[1])) : null;
}

/**
 * GENERIC product extractor, used for Flipkart and Meesho.
 *
 * WHY "GENERIC" INSTEAD OF CSS CLASS NAMES?
 *   Flipkart and Meesho use random, auto-generated class names (like "_1AtVbE")
 *   that change every few weeks. Selectors based on them would keep breaking.
 *   So we rely on things that DON'T change:
 *     • every product links to a URL containing "/p/"
 *     • every product card shows a price with "₹"
 *   We find the product links, walk UP the HTML tree until we reach the box
 *   that also contains a ₹ price (that box is the "card"), then read its text.
 */
async function extractGenericCards(page, { linkSelector, baseUrl, limit }) {
  // page.$$eval(selector, fn) runs `fn` INSIDE the browser page with all matching
  // elements. Only plain data (strings/numbers) can be returned, not DOM nodes.
  return page.$$eval(
    linkSelector,
    (links, { baseUrl, limit }) => {
      const seen = new Set(); // one product often has 2–3 links (image + title), so skip duplicates
      const out = [];

      for (const a of links) {
        const href = a.getAttribute("href");
        if (!href) continue;
        // Make the URL absolute and remove ?tracking=params so duplicates match.
        const url = new URL(href, baseUrl).href.split("?")[0];
        if (seen.has(url)) continue;

        // Walk up at most 6 parent elements until we find one that contains a ₹ price.
        let card = a;
        for (let i = 0; i < 6 && card.parentElement; i++) {
          if (/₹\s?\d/.test(card.innerText || "")) break;
          card = card.parentElement;
        }
        const text = (card.innerText || "").trim();

        // "56% off" → discount = 56%
        const discountMatch = text.match(/(\d{1,2})%\s*off/i);

        // Flipkart shows "₹5,279₹11,99956% off" with NO space between the MRP and
        // the discount, so "11,999" + "56" would be read as 1199956. Remove the
        // "56% off" part first, then read the prices.
        const priceText = text.replace(/\d{1,2}%\s*off/gi, " ");
        // Match Indian number formats: "1,299", "1,29,999" or plain "499".
        const prices = [...priceText.matchAll(/₹\s?(\d{1,3}(?:,\d{2,3})+|\d+)/g)].map((m) =>
          Number(m[1].replace(/,/g, ""))
        );
        if (!prices.length) continue; // no price means it isn't a product card, so skip it

        const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);

        // Title: prefer the link's title attribute, then the image alt text,
        // then the first long line without a price.
        let title =
          a.getAttribute("title") ||
          card.querySelector("img")?.getAttribute("alt") ||
          lines.find((l) => l.length > 15 && !l.includes("₹")) ||
          lines[0];

        // Flipkart shows the BRAND on its own short line above the title
        // ("BOLDFIT" then "Tracer Sneakers"). Join them so Claude can match the brand.
        const brand =
          lines[0] && lines[0] !== title && lines[0].length <= 25 && !lines[0].includes("₹") ? lines[0] : null;
        if (brand && !title.toLowerCase().includes(brand.toLowerCase())) title = `${brand} ${title}`;

        // Rating is a line that is only "4.1" or "4.1★". (Flipkart's shoe grid
        // shows no rating at all, so this stays null there. That's expected.)
        const ratingLine = lines.find((l) => /^[1-5](\.\d)?\s*★?$/.test(l));
        const reviewsMatch = text.match(/([\d,]+)\s*(Reviews|Ratings)/i); // "4274 Reviews"

        seen.add(url);
        out.push({
          title,
          price: Math.min(...prices),                          // the lowest ₹ number is the selling price
          mrp: prices.length > 1 ? Math.max(...prices) : null, // the highest is the crossed-out MRP
          discount: discountMatch ? `${discountMatch[1]}%` : null,
          rating: ratingLine ? parseFloat(ratingLine) : null,
          reviews: reviewsMatch ? reviewsMatch[0] : null,
          image: card.querySelector("img")?.getAttribute("src") || null,
          url,
        });
        if (out.length >= limit) break; // stop once we have enough products
      }
      return out;
    },
    { baseUrl, limit } // values passed from Node.js into the browser function
  );
}

// -----------------------------------------------------------------------------
// AMAZON.IN
// Amazon uses stable attributes (data-component-type, data-asin), so here we
// CAN use precise selectors, which are more accurate than the generic extractor.
// -----------------------------------------------------------------------------
async function searchAmazon(query, limit) {
  const page = await newPage();
  try {
    // encodeURIComponent makes the text URL-safe: "white shoes" → "white%20shoes"
    await page.goto(`https://www.amazon.in/s?k=${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
    // Wait until at least one result card is on the page (or fail after 15s).
    await page.waitForSelector('div[data-component-type="s-search-result"]', { timeout: 15000 });
    await autoScroll(page, 2);

    return await page
      .$$eval(
        'div[data-component-type="s-search-result"]', // each element is one product card
        (cards, limit) =>
          cards
            .map((c) => {
              const link = c.querySelector("a.a-link-normal.s-no-outline, h2 a, a.a-link-normal[href*='/dp/']");
              // .a-offscreen holds the clean price text for screen readers: "₹1,499"
              const priceText = c.querySelector(".a-price .a-offscreen")?.textContent;
              // .a-text-price is the crossed-out MRP
              const mrpText = c.querySelector(".a-price.a-text-price .a-offscreen")?.textContent;
              const ratingText = c.querySelector(".a-icon-alt")?.textContent; // "4.2 out of 5 stars"
              const reviews = c.querySelector("[aria-label$='ratings'], a[href*='customerReviews'] span")?.textContent;

              // Amazon shows the brand and the title in two separate <h2> tags.
              // The title <h2> has the full name in its aria-label attribute.
              const brand = c.querySelector("h2.s-line-clamp-1 span")?.textContent?.trim();
              const titleH2 = c.querySelector("h2[aria-label]") || [...c.querySelectorAll("h2")].pop();
              const title = (titleH2?.getAttribute("aria-label") || titleH2?.textContent || "")
                .replace(/^Sponsored Ad\s*-\s*/i, "") // ads start with "Sponsored Ad - …"
                .trim();

              // Sponsored products link to a long /sspa/click?... ad redirect URL.
              // Every Amazon product has an ASIN id, and amazon.in/dp/<ASIN> is
              // its short, clean, permanent link, so we build that instead.
              const asin = c.getAttribute("data-asin");
              const href = asin ? `/dp/${asin}` : link?.getAttribute("href");

              return {
                title: brand && title && !title.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ${title}` : title,
                priceText,
                mrpText,
                rating: ratingText ? parseFloat(ratingText) : null, // "4.2 out of 5" → 4.2
                reviews: reviews?.trim() || null,
                // Tell Claude which results are ads, so the skill can prefer organic results.
                sponsored: /Sponsored/i.test(c.innerText),
                image: c.querySelector("img.s-image")?.getAttribute("src") || null,
                url: href ? new URL(href, "https://www.amazon.in").href.split("/ref=")[0] : null,
              };
            })
            // Drop broken cards (e.g. "currently unavailable" items without a price).
            .filter((p) => p.title && p.priceText && p.url)
            .slice(0, limit),
        limit
      )
      // Back in Node.js: turn the price text into numbers and work out the discount %.
      .then((items) =>
        items.map(({ priceText, mrpText, ...p }) => {
          const price = parsePrice(priceText);
          const mrp = parsePrice(mrpText);
          return {
            ...p,
            price,
            mrp,
            discount: mrp && price && mrp > price ? `${Math.round(((mrp - price) / mrp) * 100)}%` : null,
          };
        })
      );
  } finally {
    // ALWAYS close the context (even after an error), otherwise tabs pile up and use memory.
    await page.context().close();
  }
}

// -----------------------------------------------------------------------------
// FLIPKART
// -----------------------------------------------------------------------------
async function searchFlipkart(query, limit) {
  const page = await newPage();
  try {
    await page.goto(`https://www.flipkart.com/search?q=${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
    // Flipkart often shows a "Login" popup that covers the page. Press Escape
    // or click its ✕ button. `.catch(() => {})` = it's fine if there's no popup.
    await page.keyboard.press("Escape").catch(() => {});
    await page.locator("button:has-text('✕')").first().click({ timeout: 2000 }).catch(() => {});
    // Product pages on Flipkart always have "/p/" in the URL.
    await page.waitForSelector("a[href*='/p/']", { timeout: 15000 });
    await autoScroll(page, 3);
    return await extractGenericCards(page, { linkSelector: "a[href*='/p/']", baseUrl: "https://www.flipkart.com", limit });
  } finally {
    await page.context().close();
  }
}

// -----------------------------------------------------------------------------
// MEESHO
// -----------------------------------------------------------------------------
async function searchMeesho(query, limit) {
  // Meesho returns "403 Access Denied" to headless Chrome (we tested this),
  // so we ask for the headed browser, which is placed off-screen (see browser.js).
  const page = await newPage({ forceHeaded: true });
  try {
    await page.goto(`https://www.meesho.com/search?q=${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("a[href*='/p/']", { timeout: 20000 }); // Meesho is slower, so wait longer
    await autoScroll(page, 3);
    return await extractGenericCards(page, { linkSelector: "a[href*='/p/']", baseUrl: "https://www.meesho.com", limit });
  } finally {
    await page.context().close();
  }
}

// Site name → scraper function. To add a new site (e.g. Myntra), write a
// searchMyntra() function and add it here and to the z.enum in tools.js.
export const SITES = {
  amazon: searchAmazon,
  flipkart: searchFlipkart,
  meesho: searchMeesho,
};

/**
 * Searches several sites AT THE SAME TIME and returns all results.
 *
 * WHY Promise.all?   All 3 sites load in parallel, so the total time is about
 *                    the slowest site (~10s) instead of all three added together (~30s).
 * WHY try/catch per site?  If Meesho blocks us or Flipkart changes its layout,
 *                    we still return Amazon's results. Claude then sees
 *                    `ok: false` + `error` and tells the user that site failed.
 * Budget filter:     min/max price is applied here in code (exact and cheap)
 *                    rather than asking the AI to compare numbers.
 */
export async function searchAll({ query, sites = Object.keys(SITES), limit = 15, minPrice, maxPrice }) {
  const results = await Promise.all(
    sites.map(async (site) => {
      const started = Date.now(); // timing, shown in the CLI
      try {
        let items = await SITES[site](query, limit);
        // Keep products with unknown price (null). Claude can still judge them.
        if (minPrice != null) items = items.filter((p) => p.price == null || p.price >= minPrice);
        if (maxPrice != null) items = items.filter((p) => p.price == null || p.price <= maxPrice);
        return { site, ok: true, count: items.length, ms: Date.now() - started, items };
      } catch (err) {
        return {
          site,
          ok: false,
          error: `${err.name}: ${err.message.split("\n")[0]}`, // first line only, so it stays short for Claude
          hint: "The site may be blocking automation or changed its layout. Try HEADLESS=false.",
          ms: Date.now() - started,
          items: [],
        };
      }
    })
  );
  return { query, results };
}
