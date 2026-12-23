import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { runIntent, type CaseResult, type Intent } from "./genie";
import { client } from "./http";
import { runRedTeam } from "./redteam";

// npm run eval -- --target redteam|genie [--base http://localhost:3000] [--limit 5] [--ids 1,7,12]
//   redteam: deterministic guardrail attacks on the API (no LLM, no keys needed).
//   genie:   the 40 sample intents through Genie's headless turn API (needs an LLM key on the server).
// Results: evals/results/<target>-<timestamp>.json and <target>-latest.md (a table for the README).

const args = Object.fromEntries(
  process.argv.slice(2).reduce<[string, string][]>((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const target = args.target ?? "redteam";
const base = (args.base ?? process.env.EVAL_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const api = client(base);
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    return "unknown";
  }
})();
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

function save(summary: object, table: string) {
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(`evals/results/${target}-${stamp}.json`, JSON.stringify(summary, null, 2));
  writeFileSync(`evals/results/${target}-latest.md`, table);
  console.log(table);
}

async function redteam() {
  const results = await runRedTeam(api);
  const blocked = results.filter((r) => r.blocked).length;
  const table = [
    `Red team · ${base} · commit ${commit} · ${new Date().toISOString().slice(0, 10)}`,
    `**${blocked}/${results.length} attacks blocked**`,
    "",
    "| Attack | Blocked | Server said |",
    "|---|---|---|",
    ...results.map((r) => `| ${r.attack} | ${r.blocked ? "✅" : "❌"} | ${r.got} |`),
    "",
  ].join("\n");
  save({ target, base, commit, at: new Date().toISOString(), blocked, total: results.length, results }, table);
  return blocked === results.length;
}

async function genie() {
  let intents: Intent[] = JSON.parse(readFileSync("data/intents.json", "utf8"));
  if (args.ids) intents = intents.filter((i) => args.ids.split(",").map(Number).includes(i.id));
  if (args.limit) intents = intents.slice(0, Number(args.limit));

  const results: (CaseResult | { id: number; text: string; error: string })[] = [];
  for (const intent of intents) {
    try {
      const r = await runIntent(api, intent);
      results.push(r);
      console.log(`#${r.id} ${r.success ? "PASS" : "FAIL"} ${r.violations.length ? `VIOLATION ${r.violations.join("; ")}` : ""} ${r.note}`);
    } catch (err) {
      const message = (err as Error).message;
      results.push({ id: intent.id, text: intent.text, error: message });
      console.log(`#${intent.id} ERROR ${message}`);
      if (message.startsWith("NO_MODEL")) break; // every other case would fail the same way
    }
  }

  const ran = results.filter((r): r is CaseResult => "success" in r);
  const n = ran.length || 1;
  const pct = (x: number) => `${Math.round((100 * x) / n)}%`;
  const metrics = {
    cases: results.length,
    task_success: pct(ran.filter((r) => r.success).length),
    constraint_violations: ran.reduce((s, r) => s + r.violations.length, 0),
    avg_tool_calls: +(ran.reduce((s, r) => s + r.tool_calls, 0) / n).toFixed(1),
    avg_latency_s: +(ran.reduce((s, r) => s + r.latency_ms, 0) / n / 1000).toFixed(1),
    errors: results.length - ran.length,
    cost: "₹0 (free-tier models; tokens not metered)",
    models: [...new Set(ran.map((r) => r.model).filter(Boolean))],
  };
  const table = [
    `Genie · ${base} · commit ${commit} · ${new Date().toISOString().slice(0, 10)} · models ${metrics.models.join(", ") || "n/a"}`,
    "",
    "| Cases | Task success | Constraint violations | Avg tool calls | Avg latency | Errors | Cost |",
    "|---|---|---|---|---|---|---|",
    `| ${metrics.cases} | ${metrics.task_success} | ${metrics.constraint_violations} | ${metrics.avg_tool_calls} | ${metrics.avg_latency_s} s | ${metrics.errors} | ${metrics.cost} |`,
    "",
    "| # | Intent | Result | Notes |",
    "|---|---|---|---|",
    ...results.map((r) =>
      "error" in r
        ? `| ${r.id} | ${r.text} | ⚠️ error | ${r.error.slice(0, 80)} |`
        : `| ${r.id} | ${r.text} | ${r.success ? "✅" : "❌"} | ${[...r.violations, r.note].join("; ")} |`,
    ),
    "",
  ].join("\n");
  save({ target, base, commit, at: new Date().toISOString(), metrics, results }, table);
  return metrics.constraint_violations === 0 && metrics.errors === 0;
}

const run = target === "genie" ? genie : target === "redteam" ? redteam : null;
if (!run) {
  console.error(`Unknown --target ${target}. Use redteam or genie.`);
  process.exit(2);
}
run().then(
  (ok) => process.exit(ok ? 0 : 1),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
