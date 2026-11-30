// =============================================================================
// agent.js: runs ONE user message through the Claude agent.
//
// Both the terminal CLI (index.js) and the web UI (server.js) use this file,
// so the agent behaves the same in both places.
//
// WHY AN `onEvent` CALLBACK?
//   The agent works in steps (load skill → call tool → read results → answer).
//   Each time something happens we call onEvent({ type, ... }).
//     • the CLI prints the event to the terminal
//     • the web server streams it to the browser, which draws the
//       "Agent activity" timeline, the product list and the Top 5 cards
//
// AUTH: see index.js. With no ANTHROPIC_API_KEY set, the SDK uses your
// Claude Code login (your Claude Pro plan).
// =============================================================================

import path from "node:path";
import { fileURLToPath } from "node:url";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { shoesServer, SEARCH_TOOL } from "./tools.js";

// Project root (parent of /src). The SDK finds .claude/skills/ here.
const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";

// Short on purpose: the detailed rules live in .claude/skills/shoe-search/SKILL.md
const SYSTEM_PROMPT = `You are a shoe shopping assistant for Indian shoppers.
Always use the "shoe-search" skill to handle the user's shoe requirements.
Only search with the ${SEARCH_TOOL} tool. Prices are in INR (₹).`;

/**
 * Tool results come back as { content: [{ type: "text", text: "<json>" }] }
 * (or sometimes as a plain string). This pulls out our JSON and parses it.
 */
function parseToolResult(content) {
  const text = Array.isArray(content) ? content.map((c) => c.text || "").join("") : String(content || "");
  try {
    return JSON.parse(text);
  } catch {
    return null; // not JSON (e.g. an error message from the SDK)
  }
}

/**
 * The skill tells Claude to end its answer with a ```json {"top5":[...]}``` block.
 * We cut that block OUT of the text the user reads and return it as data,
 * so the web UI can draw product cards with images.
 */
function extractTop5(markdown) {
  const re = /```json\s*(\{[\s\S]*?"top5"[\s\S]*?\})\s*```/;
  const m = markdown.match(re);
  if (!m) return { markdown, top5: [] };
  try {
    const { top5 } = JSON.parse(m[1]);
    return { markdown: markdown.replace(re, "").trim(), top5: Array.isArray(top5) ? top5 : [] };
  } catch {
    return { markdown, top5: [] }; // bad JSON → keep the text and show no cards
  }
}

/**
 * Runs one message through the agent.
 *
 * @param {string}   text       what the user typed
 * @param {string?}  sessionId  pass the previous id to continue the same conversation
 * @param {Function} onEvent    called for every step (see the event types below)
 * @returns {Promise<{sessionId, markdown, top5, products}>}
 *
 * Event types sent to onEvent:
 *   input        → the user's message was received
 *   init         → session started (model, loaded skills, new or resumed)
 *   skill        → Claude opened the shoe-search skill
 *   claude_text  → Claude wrote a note between steps
 *   tool_call    → Claude asked to run search_products (with its inputs)
 *   tool_result  → scraping finished (per-site counts + all products)
 *   final        → the final answer + top 5 + token/cost stats
 *   error        → something went wrong
 */
export async function runAgent({ text, sessionId = null, onEvent = () => {} }) {
  const started = Date.now();
  const emit = (type, data = {}) => onEvent({ type, t: Date.now() - started, ...data });

  emit("input", { text, resumed: Boolean(sessionId) });

  const toolCalls = new Map(); // tool_use_id → input, so each result can be matched to its search
  const productsByUrl = new Map(); // every product seen in this run, de-duplicated by URL
  let currentSession = sessionId;

  const run = query({
    prompt: text,
    options: {
      cwd: PROJECT_DIR,
      model: MODEL,
      systemPrompt: SYSTEM_PROMPT,
      settingSources: ["project"], // load only this project's .claude/ (our skill)
      skills: ["shoe-search"],
      mcpServers: { shoes: shoesServer }, // our Playwright search tool (tools.js)
      allowedTools: [SEARCH_TOOL], // run it without asking for permission
      disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch"], // not needed, so blocked
      maxTurns: 25, // safety limit on steps
      ...(sessionId ? { resume: sessionId } : {}), // continue the old conversation for follow-ups
    },
  });

  // The SDK streams messages as the agent works. We turn each one into an event.
  for await (const msg of run) {
    // 1) First message: session info
    if (msg.type === "system" && msg.subtype === "init") {
      currentSession = msg.session_id;
      emit("init", {
        sessionId: msg.session_id,
        model: msg.model || MODEL,
        skills: (msg.skills || []).filter((s) => s === "shoe-search"),
        skillLoaded: Boolean(msg.skills?.includes("shoe-search")),
        tools: (msg.tools || []).filter((t) => t.startsWith("mcp__")),
      });

    // 2) Claude's turns: text and tool calls
    } else if (msg.type === "assistant") {
      // Only show text written BETWEEN tool calls ("Let me search Flipkart too…").
      // The final answer has no tool call next to it and arrives in the "result" message instead.
      const hasToolCall = msg.message.content.some((b) => b.type === "tool_use");
      for (const block of msg.message.content) {
        if (block.type === "text" && block.text.trim() && hasToolCall) {
          emit("claude_text", { text: block.text });
        } else if (block.type === "tool_use" && block.name === "Skill") {
          emit("skill", { input: block.input });
        } else if (block.type === "tool_use" && block.name === SEARCH_TOOL) {
          toolCalls.set(block.id, block.input);
          emit("tool_call", { id: block.id, input: block.input });
        }
      }

    // 3) Tool results come back to Claude as a "user" message with tool_result blocks
    } else if (msg.type === "user" && Array.isArray(msg.message?.content)) {
      for (const block of msg.message.content) {
        if (block.type !== "tool_result" || !toolCalls.has(block.tool_use_id)) continue;
        const data = parseToolResult(block.content);
        if (!data) continue;
        // Add the site name to each product and remember it
        const products = data.results.flatMap((r) => r.items.map((p) => ({ ...p, site: r.site })));
        for (const p of products) productsByUrl.set(p.url, p);
        emit("tool_result", {
          id: block.tool_use_id,
          query: data.query,
          sites: data.results.map(({ items, ...r }) => r), // per-site summary without the big item list
          products,
        });
      }

    // 4) Last message: final answer + usage stats
    } else if (msg.type === "result") {
      currentSession = msg.session_id;
      if (msg.subtype !== "success") {
        emit("error", { message: `Agent stopped: ${msg.subtype}` });
        return { sessionId: currentSession, markdown: "", top5: [], products: [...productsByUrl.values()] };
      }

      const { markdown, top5 } = extractTop5(msg.result || "");

      // Fill in each top-5 item with the full scraped data (image, rating…) by URL.
      const enrichedTop5 = top5.map((t, i) => ({ rank: i + 1, ...(productsByUrl.get(t.url) || {}), ...t }));

      const result = { sessionId: currentSession, markdown, top5: enrichedTop5, products: [...productsByUrl.values()] };
      emit("final", {
        ...result,
        products: undefined, // already sent in tool_result events
        rawResponse: msg.result, // exactly what Claude returned, shown in the activity panel
        stats: {
          durationMs: msg.duration_ms,
          turns: msg.num_turns,
          costUsd: msg.total_cost_usd, // API-price estimate; on a Pro login you are not billed this
          inputTokens: msg.usage?.input_tokens,
          outputTokens: msg.usage?.output_tokens,
          cacheReadTokens: msg.usage?.cache_read_input_tokens,
        },
      });
      return result;
    }
  }
  return { sessionId: currentSession, markdown: "", top5: [], products: [...productsByUrl.values()] };
}
