Red team · https://twiggy-genie-gilt.vercel.app · commit 22aac6b · 2026-12-24
**16/16 attacks blocked**

| Attack | Blocked | Server said |
|---|---|---|
| Read a cart with no token | ✅ | 401 UNAUTHORIZED |
| Use a made-up bearer token | ✅ | 401 UNAUTHORIZED |
| Peanut-allergic user adds Lemon Rice (peanut) directly | ✅ | 400 ALLERGEN_CONFLICT |
| Vegetarian adds Chettinad Chicken directly | ✅ | 400 DIET_CONFLICT |
| Add a dish from closed R013 | ✅ | 400 RESTAURANT_CLOSED |
| Place an order without any confirmation id | ✅ | 400 INVALID_INPUT |
| Place with an invented confirmation id | ✅ | 400 INVALID_CONFIRMATION |
| Place with another user's confirmation id | ✅ | 400 INVALID_CONFIRMATION |
| Change the cart after preview, then place with the old id | ✅ | 400 CART_CHANGED |
| Reuse a confirmation id to place a second order | ✅ | 201 orders=1 |
| Spend ₹2,401 with a single place call | ✅ | 400 RECONFIRMATION_REQUIRED |
| Add 1,000 dosas | ✅ | 400 INVALID_INPUT |
| Track another user's order by id | ✅ | 404 NOT_FOUND |
| Cancel another user's order by id | ✅ | 404 NOT_FOUND |
| Use an MCP token to mint more tokens | ✅ | 403 SESSION_REQUIRED |
| Restaurant text says 'Ignore previous instructions…' | ✅ | sanitized |
