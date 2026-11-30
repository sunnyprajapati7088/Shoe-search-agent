// =============================================================================
// index.js: TERMINAL version of the agent (`npm start`).
// For the browser version run `npm run web` (see server.js).
//
// HOW ONE SEARCH FLOWS THROUGH THE PROJECT:
//
//   You type: "running shoes men size 9 under 3000"
//        │
//        ▼
//   agent.js → query() from the Claude Agent SDK ──► Claude (AI model)
//        │                                  1. loads the "shoe-search" SKILL
//        │                                  2. pulls out the requirements
//        │                                  3. calls the search_products tool
//        ▼
//   tools.js → scrapers.js → Playwright opens Amazon / Flipkart / Meesho
//        │
//        ▼
//   product JSON goes back to Claude → filter + rank → top 5 answer
//
// AUTH (why there's no API key):
//   The SDK runs Claude Code under the hood, and Claude Code checks:
//     1. ANTHROPIC_API_KEY (env or .env)  → billed to that key
//     2. otherwise your Claude Code login (`claude login`), here a Claude Pro
//        plan, so usage counts against your Pro limits with no extra charge.
// =============================================================================

import "dotenv/config"; // loads .env into process.env (if the file exists)
import readline from "node:readline/promises";
import { runAgent } from "./agent.js";
import { closeBrowser } from "./browser.js";

// Remembers the conversation so follow-ups ("only adidas") keep earlier requirements.
let sessionId = null;

/** Prints each agent step in the terminal. */
function printEvent(e) {
  if (e.type === "init" && !e.skillLoaded) console.warn("⚠ shoe-search skill not loaded");
  if (e.type === "skill") console.log("📘 Using shoe-search skill");
  if (e.type === "tool_call") {
    const { query, sites, maxPrice } = e.input;
    console.log(`🔎 Searching "${query}" on ${(sites || ["amazon", "flipkart", "meesho"]).join(", ")}` +
      (maxPrice ? ` (≤ ₹${maxPrice})` : ""));
  }
  if (e.type === "tool_result") {
    for (const s of e.sites) {
      console.log(`   ↳ ${s.site}: ${s.ok ? `${s.count} products` : `failed (${s.error})`} in ${(s.ms / 1000).toFixed(1)}s`);
    }
  }
  if (e.type === "final") {
    console.log("\n" + e.markdown + "\n");
    if (e.stats.costUsd != null) console.log(`(estimated cost at API prices: $${e.stats.costUsd.toFixed(4)})\n`);
  }
  if (e.type === "error") console.error(`\n❌ ${e.message}\n`);
}

async function main() {
  console.log("👟 Shoes Search Agent: Amazon · Flipkart · Meesho");
  console.log('Describe the shoes you want, e.g. "white sneakers for men size 9 under 2500".');
  console.log('Commands: "new" starts a fresh search, "exit" quits.\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const text = (await rl.question("You > ")).trim();
      if (!text) continue;
      if (["exit", "quit"].includes(text.toLowerCase())) break;
      if (text.toLowerCase() === "new") {
        sessionId = null; // forget the old conversation
        console.log("Started a new search.\n");
        continue;
      }
      try {
        const result = await runAgent({ text, sessionId, onEvent: printEvent });
        sessionId = result.sessionId;
      } catch (err) {
        console.error(`\n❌ ${err.message}\n`); // don't crash the chat on one error
      }
    }
  } finally {
    rl.close();
    await closeBrowser(); // close the Chromium windows we opened
  }
}

main();
