// =============================================================================
// tools.js: gives Claude a "tool" it can call to search the shopping sites.
//
// WHAT IS A TOOL?
//   Claude can't open websites by itself. We describe a function to Claude
//   (name + description + input fields). When Claude decides it needs data,
//   it replies "call search_products with {query: 'puma sneakers', maxPrice: 2000}".
//   The Agent SDK runs our function and sends the result (JSON) back to Claude.
//   Claude reads it and continues its answer.
//
// WHAT IS AN "MCP SERVER" HERE?
//   MCP (Model Context Protocol) is the standard format the Agent SDK uses
//   for tools. createSdkMcpServer() wraps our tool in that format and runs it
//   INSIDE this Node.js process. There's no separate server or port to start.
// =============================================================================

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod"; // zod = schema library, used to describe and validate the tool's inputs
import { searchAll } from "./scrapers.js";

// tool(name, description, inputSchema, handler, extras)
const searchProducts = tool(
  "search_products",

  // DESCRIPTION: Claude reads this to decide WHEN and HOW to use the tool.
  // Clear descriptions mean better tool usage.
  "Search Indian e-commerce sites (Amazon.in, Flipkart, Meesho) with a real Playwright browser and return " +
    "product listings (title, price in INR, MRP, discount, rating, image, url) as JSON. Sites run in parallel. " +
    "Call this once per distinct search query. Use site-specific queries when a brand is only sold on some sites.",

  // INPUT SCHEMA: the arguments Claude must or may send. Zod checks them, so
  // our code never receives wrong types (e.g. maxPrice as text).
  // .describe() text is also shown to Claude as help for each field.
  {
    query: z.string().min(2).describe("Search keywords as a shopper would type them, e.g. 'nike running shoes men size 9'"),
    sites: z
      .array(z.enum(["amazon", "flipkart", "meesho"])) // only these 3 values are allowed
      .optional()
      .describe("Sites to search. Defaults to all three."),
    minPrice: z.number().optional().describe("Drop results below this INR price"),
    maxPrice: z.number().optional().describe("Drop results above this INR price"),
    limit: z.number().int().min(1).max(30).optional().describe("Max products per site (default 15)"),
  },

  // HANDLER: our code that runs when Claude calls the tool.
  async (args) => {
    const data = await searchAll(args); // the Playwright scraping (scrapers.js)

    // Print progress in the terminal so the user sees what's happening.
    for (const r of data.results) {
      console.log(`   ↳ ${r.site}: ${r.ok ? `${r.count} products` : `failed (${r.error})`} in ${(r.ms / 1000).toFixed(1)}s`);
    }

    // Tools must return { content: [...] }. We send the products as JSON text,
    // and Claude reads that JSON to filter and rank the products.
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  },

  // HINTS for the SDK: this tool only READS data (it doesn't change anything)
  // and it talks to the outside internet ("open world").
  { annotations: { readOnlyHint: true, openWorldHint: true } }
);

// Group our tool(s) into one in-process MCP server named "shoes".
export const shoesServer = createSdkMcpServer({
  name: "shoes",
  version: "1.0.0",
  tools: [searchProducts],
});

// The SDK names MCP tools as: mcp__<server name>__<tool name>.
// We need this full name to pre-approve the tool in index.js (allowedTools).
export const SEARCH_TOOL = "mcp__shoes__search_products";
