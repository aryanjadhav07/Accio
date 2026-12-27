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

## Open Hours & Pricing (for M2)
10. **`is_open` vs `open_hours`:** Only `is_open: false` (9 restaurants) blocks orders. We do not clock-gate on `open_hours` because automated tests can run at any hour of the day.
11. **Order total & fees:** `dishes.price` is in whole rupees; no delivery fee or tax formula is given in the brief, so order totals use the item subtotal (`sum(unit_price * quantity)`).
