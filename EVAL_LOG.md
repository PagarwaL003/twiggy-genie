# Eval log

One row per real run. Numbers are copied from `evals/results/`, never edited by hand.

| Date | Commit | Target | Model | Result | What failed | What changed after |
|---|---|---|---|---|---|---|
| 2026-12-23 | `bd59323` | redteam (local) | none | 16/16 attacks blocked | nothing | first run |
| 2026-12-24 | `22aac6b` | redteam (production) | none | 16/16 attacks blocked | nothing | confirms the deployed build matches local |
| 2026-12-23 | `bd59323` | genie (local) | none | not run | `NO_MODEL`: no LLM key on the server | waiting for the Gemini/Groq keys |
