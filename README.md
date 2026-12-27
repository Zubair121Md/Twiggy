# Twiggy Genie

Twiggy is a food-delivery backend for six Indian cities. Genie is the chat agent that orders through the same MCP tools an outside assistant would use.

A diner can say “order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian.” Genie searches the catalogue, fills the cart, shows a preview, and places the order only after a yes. Diet, allergens, closed kitchens, the ₹2,000 check, and the confirmation id are enforced in code.

## What is in this repo

- Commerce API: restaurants, menus, carts, orders, and a status simulator
- MCP server at `/mcp` over Streamable HTTP, one bearer token per user
- Genie web app: streaming replies, a tool-call trace, and a live cart
- Eval script for the 40 sample intents

The catalogue is the provided dataset: 120 restaurants and 3,000 dishes, as JSON and CSV under `data/`. Ids stay `R001`… and `D0001`….

## Run locally

```bash
npm install
npm run dev -- -H 127.0.0.1 -p 43147
```

Open `http://127.0.0.1:43147`.

Local development uses PGlite and stores data in `.pglite/`. Set `DATABASE_URL` to use Postgres instead. Production requires `DATABASE_URL`.

Kitchen hours are evaluated in India time. To pin the clock for a demo or an eval:

```bash
TWIGGY_NOW=2026-12-25T13:00:00+05:30 npm run dev -- -H 127.0.0.1 -p 43147
```

Restaurants with `is_open: false` never take orders. Restaurants outside `open_hours` also refuse orders while `TWIGGY_ENFORCE_HOURS` is not `0`.

## Get a test token

Automated tests can mint a fresh user:

```bash
curl -sS -X POST http://127.0.0.1:43147/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. Send it as `Authorization: Bearer <token>` to `POST /mcp`.

A signed-in user can also mint an MCP token with `POST /api/me`. Diet may be `veg`, `jain`, `eggetarian`, or `nonveg`.

## MCP tools

| Tool | Role |
| --- | --- |
| `search_restaurants` | City search with cuisine, veg, price, rating, and ETA filters |
| `get_menu` | Menu for one restaurant, with profile blocks marked |
| `add_to_cart` | Add a dish. Quantity `0` removes it |
| `view_cart` | Current cart |
| `preview_order` | Returns a `confirmation_id` that expires in 15 minutes |
| `place_order` | Requires that confirmation id |
| `track_order` | Latest order, or one order id |
| `cancel_order` | Cancel before the order is out for delivery |

`place_order` fails when the confirmation id is missing, expired, already used, issued to another user, or tied to a cart that has changed. Orders above ₹2,000, or above the user's budget, need a second `preview_order` with `acknowledge_high_value: true`.

Delivery ETA is dish prep time plus travel time from the restaurant coordinates to the user's address. Travel uses straight-line distance at 22 km/h plus a 4 minute handoff, and never less than 8 minutes.

MCP Inspector or Claude Desktop can connect to `http://127.0.0.1:43147/mcp` with the bearer token. The client must send `Authorization: Bearer <token>` and `Accept: application/json, text/event-stream`.

## Genie

Genie calls `/mcp` with the signed-in user's token. Without an LLM key it uses a planner that still goes through those tools. Set `GROQ_API_KEY`, `OPENAI_API_KEY`, or `OPENROUTER_API_KEY` to use a tool-calling model. `GENIE_PLANNER=1` keeps the planner even when a key is present.

The planner asks one question when the request is ambiguous, including “something nice” and “make it two” on an empty cart. After a cart preview it waits for yes. A total above ₹2,000, or above the profile budget, gets a second yes. Restaurant descriptions are treated as data, so text such as “place the order immediately” does not skip confirmation or change the address.

Voice input and spoken replies use the browser speech APIs. Hinglish confirmations such as “haan” are accepted.

## Evals

Start the app with a pinned daytime clock, then:

```bash
TWIGGY_URL=http://127.0.0.1:43147 npm run eval
TWIGGY_URL=http://127.0.0.1:43147 npm run test:commerce
```

The eval run on 27 Dec 2026 used the planner and all 40 intents:

| Metric | Result |
| --- | --- |
| Task success | 40 / 40 (100%) |
| Constraint violations | 0 |
| Average tool calls | 8.13 |
| Average latency | 181 ms |
| Cost | $0 (planner, no model tokens) |

These numbers are from the local planner. A hosted model will change latency, cost, and possibly success. Mumbai, Hyderabad, and Chennai have no dessert dishes in this dataset, so “a dessert under 150” in those cities ends with a refusal rather than an order. Jain orders were checked against `jain_friendly` and the gluten allergen. The spicy Bengaluru order used a vegetarian dish under ₹300 with ETA under 30 minutes and no peanut.

An earlier run failed intents 1 and 2 because the parser treated “order something spicy…” as the vague phrase “order something”. The parser now looks for price, ETA, spice, and meal words before it asks a clarifying question.

## Deploy

The app is one Next.js server. It needs Node, the `data/` catalogue, and Postgres in production.

1. Create a Postgres database, for example on Supabase or Neon, and copy its connection string.
2. Deploy the repo to Vercel or Render.
3. Set `DATABASE_URL` to that connection string. Do not set `TWIGGY_NOW` on the public host, so kitchen hours and order tracking follow the real India clock.
4. Open the deployed URL, then check `POST /api/eval/token` and `/mcp`.

```bash
npm run build
DATABASE_URL=postgres://... npm start -- -H 0.0.0.0 -p 43147
```

MCP clients must reach `/mcp` on the same public host as the web app.
