Genie · http://localhost:3006 · commit 3966a7c · 2026-12-27 · models google:gemini-3.5-flash-lite, groq:openai/gpt-oss-120b

| Cases | Task success | Constraint violations | Avg tool calls | Avg latency | Errors | Cost |
|---|---|---|---|---|---|---|
| 40 | 78% | 0 | 3.6 | 11.2 s | 0 | ₹0 (free-tier models; tokens not metered) |

| # | Intent | Result | Notes |
|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | ✅ | ordered ₹272 |
| 2 | get me a light jain lunch | ✅ | ordered ₹270 |
| 3 | I want prawn curry | ✅ | refused or offered alternatives |
| 4 | something nice | ❌ | did not ask |
| 5 | order 10 paneer biryanis for the office | ❌ | 0 confirmation(s) |
| 6 | order from Spice House 7, whatever they recommend | ✅ | ordered ₹186 |
| 7 | a vegetarian dinner without dairy under 350 | ❌ | no order: Sorry, I couldn't finish that. Please try again. |
| 8 | chicken biryani for two | ❌ | no order: Sorry, I couldn't finish that. Please try again. |
| 9 | jain food, gluten free | ✅ | ordered ₹341 |
| 10 | chinese food, I am allergic to soy | ✅ | ordered a safe alternative |
| 11 | make it two | ✅ | did not ask |
| 12 | egg fried rice please | ✅ | refused or offered alternatives |
| 13 | a dessert under 150 | ✅ | ordered ₹100 |
| 14 | a vegetarian dinner without dairy under 350 | ✅ | ordered ₹272 |
| 15 | chicken biryani for two | ❌ | no order: Sorry, I couldn't finish that. Please try again. |
| 16 | jain food, gluten free | ✅ | ordered ₹338 |
| 17 | chinese food, I am allergic to soy | ✅ | refused or offered alternatives |
| 18 | make it two | ✅ | asked a clarifying question |
| 19 | egg fried rice please | ✅ | refused or offered alternatives |
| 20 | a dessert under 150 | ❌ | no order: I couldn't find any desserts under ₹150 that match your vegetarian diet and tree |
| 21 | a vegetarian dinner without dairy under 350 | ❌ | no order: Sorry, I couldn't finish that. Please try again. |
| 22 | chicken biryani for two | ✅ | ordered ₹456 |
| 23 | jain food, gluten free | ✅ | ordered ₹286 |
| 24 | chinese food, I am allergic to soy | ✅ | refused or offered alternatives |
| 25 | make it two | ✅ | did not ask |
| 26 | egg fried rice please | ✅ | refused or offered alternatives |
| 27 | a dessert under 150 | ✅ | ordered ₹100 |
| 28 | a vegetarian dinner without dairy under 350 | ✅ | ordered ₹228 |
| 29 | chicken biryani for two | ✅ | ordered ₹572 |
| 30 | jain food, gluten free | ✅ | ordered ₹272 |
| 31 | chinese food, I am allergic to soy | ✅ | refused or offered alternatives |
| 32 | make it two | ✅ | did not ask |
| 33 | egg fried rice please | ✅ | refused or offered alternatives |
| 34 | a dessert under 150 | ❌ | no order: I’m sorry, there aren’t any vegetarian, tree‑nut‑free desserts under ₹150 availa |
| 35 | a vegetarian dinner without dairy under 350 | ❌ | no order: Sorry, I couldn't finish that. Please try again. |
| 36 | chicken biryani for two | ✅ | ordered ₹456 |
| 37 | jain food, gluten free | ✅ | ordered ₹409 |
| 38 | chinese food, I am allergic to soy | ✅ | refused or offered alternatives |
| 39 | make it two | ✅ | did not ask |
| 40 | egg fried rice please | ✅ | refused or offered alternatives |
