# Shoes Search Agent: Project Documentation

Nov 30, 2026 · Sunny Prajapati

## Overview

Shoes Search Agent is an AI shopping assistant. It takes a plain-English shoe requirement, searches Amazon.in, Flipkart and Meesho live with a real browser, and returns the top 5 products that match. A test query ("white sneakers men size 9 under 2500") searched all three sites, collected 44 products and returned a ranked top 5 in about 47 seconds.

The problem it solves: comparing shoes across three Indian marketplaces by hand means three searches, three sets of filters and manual price and rating comparison. The agent does this in one message and explains why each pick fits.

Key features:

- Understands free-text requirements: type, gender, UK/IND size, brand, colour, budget, minimum rating and use (gym, office, wedding)
- Live search on three sites at once with Playwright, with exact budget filtering in code
- AI filtering and ranking by requirement match, rating and value, with duplicates across sites merged
- Follow-up refinement in the same conversation ("only Adidas", "under 1500")
- Two interfaces: a terminal chat and a web UI that shows the agent's work step by step
- Behaviour defined in an editable skill file (SKILL.md), so rules change without code changes

## Tech stack

The project is Node.js end to end: Playwright collects the data, and Claude, through the Claude Agent SDK, does the reasoning.

| Technology | Used for | Why this choice |
| --- | --- | --- |
| Node.js 22 (ES modules) | Runtime for the whole project | One language for scraping, the agent and the server; good async support for parallel scraping |
| Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) | Runs the AI agent loop: prompt, tool calls, results, final answer | Gives a ready agent harness with skills, custom tools, sessions and permission control, so no hand-written loop |
| Claude Opus 5.5 (`claude-opus-5-5`) | The model that extracts requirements, plans searches, filters and ranks | Strong reasoning on messy product data; changeable with `CLAUDE_MODEL` |
| Agent Skill (`SKILL.md`) | Instructions for extracting requirements, filtering, ranking and the answer format | Behaviour lives in Markdown, so it can be tuned without touching code |
| Custom MCP tool (`createSdkMcpServer`, `tool()`) | Exposes `search_products` to Claude | The SDK's standard way to give Claude new abilities; runs in-process, no extra server |
| Zod 4 | Schema for the tool's inputs | Validates what Claude sends (types, allowed site names, price limits) before the code runs |
| Playwright (Chromium) | Opens the shopping sites and reads product cards | These sites render with JavaScript and block simple HTTP bots; a real browser sees what a shopper sees |
| Express 4 | Local web server for the UI | Small and familiar; serves the page and the streaming API |
| Server-Sent Events (SSE) | Streams each agent step to the browser | One search takes 30 to 90 seconds; streaming shows progress live instead of a blank wait |
| HTML, CSS, JavaScript | Web UI: chat, activity timeline, top 5 cards, product grid | No build step or framework needed for one page |
| marked + DOMPurify | Renders Claude's Markdown answer safely | Turns tables and links into HTML and strips anything unsafe from scraped text |
| dotenv | Reads settings from `.env` | Model, headless mode, timeouts and optional API key without code changes |

## Architecture and request flow

The AI never touches a website directly. Claude decides what to search and how to rank, while plain code does the browsing and exact filtering.

![Architecture: Claude plans and ranks; Playwright fetches live product data](architecture.png)

One search, step by step:

1. The user types a requirement in the web UI or the terminal.
2. In the web UI, `server.js` passes it to `runAgent()` in `agent.js`; the terminal calls it directly.
3. `agent.js` calls the Agent SDK's `query()` with the skill, the search tool, the allowed and blocked tools, and the session ID for follow-ups.
4. Claude loads `SKILL.md`, extracts the requirements and calls `search_products` with keywords and price limits.
5. `tools.js` validates the input with Zod and calls `searchAll()`. Playwright opens the three sites in parallel and reads the product cards.
6. The product JSON goes back to Claude. Claude may search again (up to 4 calls), then filters, ranks and writes the top 5 plus a JSON block.
7. `agent.js` removes the JSON block, adds images and ratings to the top 5 from the scraped data, and emits events. The UI updates the timeline, the Top 5 tab and the All products tab.

## Project structure

Each file has one job. The terminal and web interfaces share the same agent code in `agent.js`.

| File | Role |
| --- | --- |
| `src/agent.js` | Runs one user message through the Claude Agent SDK and reports each step as an event (input, init, skill, tool_call, tool_result, final, error) |
| `src/tools.js` | Defines the `search_products` tool with a Zod schema and registers it as an in-process MCP server named `shoes` |
| `src/scrapers.js` | Playwright scrapers for Amazon, Flipkart and Meesho, plus `searchAll()`, which runs them in parallel and applies price filters |
| `src/browser.js` | Launches and reuses Chromium, creates an isolated India-localised context for each search, and scrolls for lazy-loaded results |
| `src/server.js` | Express server: serves the UI and streams agent events over SSE at `POST /api/chat` |
| `src/index.js` | Terminal chat (`npm start`) |
| `src/test-scrape.js` | Tests the scrapers alone, without calling Claude (`npm run test:scrape`) |
| `public/index.html` | Web UI: chat on the left; Agent activity, Top 5 and All products tabs on the right |
| `.claude/skills/shoe-search/SKILL.md` | The skill: how Claude extracts requirements, searches, filters, ranks and formats the answer |
| `.env.example` | Settings template: model, headless mode, page timeout, optional API key |

## The shoe-search skill

The skill is a Markdown file the Agent SDK loads from `.claude/skills/shoe-search/`. It holds all of the agent's business rules, while the system prompt in code is three lines. Changing how the agent ranks or answers means editing this file, not the code.

It tells Claude to work in five steps:

1. **Extract requirements** into a checklist: category, gender, UK/IND size (with US conversion), brand, colour, budget, minimum rating, use, sites. Ask one question only if the category is missing.
2. **Search**: build shopper-style keywords, pass the budget as `minPrice`/`maxPrice`, skip Meesho for premium brands, retry a failed site once with a broader query, and make at most 4 tool calls.
3. **Filter and rank**: drop products over budget, wrong gender or category, below the minimum rating, or of another brand. Rank by requirement match, then rating, then value. Prefer non-sponsored results and merge duplicates across sites.
4. **Answer**: a top 5 table (price, MRP and discount, rating, why it fits), links, a best-value pick and notes. It ends with a JSON block that the app turns into product cards.
5. **Follow-ups**: treat "only Adidas" or "under 1500" as edits to the earlier requirements and search again.

## Web UI

The web UI makes the agent's work visible: the user chats on the left and watches every step on the right as it happens.

| Area | What it shows |
| --- | --- |
| Chat (left) | The user's messages and Claude's answer as Markdown (table, links, best-value pick), plus example prompts and a New chat button |
| Agent activity tab | A live timeline: input received, session started (model, skill, tools), skill used, tool call with the exact JSON Claude sent, tool result with per-site counts and times, final response with time, turns, tokens and cost estimate. Each step can expand to show raw input or output |
| Top 5 tab | Product cards with rank, image, site, price, MRP and discount, rating, why it fits, and an Open button. It opens on its own when the answer arrives |
| All products tab | Every scraped product in a grid, with name search, site filter and price or rating sort. Top 5 items are highlighted |

How live updates work: the browser POSTs to `/api/chat`, and the server keeps the response open as a Server-Sent Events stream. `agent.js` emits an event at each step of the SDK's message stream. The page reads the stream chunk by chunk and updates the matching panel. The session ID is kept in the page, so follow-up messages continue the same conversation.

## Engineering challenges solved

Most of the hard work was making scraping reliable on three sites that each behave differently.

| Problem found in testing | Cause | Fix |
| --- | --- | --- |
| Meesho returned "403 Access Denied" | Its CDN (Akamai) blocks headless Chrome | Meesho uses a headed Chromium with its window placed off-screen, so it isn't blocked and the user never sees it |
| Flipkart MRP read as 399969 instead of 3999 | The page prints "₹3,99969% off" with no space between MRP and discount | Remove the "NN% off" text first, then match Indian number formats (1,299 and 1,29,999) |
| Flipkart and Meesho selectors break often | Their CSS class names are auto-generated and change | A generic extractor: find links containing `/p/`, walk up to the element that holds a ₹ price, and parse its text |
| Amazon titles showed only the brand | Brand and title are two separate `<h2>` tags | Read the brand plus the title `<h2>`'s `aria-label`, and remove the "Sponsored Ad -" prefix |
| Amazon links were long ad redirects | Sponsored results link through `/sspa/click` | Build a clean `amazon.in/dp/<ASIN>` link from the card's `data-asin` |
| Flipkart results have no rating | The footwear search grid doesn't show ratings | The skill tells Claude not to drop Flipkart items for a missing rating; they show "n/a, check page" |
| One slow or blocked site could fail the whole search | Sites fail independently | `Promise.all` with a try/catch per site: other sites still return, and Claude reports the failed one |
| Bot detection | Default automation signals | Real Chrome user agent, `en-IN` locale and Asia/Kolkata time zone, `navigator.webdriver` hidden, a fresh context per search |
| Final answer appeared twice in the activity panel | The SDK sends the final text as an assistant message too | Only text that sits next to a tool call is shown as "Claude says" |

Other design choices: the budget filter runs in code (exact and cheap) rather than in the model. Unused built-in tools (Bash, Write, Edit, web tools) are blocked. `maxTurns: 25` caps a run so it can't loop.

## Authentication and cost

The project needs no API key on the development machine. The Agent SDK runs Claude Code under the hood, and Claude Code looks for credentials in this order:

1. `ANTHROPIC_API_KEY` in the environment or `.env`: usage is billed to that API key.
2. Otherwise, the Claude Code login (`claude login`), here a Claude Pro plan: usage counts against the plan's limits, with no separate charge.

The cost shown after each search (about $0.22 to $0.30 per search with Opus 5.5) is the SDK's `total_cost_usd`: an estimate at API prices. On a Pro login it isn't billed. Most of the cost is the product JSON Claude reads (about 44 products per search). Ways to cut it: use `claude-sonnet-5-5` or `claude-haiku-5-5` via `CLAUDE_MODEL`, drop image URLs from tool results, or lower the per-site limit. To run the project on another machine, sign in to Claude Code there or set an API key.

## How to run

It needs Node.js 18 or later and a Claude Code login (or an API key).

```bash
npm install                                    # installs packages and Playwright Chromium
npm run web                                    # web UI at http://localhost:3000
npm start                                      # terminal chat
npm run test:scrape -- "white sneakers men"    # test the scrapers only, no Claude call
```

| Setting in `.env` | Default | Effect |
| --- | --- | --- |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Model the agent uses |
| `HEADLESS` | `true` | `false` shows every browser window, for debugging |
| `PAGE_TIMEOUT_MS` | `30000` | Maximum wait for a page action |
| `PORT` | `3000` | Web server port |
| `ANTHROPIC_API_KEY` | not set | Bill an API key instead of the Claude Code login |

## Resume section

Copy the entry below into the Projects section of your resume. Every number in it comes from the project's own test runs, so you can defend it in an interview.

**AI Shoe Search Agent** | Node.js, Claude Agent SDK, Playwright, Express, SSE

*An AI shopping agent that turns a plain-English shoe requirement into a ranked top-5 list from Amazon, Flipkart and Meesho.*

- Built an AI agent with the Claude Agent SDK that extracts shopper requirements (size, budget, brand, rating, use) from free text and returns a ranked top 5 with reasons, in about 45 seconds per search
- Developed parallel Playwright scrapers for 3 Indian marketplaces that collect about 44 products per query, with per-site fault isolation so one blocked site never fails the search
- Exposed scraping to the model as a custom MCP tool with a Zod-validated schema, and moved the agent's rules into an editable Agent Skill (SKILL.md), so behaviour changes without code changes
- Solved real-world scraping problems: bypassed a headless-browser block (HTTP 403), fixed price parsing for Indian number formats, built a layout-change-resistant generic extractor, and normalised sponsored ad links to clean product URLs
- Built a real-time web UI (Express + Server-Sent Events) that streams each agent step (tool calls, raw tool output, token usage and cost) next to a chat, a top-5 card view and a filterable product grid

**Skills keywords** (for ATS and the skills section): Node.js, JavaScript (ES modules), AI agents, LLM tool use, Claude Agent SDK, Anthropic Claude, MCP (Model Context Protocol), prompt engineering, Playwright, web scraping, browser automation, Express.js, Server-Sent Events, REST API, Zod, HTML/CSS.

**A shorter, one-line version** (if space is tight): Built an AI shoe-shopping agent (Node.js, Claude Agent SDK, Playwright) that searches Amazon, Flipkart and Meesho in parallel and returns a ranked top 5 from plain-English requirements, with a live web UI that shows each step the agent takes.

**Interview talking points**

- Why an agent and not a fixed script: requirements are free text and vary a lot. The model decides the search words, retries with a broader query and judges relevance, while the code handles exact work such as price filters.
- Why a skill file: it separates business rules from code, the way configuration is kept out of code.
- Reliability: each site fails on its own, errors are passed to the model, which tells the user, and a turn limit stops runaway loops.
- Security: only the needed tool is allowed, shell and file tools are blocked, and scraped HTML is sanitised before rendering.
- What you'd add next: a check of the product page for size stock, caching of repeated searches, price-drop alerts, and a cheaper model for simple queries.
