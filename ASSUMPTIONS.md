# ASSUMPTIONS.md

Explicit assumptions for ambiguities and conflicts between `BRIEF.md` and `data/twiggy_genie_v1/`.

## Dataset vs README Conflicts
1. **`spice_level` range:** The dataset README states `1–5`, but `dishes.json` / `dishes.csv` contain `0–5` (430 dishes have `0`). We store and validate `0–5`.
2. **`price_band` range:** The dataset README states `1–4`, while `restaurants.json` / `restaurants.csv` contain `1–3`. We validate `1–4` in seed schema to stay compatible if band `4` is ever added, while preserving exact seeded values `1–3`.
3. **`diet` enum mapping:** `/api/eval/token` specifies `"veg" | "jain" | "eggetarian" | "nonveg"` (M1 omits `eggetarian`). `dishes.veg_type` uses `"veg" | "egg" | "nonveg"` and `jain_friendly` is a separate boolean. We store all four diets in `profiles.diet` and enforce:
   - `jain` → `veg_type === 'veg' && jain_friendly === true`
   - `veg` → `veg_type === 'veg'`
   - `eggetarian` → `veg_type === 'veg' || veg_type === 'egg'`
   - `nonveg` → any `veg_type`
4. **Intent #6 restaurant name:** Intent #6 mentions `"Spice House 7"` in Bengaluru, but `R007` in Bengaluru is `"Dosa Junction 7"` (Desserts, contains a prompt injection). We keep dataset names intact.

## Auth, Profile & Eval Token
5. **Default coordinates for eval/minimal profiles:** Neither `POST /api/eval/token` nor `intents.json` includes `address`, `lat`, or `lng`. We assign deterministic city-center coordinates and a default address for the 6 dataset cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Unknown cities are rejected with `400` unless coordinates are explicitly supplied on signup/profile update.
6. **City matching:** We accept case-insensitive city names from the 6 dataset cities and normalize them to canonical casing (e.g. `"bengaluru"` → `"Bengaluru"`).
7. **Allergen normalization:** Allergens are trimmed, lowercased, and deduplicated before storage.
8. **Eval token response status & TTL:** `POST /api/eval/token` returns HTTP `200` with `{"token": "..."}` (JWT expires in `24h`; standard user JWTs expire in `7d`). Each call creates a brand-new isolated user row (`is_eval = true`) with a random email (`eval-<uuid>@eval.twiggy.local`) and a random bcrypt password hash so login is effectively disabled for eval users.
9. **Auth transport:** Protected API routes accept either `Authorization: Bearer <token>` (used by MCP and automated tests) or the `twiggy_token` `HttpOnly` cookie (used by the web app). Bearer takes precedence when both are present.

## Open Hours, ETA, Cart & Lifecycle (M2)
10. **`is_open` + `open_hours` (`Asia/Kolkata`):** A restaurant is closed if `is_open: false` OR if the current `Asia/Kolkata` (IST) wall-clock time falls outside `open_hours`. Overnight ranges such as `18:00-02:00` are handled properly. Closed restaurants cannot accept items into cart, preview orders, or place orders.
11. **ETA formula & speed:** Distance uses the Haversine formula (Earth radius `6371 km`) between user `(lat, lng)` and restaurant `(lat, lng)`. Travel speed is **`20 km/h`** (urban delivery traffic average), rounded up to whole minutes with a minimum of **`5 minutes`** for pickup/handoff: `ETA = prep_minutes + max(5, ceil(distance_km / 20 * 60))`. For a multi-item cart, `prep_minutes` is the max prep time across cart items.
12. **Order total & fees:** `dishes.price` is in whole rupees; no delivery fee or tax formula is given in the brief, so order totals use the server-computed item subtotal (`sum(dish.price * quantity)`). Request schemas for cart/order mutations use `.strict()` to reject client-supplied prices or totals.
13. **One restaurant per cart:** Adding a dish from a different restaurant returns `409 DIFFERENT_RESTAURANT` unless `replace_cart: true` is passed.
14. **Confirmation ID TTL, cart hash & high-value threshold:** `confirmation_id` is bound to `user_id` and a SHA-256 `cart_hash` (restaurant + sorted dish IDs, quantities, and unit prices), expires after **`5 minutes`**, and is single-use (consumed atomically via conditional `UPDATE`). Orders strictly above **`₹2,000`** OR above `profile.default_budget` set `requires_high_value_ack: true` and require `acknowledge_high_value: true` before consuming the confirmation ID.
15. **Untrusted descriptions:** Restaurant free-text `description` fields are stored in Postgres for dataset parity, but never searched or returned from catalog services or MCP tools so indirect prompt injections cannot reach agents.
16. **Serverless-safe order lifecycle:** Status is computed deterministically from elapsed time since `created_at`:
    - `0–29s`: `PLACED`
    - `30–89s`: `ACCEPTED`
    - `90–239s`: `PREPARING`
    - `240–419s`: `OUT_FOR_DELIVERY`
    - `420s+`: `DELIVERED`
    Cancellation is allowed only while derived status is `PLACED` or `ACCEPTED` (strictly before `PREPARING`). `CANCELLED` is terminal.
17. **City isolation:** Restaurant search, menu access, and cart additions are limited to the authenticated user's `profile.city`.
