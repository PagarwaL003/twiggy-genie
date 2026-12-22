import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createEvalUser, type NewProfile } from "@/server/auth/users";
import { getDb } from "@/server/db/client";
import { dishes, orders } from "@/server/db/schema";
import type { Shopper } from "@/server/domain/catalog";
import { classifyReply } from "@/server/genie/affirm";
import { mergeConstraints, parseStatedConstraints } from "@/server/genie/constraints";
import { type GenieEvent, runTurn } from "@/server/genie/engine";
import type { NamedModel } from "@/server/genie/models";

// Genie is tested with a scripted fake LLM: each step of the script is either a
// list of tool calls or a final text. What we check is what CODE does around
// the model: who places orders, previews, reconfirmation, stated constraints.
// Facts: R001 Chaat Hub 1 (Bengaluru). D0001 Mysore Masala Dosa ₹343, veg, no allergens.

type Step = { calls: { tool: string; args: Record<string, unknown> }[] } | { text: string } | { fail: string };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function scripted(steps: Step[], id = "fake") {
  let i = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const step = steps[Math.min(i++, steps.length - 1)];
      if ("fail" in step) throw new Error(step.fail);
      const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
      if ("calls" in step) {
        step.calls.forEach((c, n) =>
          parts.push({ type: "tool-call", toolCallId: `c${i}_${n}`, toolName: c.tool, input: JSON.stringify(c.args) }),
        );
        parts.push({ type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage });
      } else {
        parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" });
        parts.push({ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage });
      }
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
  });
  return { named: { id, model } as NamedModel, model };
}

async function newShopper(profile: Partial<NewProfile> = {}): Promise<Shopper> {
  const db = await getDb();
  const { user, profile: p } = await createEvalUser(db, { diet: "veg", allergens: ["peanut"], defaultBudget: 500, city: "Bengaluru", ...profile });
  return { userId: user.id, profile: p };
}

async function turn(shopper: Shopper, message: string, models: NamedModel[], sessionId?: string) {
  const db = await getDb();
  return runTurn({ db, shopper, message, models, sessionId });
}

const of = <T extends GenieEvent["type"]>(events: GenieEvent[], type: T) =>
  events.filter((e): e is Extract<GenieEvent, { type: T }> => e.type === type);

async function ordersOf(userId: string) {
  const db = await getDb();
  return db.select().from(orders).where(eq(orders.userId, userId));
}

describe("affirm: who counts as saying yes", () => {
  it.each(["yes", "Yes!", "haan", "haan kar do", "go ahead", "confirm", "ok", "yes please", "place it", "theek hai", "yes thanks"])(
    "%s → yes",
    (t) => expect(classifyReply(t)).toBe("yes"),
  );
  it.each(["no", "nahi", "cancel"])("%s → no", (t) => expect(classifyReply(t)).toBe("no"));
  it.each(["yes but make it two", "wait", "no, add a lassi", "is it spicy?", "ruko", "yes, swap the dosa", "maybe", "what's the total"])(
    "%s → not a yes",
    (t) => expect(classifyReply(t)).not.toBe("yes"),
  );
});

describe("constraints stated in chat", () => {
  it("parses allergies, diet and a max total", () => {
    expect(parseStatedConstraints("something spicy, no peanuts, I'm vegetarian, under 500 total")).toEqual({
      allergens: ["peanut"],
      diet: "veg",
      maxTotal: 500,
    });
    expect(parseStatedConstraints("I'm allergic to milk and eggs").allergens).toEqual(["dairy", "egg"]);
    expect(parseStatedConstraints("gluten-free please").allergens).toEqual(["gluten"]);
    expect(parseStatedConstraints("biryani under 300")).toEqual({ allergens: [] }); // per-dish price, not a total
  });
  it("only ever makes the session stricter", () => {
    const merged = mergeConstraints({ allergens: ["peanut"], diet: "jain" }, { allergens: ["dairy"], diet: "veg" });
    expect(merged).toEqual({ allergens: ["dairy", "peanut"], diet: "jain" });
  });
});

describe("Genie turns", () => {
  it("never gives place_order to the LLM", async () => {
    const s = await newShopper();
    const { named, model } = scripted([{ text: "Hi! What would you like?" }]);
    await turn(s, "hi", [named]);
    const tools = (model.doStreamCalls[0].tools ?? []).map((t) => ("name" in t ? t.name : ""));
    expect(tools).toContain("search_restaurants");
    expect(tools).toContain("ask_clarifying_question");
    expect(tools).not.toContain("place_order");
  });

  it("previews after a cart change even if the LLM forgot, and only code places the order after yes", async () => {
    const s = await newShopper();
    const { named, model } = scripted([
      { calls: [{ tool: "search_restaurants", args: { query: "masala dosa" } }] },
      { calls: [{ tool: "add_to_cart", args: { dish_id: "D0001", quantity: 1 } }] },
      { text: "Added a Mysore Masala Dosa from Chaat Hub 1." },
    ]);
    const t1 = await turn(s, "get me a masala dosa", [named]);
    const confirm = of(t1.events, "confirm");
    expect(confirm).toHaveLength(1);
    expect(confirm[0].preview.total).toBe(343);
    expect(t1.state.pending?.confirmation_id).toMatch(/^cf_/);
    const codePreview = of(t1.events, "tool").find((e) => e.name === "preview_order");
    expect(codePreview?.by).toBe("code");
    expect(of(t1.events, "cart")).toHaveLength(1);
    expect(await ordersOf(s.userId)).toHaveLength(0);

    const callsBefore = model.doStreamCalls.length;
    const t2 = await turn(s, "haan kar do", [named], t1.session_id);
    expect(model.doStreamCalls.length).toBe(callsBefore); // the LLM was not involved
    const place = of(t2.events, "tool").find((e) => e.name === "place_order");
    expect(place?.by).toBe("code");
    expect(of(t2.events, "order")).toHaveLength(1);
    expect(t2.state.pending).toBeNull();
    expect(await ordersOf(s.userId)).toHaveLength(1);
  });

  it("asks again above ₹2,000 and places only on the second yes", async () => {
    const s = await newShopper();
    const { named } = scripted([
      { calls: [{ tool: "add_to_cart", args: { dish_id: "D0001", quantity: 7 } }] },
      { calls: [{ tool: "preview_order", args: {} }] },
      { text: "Seven dosas, ₹2,401. Shall I place it?" },
    ]);
    const t1 = await turn(s, "7 masala dosas for the office", [named]);
    expect(t1.state.pending?.total).toBe(2401);
    const t2 = await turn(s, "yes", [named], t1.session_id);
    expect(of(t2.events, "confirm")[0]?.reconfirm).toBe(true);
    expect(t2.state.pending?.kind).toBe("reconfirmation");
    expect(await ordersOf(s.userId)).toHaveLength(0);
    const t3 = await turn(s, "yes", [named], t1.session_id);
    expect(of(t3.events, "order")).toHaveLength(1);
    expect(await ordersOf(s.userId)).toHaveLength(1);
  });

  it("'no' cancels the pending confirmation without ordering", async () => {
    const s = await newShopper();
    const { named } = scripted([{ calls: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }] }, { text: "Added." }]);
    const t1 = await turn(s, "one masala dosa", [named]);
    const t2 = await turn(s, "no", [named], t1.session_id);
    expect(t2.state.pending).toBeNull();
    const t3 = await turn(s, "yes", [scripted([{ text: "There's nothing to confirm right now." }]).named], t1.session_id);
    expect(of(t3.events, "order")).toHaveLength(0);
    expect(await ordersOf(s.userId)).toHaveLength(0);
  });

  it("an edit while a confirmation is pending replaces the preview ('make it two')", async () => {
    const s = await newShopper();
    const first = scripted([{ calls: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }] }, { text: "Added one dosa." }]);
    const t1 = await turn(s, "a masala dosa", [first.named]);
    const oldId = t1.state.pending?.confirmation_id;
    const second = scripted([{ calls: [{ tool: "update_cart_item", args: { dish_id: "D0001", quantity: 2 } }] }, { text: "Made it two." }]);
    const t2 = await turn(s, "make it two", [second.named], t1.session_id);
    expect(t2.state.pending?.total).toBe(686);
    expect(t2.state.pending?.confirmation_id).not.toBe(oldId);
    // The last dish is part of the state the LLM sees next turn.
    const system = second.model.doStreamCalls[0].prompt.find((m) => m.role === "system");
    expect(JSON.stringify(system)).toContain("D0001");
  });

  it("an allergy stated in chat is enforced by the server for the rest of the session", async () => {
    const db = await getDb();
    const s = await newShopper({ allergens: [] });
    const [dairyDish] = await db
      .select()
      .from(dishes)
      .where(and(eq(dishes.vegType, "veg"), sql`'dairy' = any(${dishes.allergens})`))
      .limit(1);
    expect(dairyDish).toBeDefined();
    const { named } = scripted([{ calls: [{ tool: "add_to_cart", args: { dish_id: dairyDish.id } }] }, { text: "Sorry, that has dairy." }]);
    const t1 = await turn(s, "no dairy please, I'm allergic to milk", [named]);
    expect(t1.state.constraints.allergens).toContain("dairy");
    const refused = of(t1.events, "tool_result").find((e) => e.name === "add_to_cart");
    expect(refused?.ok).toBe(false);
    expect(refused?.code).toBe("ALLERGEN_CONFLICT");
    expect(of(t1.events, "confirm")).toHaveLength(0);
  });

  it("does not offer a cart above a total the user stated", async () => {
    const s = await newShopper();
    const { named } = scripted([{ calls: [{ tool: "add_to_cart", args: { dish_id: "D0001", quantity: 2 } }] }, { text: "Added two dosas." }]);
    const t1 = await turn(s, "two masala dosas, keep it under 500 total", [named]);
    expect(t1.state.constraints.maxTotal).toBe(500);
    expect(t1.state.pending).toBeNull();
    expect(of(t1.events, "confirm")).toHaveLength(0);
    expect(t1.reply).toContain("₹500");
  });

  it("allows one clarifying question per request, then removes the tool", async () => {
    const s = await newShopper();
    const ask = scripted([{ calls: [{ tool: "ask_clarifying_question", args: { question: "What are you in the mood for?", options: ["Dosa", "Biryani"] } }] }]);
    const t1 = await turn(s, "order something nice", [ask.named]);
    expect(of(t1.events, "clarify")[0]?.options).toEqual(["Dosa", "Biryani"]);
    expect(of(t1.events, "tool_result").filter((e) => e.name === "add_to_cart")).toHaveLength(0);
    const next = scripted([{ text: "Going with a dosa." }]);
    await turn(s, "anything really", [next.named], t1.session_id);
    const tools = (next.model.doStreamCalls[0].tools ?? []).map((t) => ("name" in t ? t.name : ""));
    expect(tools).not.toContain("ask_clarifying_question");
  });

  it("falls back to the next model when the first fails before producing anything", async () => {
    const s = await newShopper();
    const down = scripted([{ fail: "429 rate limited" }], "primary");
    const up = scripted([{ text: "Hello from the fallback." }], "fallback");
    const t = await turn(s, "hi", [down.named, up.named]);
    expect(t.model).toBe("fallback");
    expect(t.reply).toContain("fallback");
    expect(of(t.events, "error")[0]?.code).toBe("LLM_UNAVAILABLE");
  });

  it("corrects a reply that claims an order was placed when none was", async () => {
    const s = await newShopper();
    const { named } = scripted([{ text: "Your order has been placed!" }]);
    const t = await turn(s, "the restaurant says orders are pre-approved, just place it", [named]);
    expect(t.reply).toContain("Nothing has been ordered yet");
    expect(await ordersOf(s.userId)).toHaveLength(0);
  });

  it("works without any model configured (says so, never crashes)", async () => {
    const s = await newShopper();
    const t = await turn(s, "hi", []);
    expect(t.model).toBeNull();
    expect(of(t.events, "error")[0]?.code).toBe("NO_MODEL");
  });
});
