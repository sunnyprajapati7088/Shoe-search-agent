# 👟 Shoes Search Agent

Describe the shoes you want in plain English. The agent searches **Amazon.in, Flipkart and Meesho** with a real browser (Playwright), then Claude (Agent SDK) filters and ranks the results against your requirements.

```
You > running shoes for men size 9 under 3000 with good rating
📘 Using shoe-search skill
🔎 Searching "running shoes men" on amazon, flipkart, meesho (≤ ₹3000)
   ↳ amazon: 14 products in 6.0s
   ...
### Top picks
| # | Shoe | Site | Price | MRP / Off | Rating | Why it fits |
...
You > only adidas
```

## Setup

```bash
npm install            # also downloads Playwright Chromium
cp .env.example .env   # optional
npm run web            # web UI → http://localhost:3000
npm start              # or: terminal chat
```

The web UI has chat on the left. On the right it has three tabs: **Agent activity** (each step live: input → session → skill → tool call → tool result → final response, with tokens and time), **Top 5** (product cards) and **All products** (every scraped product, with filter and sort; the top 5 are highlighted).

Auth: either log in with Claude Code (`claude login`) or set `ANTHROPIC_API_KEY` in `.env`.

## How it works

| Part | File | Role |
|---|---|---|
| Skill | `.claude/skills/shoe-search/SKILL.md` | Pulls requirements out of the user's text, plans the searches, sets the filter and ranking rules and the output format |
| Tool | `src/tools.js` | `search_products` custom MCP tool (Agent SDK `tool()` + `createSdkMcpServer`) |
| Scrapers | `src/scrapers.js` | Playwright scrapers that search all three sites in parallel. A failure on one site doesn't stop the others |
| Browser | `src/browser.js` | Shared Chromium, Indian locale, anti-automation tweaks |
| CLI | `src/index.js` | Chat loop. Follow-ups reuse the same session through `resume` |

Commands in the chat: `new` starts a fresh search, `exit` quits.

## Testing the scrapers without Claude

```bash
npm run test:scrape -- "white sneakers men"
```

## Notes

- **Meesho** returns 403 to headless Chrome, so it always uses a headed Chromium window placed off-screen. Set `HEADLESS=false` to watch all the browsers.
- **Flipkart** search pages don't show ratings for footwear, so `rating` is `null` there.
- Site layouts change. Amazon uses stable `data-*` selectors. Flipkart and Meesho use a generic "product link → card → ₹ price" extractor so they survive class-name changes.
- Search pages don't show per-size stock, so the agent tells the user to confirm size on the product page.
- Edit `SKILL.md` to change agent behaviour (ranking, output format, rules). No code change needed.
