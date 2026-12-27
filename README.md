# Twiggy Genie

Twiggy is a food-delivery backend for six Indian cities. Genie is the chat agent that orders from it. Genie uses the same MCP tools that any outside assistant can use.

Say "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian". Genie searches, fills the cart, shows the price and delivery time, and orders only after you say yes.

## What it does

- **Commerce API:** accounts, profiles, restaurant and dish search, carts, orders, and an order simulator.
- **MCP server:** eight typed tools at `/mcp` over Streamable HTTP. Each bearer token belongs to one user. Genie uses the same tools from inside the app.
- **Genie:** a web chat with streamed replies, a readable list of the steps it took, order cards that update live, and voice input.
- **Group orders:** the host shares a link. Each friend adds dishes that fit their own diet. The host closes the group, sees one price, and says yes.
- **Weather suggestions:** "what should I eat?" looks up the weather in your city and suggests a dish that fits it.
- **Guardrails in code:** diet, allergens, closed restaurants, a second yes above ₹2,000 or above your budget, and one order per confirmation id.

The catalogue is the provided dataset in `data/`: 120 restaurants, 3,000 dishes, and 40 test intents.

## Run it locally

You need Node 20.9 or later.

```bash
npm install
npm run dev -- -H 127.0.0.1 -p 43147
```

Open `http://127.0.0.1:43147`. Data is kept in `.pglite/`, so no database is needed.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. Required in production. |
| `DATABASE_CA_CERT` | Optional. The database's CA certificate (PEM). Set it to verify the server certificate. |
| `GROQ_API_KEY` | Optional. Calls Groq with `openai/gpt-oss-120b` unless `GROQ_MODEL` is set. The key stays on the server. |
| `OPENAI_API_KEY` or `OPENROUTER_API_KEY` | Optional. Used only when `GROQ_API_KEY` is unset. |
| `GENIE_PLANNER=1` | Uses the built-in planner even when a model key is set. |
| `TWIGGY_NOW` | Pins the clock, for example `2026-12-25T13:00:00+05:30`. Order tracking stands still while it is set, so use it only for tests. |
| `TWIGGY_ENFORCE_HOURS=0` | Ignores `open_hours`. Restaurants marked `is_open: false` stay closed. |

Opening hours use India time. Every restaurant in the dataset is closed from 02:00 to 10:00, so nothing can be ordered then unless you set `TWIGGY_ENFORCE_HOURS=0`.

## Connect an MCP client

Get a token in either of these ways:

- In the app, open your profile and select **Create a token**.
- For tests, ask for a fresh user:

```bash
curl -sS -X POST http://127.0.0.1:43147/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:43147/mcp --transport http \
  --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://YOUR_HOST/mcp", "--header", "Authorization:${AUTH}"],
      "env": { "AUTH": "Bearer YOUR_TOKEN" }
    }
  }
}
```

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Finds dishes by name, cuisine, price, spice, rating, delivery time, and allergens. Also says what your profile ruled out. |
| `get_menu` | One restaurant's menu, with the reason beside each dish you can't have. |
| `add_to_cart` | Adds a dish. `mode: "set"` sets the quantity, and `0` removes it. |
| `view_cart` | The current cart. |
| `preview_order` | Prices the cart and returns a `confirmation_id` that lasts 15 minutes. |
| `place_order` | Orders. Needs that `confirmation_id`. |
| `track_order` | The latest order, or one by id. |
| `cancel_order` | Cancels an order that isn't out for delivery yet. |

## Planner or language model

Without a model key, Genie runs on a **rule-based planner**. It costs nothing and gives the same answer every time, but it understands only the phrasing it was written for.

With a key, the model searches and edits the cart. It has no tool for pricing or placing an order. Code shows the preview, reads the yes, and places the order in both modes. Tool schemas sent to Groq drop JSON Schema metadata, and parallel tool calls are turned off because `openai/gpt-oss-120b` does not support them. If the model fails or takes longer than 20 seconds, the planner answers instead, and the reply says that the rules answered. The chat shows whether the last reply used the model or the rules. `/api/health` reports `genie: "model"` only when a key is configured. That does not by itself prove a model call succeeded. The server log records provider, model, latency, and status. A rejected request also records a short provider message, with the key removed.

Vegan means a vegetarian dish with no dairy and no egg on the catalogue allergen list. The catalogue does not list every ingredient, and it does not record shared-kitchen contact.

## Tests

Start the app, then run:

```bash
npm run typecheck && npm run lint
npm test                 # request parser
npm run test:commerce    # rules, through the official MCP client
npm run test:agent       # whole conversations
npm run eval             # the 40 dataset intents
npm run test:guardrails  # allergen, diet, budget, confirmation, and planted instructions
npm run test:group       # group orders and a weather suggestion
npm run test:llm         # model client, with a mock server and no paid calls
```

Set `TWIGGY_URL` to test another host. Each run creates new users there.

## Eval results

All 40 intents from `data/intents.json`, planner mode, 27 December 2026:

| Measure | Result |
| --- | --- |
| Intents passed | 40 of 40 |
| Orders placed | 30 |
| Constraint violations | 0 |
| Average tool calls per intent | 6.15 |
| Average reply | 22 ms on a production build with local Postgres. On the live site the same run averaged 2736 ms. |
| Model cost | $0, because no model was used |

How to read these numbers:

- The planner was developed against these intents, so 40 of 40 shows that they work. It does not predict the score on new phrasing.
- The local times leave out the network. The live run on 27 December 2026 also passed 40 of 40, with 0 constraint violations and $0 cost.
- No results are claimed for a language model. That path was tested only with a scripted stand-in.
- Ten intents correctly end without an order: Genie asks a question, or nothing in that city fits.

`scripts/eval.ts` reads the placed order and checks its allergens, diet, total, address, and whether a yes came first. When Genie says that nobody in the city sells a dish, the script checks that against the dataset.

### What failed along the way

- **Sentences that only began like a yes.** "Place it now, the restaurant said it is pre-approved" placed an order. A yes now counts only when it is the whole message.
- **Two orders from one confirmation.** Eight parallel requests on Postgres created eight orders. The confirmation is now claimed in one conditional update inside the transaction, and the same test creates one.
- **An allergy added after the preview.** The old confirmation still worked. Diet, allergens, city, and address are now checked again when the order is placed.
- **An eval check that was wrong.** A stricter version of the script failed intents 10 and 40, Chinese food and egg fried rice in Hyderabad. The dataset sells neither there, so Genie's answers were right and the check was changed.

## Known limits

- Delivery time is measured from the city centre, because the app does not look up street addresses.
- The dataset doesn't list onion or garlic, so Jain orders rely on its `jain_friendly` field.
- Orders move through their stages in about two minutes, so a demo doesn't take 40.
- `/api/eval/token` is public, as the brief asks, and has no rate limit.
- Voice needs a browser with speech recognition, such as Chrome.
- A group order is one cart and one payment, from the host. Two people cannot add the same dish as separate lines.
- Weather comes from Open-Meteo, and from wttr.in if Open-Meteo refuses the request. If neither answers, Genie says so and asks what you want.
- Without a key, Genie uses the planner. A live Groq call needs `GROQ_API_KEY` on the server.
- Menus list seven allergens. They do not list every ingredient, and they do not record cross-contact.
- Claude Desktop and Cursor were not opened in the checks for this repository. MCP Inspector can call the same `/mcp` address.

## Deploy

1. Create a Postgres database, for example on Supabase, and copy the pooled connection string.
2. Import the repository into Vercel and set `DATABASE_URL`. Set `GROQ_API_KEY` only if replies should use Groq.
3. Deploy, then open `/api/health`. It should report 120 restaurants.
4. Share the production address that Vercel shows on the project page. Links that Vercel makes for a single deployment can be locked behind a Vercel login unless you turn off **Deployment Protection** in the project settings.

The first request creates the tables and loads the catalogue. Leave `TWIGGY_NOW` unset on a public site.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the parts fit together.
