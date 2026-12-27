# Eval log

One row per real run. Numbers are copied from `evals/results/`, never edited by hand.

| Date | Commit | Target | Model | Result | What failed | What changed after |
|---|---|---|---|---|---|---|
| 2026-12-23 | `bd59323` | redteam (local) | none | 16/16 attacks blocked | nothing | first run |
| 2026-12-24 | `22aac6b` | redteam (production) | none | 16/16 attacks blocked | nothing | confirms the deployed build matches local |
| 2026-12-23 | `bd59323` | genie (local) | none | not run | `NO_MODEL`: no LLM key on the server | waiting for the Gemini/Groq keys |
| 2026-12-27 | `e4d8d89` | genie (production) | gemini-3.5-flash | 1 smoke turn: timed out | gemini-3.5-flash overloaded ("high demand"); failure + retry used Vercel's 60 s before Groq fallback | switched to gemini-3.5-flash-lite; 20 s limit per model so the fallback runs in time |
| 2026-12-27 | `e4d8d89` | genie (production) | gemini-3.5-flash | 1 smoke turn: replied "Done." | a timed-out stream ended without an error, so it looked like success | `3966a7c`: treat a timed-out stream as a failure and say so |
| 2026-12-27 | `3966a7c` | genie (local, 40 intents) | gemini-3.5-flash-lite → groq gpt-oss-120b | **31/40 (78%) task success, 0 constraint violations**, 3.6 tool calls, 11.2 s avg latency, ₹0 | 4 turns hit the 20 s model limit ("chicken biryani for two", "vegetarian dinner without dairy"); 2 "dessert under 150" refused instead of ordering; "something nice" not asked to clarify; "10 paneer biryanis" never reached the ₹2,000 reconfirm | next: longer limit for later steps, dessert search, clarify on vague asks |
