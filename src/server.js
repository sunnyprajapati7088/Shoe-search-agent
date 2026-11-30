// =============================================================================
// server.js: WEB version of the agent (`npm run web` → http://localhost:3000).
//
// WHAT IT DOES:
//   • serves the web page from /public (index.html)
//   • POST /api/chat runs the agent and STREAMS each step to the browser live
//
// WHY STREAMING (Server-Sent Events)?
//   One search takes 30–90 seconds. Instead of a blank screen and then
//   everything at once, we send every step (skill loaded, tool call, products
//   found, final answer) as soon as it happens. That's how the page shows the
//   "model working" timeline in real time.
//
//   SSE format: each event is one line  `data: {json}`  followed by a blank line.
// =============================================================================

import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgent, MODEL } from "./agent.js";
import { closeBrowser } from "./browser.js";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

app.use(express.json()); // read JSON request bodies
app.use(express.static(PUBLIC_DIR)); // serve public/index.html at "/"

// Small info endpoint the page calls on load (shows the model name in the header).
app.get("/api/info", (_req, res) => res.json({ model: MODEL }));

/**
 * POST /api/chat   body: { message: "...", sessionId: "..." | null }
 * Response: a stream of SSE events (see the event types in agent.js).
 */
app.post("/api/chat", async (req, res) => {
  const { message, sessionId } = req.body || {};
  if (!message || typeof message !== "string") {
    return res.status(400).json({ error: "message is required" });
  }

  // Headers that turn this HTTP response into an open event stream.
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  // If the user closes the tab mid-search, stop writing (the agent run still
  // finishes in the background, which is harmless).
  let open = true;
  res.on("close", () => (open = false));
  const send = (event) => open && res.write(`data: ${JSON.stringify(event)}\n\n`);

  try {
    await runAgent({ text: message, sessionId: sessionId || null, onEvent: send });
  } catch (err) {
    send({ type: "error", message: err.message });
  }
  send({ type: "done" });
  res.end();
});

const server = app.listen(PORT, () => {
  console.log(`👟 Shoes Search Agent UI → http://localhost:${PORT}  (model: ${MODEL})`);
});

// Ctrl+C: close the Playwright browsers before exiting so no Chromium is left running.
process.on("SIGINT", async () => {
  server.close();
  await closeBrowser();
  process.exit(0);
});
