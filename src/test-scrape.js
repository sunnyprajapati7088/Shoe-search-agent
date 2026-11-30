// =============================================================================
// test-scrape.js: tests ONLY the Playwright scrapers, without Claude.
//
// WHY? It's free (no AI usage) and fast. When a site changes its layout and
// results stop coming, run this first to see which site broke.
//
// Usage:  npm run test:scrape -- "white sneakers men"
// =============================================================================

import { searchAll } from "./scrapers.js";
import { closeBrowser } from "./browser.js";

// Everything typed after "--" becomes the search text (default if empty).
const q = process.argv.slice(2).join(" ") || "white sneakers men";

try {
  // Search all 3 sites, 5 products each, and print a short list per site.
  const { results } = await searchAll({ query: q, limit: 5 });
  for (const r of results) {
    console.log(`\n== ${r.site} (${r.ok ? r.count + " items" : "FAILED: " + r.error}) ${(r.ms / 1000).toFixed(1)}s`);
    for (const p of r.items) console.log(`  ₹${p.price}  ${p.rating ?? "-"}★  ${p.title?.slice(0, 70)}\n     ${p.url}`);
  }
} finally {
  await closeBrowser(); // always close Chromium, even after an error
}
