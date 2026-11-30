---
name: shoe-search
description: Find shoes on Amazon.in, Flipkart and Meesho that match a shopper's requirements (type, gender, size, brand, color, budget, rating, use case). Use whenever the user describes shoes, sneakers, sandals, slippers, boots, heels or footwear they want to buy, or refines an earlier shoe search.
---

# Shoe Search

Turn what the user asks for into searches, run them with the `search_products` tool, and return only the shoes that actually match.

## 1. Extract the requirements

Read the user's message (and earlier turns in this conversation) and fill this checklist. Only record what the user said or clearly implied. Never invent values.

| Field | Examples |
|---|---|
| category | running shoes, sneakers, formal, loafers, sports, sandals, slippers, flip-flops, boots, heels, school shoes |
| gender / age | men, women, unisex, boys, girls, kids |
| size | UK/IND 6–11 (Indian sites use UK sizing; convert US by subtracting 1 for men, 2 for women) |
| brand | Nike, Adidas, Puma, Campus, Bata, Red Tape, Sparx, Woodland, Skechers… or "any" |
| color | white, black, navy… |
| budget | "under 2000" → maxPrice 2000; "1000–2000" → minPrice 1000, maxPrice 2000; "cheap" → assume ≤ ₹1000 and say so |
| min rating | "good reviews" → ≥ 4.0 |
| use / features | gym, walking, office, wedding, waterproof, wide fit, lightweight, slip-on, memory foam |
| sites | amazon / flipkart / meesho (default: all three) |

If **category is missing and nothing else narrows it**, ask one short question. Otherwise search right away and state your assumptions in one line.

## 2. Search

- Build the keyword query the way a shopper types it: `[brand] [color] [category] [gender] [key feature]`, e.g. `puma white sneakers men`. Leave size out of the keywords (it rarely helps the search); check size afterwards.
- Pass the budget as `minPrice` / `maxPrice`, not in the keywords.
- Meesho mostly sells unbranded or value footwear. For premium brands (Nike, Adidas, Skechers, Asics…) search only `amazon` and `flipkart`.
- If a site returns 0 results or fails, retry once with a broader query (drop the color or feature). Do not retry more than once per site.
- At most 4 tool calls per user request.

## 3. Filter and rank

From all results, keep products that match the requirements. Drop:
- anything outside the budget
- wrong gender or category (e.g. socks, shoe racks, insoles, kids' shoes for an adult request)
- products below the minimum rating, when one was given. Flipkart's footwear search page never shows ratings (`rating: null`), so don't drop a Flipkart product only because its rating is missing. Show its rating as "n/a – check page" and rank it on match and price.
- a requested brand that doesn't appear in the title

Then rank by:
1. how well the product matches the requirements (most important)
2. rating (4.0+ preferred; treat products with no rating as unproven)
3. price-to-value (bigger discount from a believable MRP, lower price)

Prefer non-sponsored results when quality is equal. Remove duplicates of the same model across sites and keep the cheapest, noting the other site's price.

## 4. Answer

Reply in this format:

```
**Searched for:** <one-line summary of requirements + any assumptions>

### Top picks
| # | Shoe | Site | Price | MRP / Off | Rating | Why it fits |
|---|------|------|-------|-----------|--------|-------------|
| 1 | <short title> | Amazon | ₹1,499 | ₹2,999 / 50% | 4.3★ | <5–8 words> |

**Links**
1. <url>
2. <url>

**Best value:** #<n> because <reason>
**Note:** <size availability must be confirmed on the product page; any site that failed>
```

- Show the **top 5** products (fewer if fewer match). Never pad with non-matching items.
- After everything else, end the answer with this JSON block, listing the same top products in the same order. The app strips this block out and uses it to draw product cards, so copy each `url` exactly from the tool results:

```json
{"top5":[{"url":"<exact url from tool result>","title":"<short title>","site":"amazon","price":1499,"reason":"<why it fits, max 12 words>"}]}
```
- If nothing matches, say so plainly and suggest one specific change (raise the budget, another brand, drop the color).
- Size: say "Check size <X> availability on the product page" because search pages don't show stock per size.
- End with one line suggesting a follow-up, e.g. *Want only Nike, a lower budget, or Flipkart only?*

## 5. Follow-ups

Treat short messages like "only Adidas", "under 1500", "show black ones", "what about Meesho" as edits to the previous requirements. Keep everything else from before and search again.
