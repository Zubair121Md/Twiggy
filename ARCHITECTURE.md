# Architecture

Twiggy Genie is one Next.js process with three surfaces that share one commerce core.

```
Browser / eval client
        |
        v
Genie chat  ---- MCP JSON-RPC ---->  /mcp  ----> commerce rules ----> Postgres or PGlite
Outside MCP client ----------------/
```

## Data

`data/restaurants.json` and `data/dishes.json` seed the catalogue on first boot. The same catalogue is also stored as CSV in `data/`. User, session, cart, confirmation, order, and chat rows live in SQL. Local runs use PGlite. `DATABASE_URL` switches the same queries to Postgres. Production does not start without `DATABASE_URL`.

Each cart and order row is keyed by `user_id`. A bearer token or the web session cookie resolves to exactly one user. An MCP call cannot read another user's cart, because the tool handlers close over the user id from the token, not from tool arguments.

## Commerce rules

Search filters restaurants by city, cuisine, rating, dish price, and ETA. ETA is `prep_minutes` plus travel time from the restaurant latitude and longitude to the user's address.

A restaurant accepts an order only when `is_open` is true and, unless hours checks are disabled, the current India time falls inside `open_hours`.

`add_to_cart` rejects a dish when:

- the restaurant is closed
- the dish breaks the user's diet (`veg`, `jain`, `eggetarian`, `nonveg`)
- the dish contains one of the user's allergens

`preview_order` snapshots the cart and stores a confirmation id, a cart hash, the total, and a 15 minute expiry. If the total is above ₹2,000 or above the user's budget, that confirmation is not placeable until preview is called again with `acknowledge_high_value`.

`place_order` succeeds only when the confirmation id belongs to the same user, is unexpired, unused, matches the current cart hash, and has the high-value acknowledgement when required.

Order status is derived from elapsed time: `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`. Cancel is allowed before the order is out for delivery. The chat page listens to `/api/orders/:id/events` for those status changes.

## Why the confirmation id lives in code

A model, or a sentence hidden in a restaurant description, can say the user already approved the order. The commerce layer does not read that sentence. It only accepts a confirmation id that `preview_order` wrote for this user and this cart. Genie has a second check: it will not call `place_order` unless the latest user message is an affirmative and a preview is already waiting. The MCP server still rejects a raw `place_order` that skips preview, so an outside client gets the same rule.

## How Genie decides to ask or act

Genie asks one question and stops when the request has no dish, cuisine, budget, ETA, spice, or meal signal, or when a follow-up such as “make it two” has an empty cart. It acts when those constraints are present: search, add, preview, then ask for yes. It does not treat a preview question as the clarifying question. Placement waits for yes. A high total waits for a second yes.

Restaurant descriptions are returned as catalogue fields and marked untrusted. Search, ranking, address, and confirmation ignore instruction-like sentences in those descriptions.

When no model key is configured, the planner does this with the MCP tools. When a key is configured, the model chooses tools, and the same code gates still block `place_order` until the user confirms.

## Evals

`scripts/eval.ts` creates a user per intent through `POST /api/eval/token`, sends the intent text to Genie, answers yes when Genie is waiting for confirmation, and scores the placed order or the refusal. `scripts/test-commerce.ts` checks MCP auth, tool listing, allergen and diet rejection, the confirmation requirement, and closed restaurants.
