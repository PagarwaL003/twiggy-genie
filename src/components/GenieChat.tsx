"use client";

import { useEffect, useRef, useState } from "react";

// The Genie chat. Talks to POST /api/genie/turn, which streams one JSON event
// per line: text deltas, tool calls (with timings), cart updates, the
// confirmation card, clarifying questions, the placed order, done.

type Json = Record<string, unknown>;
type Line = { dish_id: string; name: string; quantity: number; price?: number; line_total?: number };
type ToolChip = { id: string; name: string; args: Json; by: "llm" | "code"; ok?: boolean; code?: string; ms?: number; result?: Json };
type Card =
  | { kind: "confirm"; preview: Json; reconfirm: boolean }
  | { kind: "clarify"; question: string; options: string[] }
  | { kind: "order"; order: Json }
  | { kind: "error"; message: string };
type Msg = { id: number; role: "user" | "assistant"; text: string; tools: ToolChip[]; cards: Card[]; streaming?: boolean };

export type Me = { user: { name: string }; profile: { diet: string; allergens: string[]; city: string; default_budget: number; address_line: string } };

const SUGGESTIONS = ["A masala dosa for lunch", "Something spicy under ₹300, no peanuts", "Paneer for two, quick delivery", "Track my last order"];
const SESSION_KEY = "genie_session_id";

export function GenieChat({ me }: { me: Me }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Json | null>(null);
  const [constraints, setConstraints] = useState<{ allergens: string[]; diet?: string; maxTotal?: number } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    setSessionId(localStorage.getItem(SESSION_KEY));
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  function patchLast(fn: (m: Msg) => Msg) {
    setMessages((ms) => (ms.length ? [...ms.slice(0, -1), fn(ms[ms.length - 1])] : ms));
  }

  function newChat() {
    localStorage.removeItem(SESSION_KEY);
    setSessionId(null);
    setMessages([]);
    setConstraints(null);
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setBusy(true);
    setMessages((ms) => [
      ...ms,
      { id: nextId.current++, role: "user", text: message, tools: [], cards: [] },
      { id: nextId.current++, role: "assistant", text: "", tools: [], cards: [], streaming: true },
    ]);
    try {
      const res = await fetch("/api/genie/turn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, session_id: sessionId }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error?.message ?? `Request failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) handle(JSON.parse(line));
      }
    } catch (err) {
      patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "error", message: (err as Error).message }] }));
    } finally {
      patchLast((m) => ({ ...m, streaming: false }));
      setBusy(false);
    }
  }

  function handle(e: Json) {
    switch (e.type) {
      case "session":
        setSessionId(String(e.session_id));
        localStorage.setItem(SESSION_KEY, String(e.session_id));
        break;
      case "constraints":
        setConstraints(e.constraints as typeof constraints);
        break;
      case "text":
        patchLast((m) => ({ ...m, text: m.text + String(e.delta) }));
        break;
      case "tool":
        patchLast((m) => ({ ...m, tools: [...m.tools, { id: String(e.id), name: String(e.name), args: e.args as Json, by: e.by as "llm" | "code" }] }));
        break;
      case "tool_result":
        patchLast((m) => ({
          ...m,
          tools: m.tools.map((t) =>
            t.id === e.id ? { ...t, ok: Boolean(e.ok), code: e.code as string | undefined, ms: Number(e.ms), result: e.result as Json } : t,
          ),
        }));
        break;
      case "cart":
        setCart(e.cart as Json);
        break;
      case "confirm":
        patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "confirm", preview: e.preview as Json, reconfirm: Boolean(e.reconfirm) }] }));
        break;
      case "clarify":
        patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "clarify", question: String(e.question), options: e.options as string[] }] }));
        break;
      case "order":
        setCart(null);
        patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "order", order: e.order as Json }] }));
        break;
      case "error":
        // LLM_UNAVAILABLE is an internal fallback notice; NO_MODEL is already the reply text.
        if (e.code !== "LLM_UNAVAILABLE" && e.code !== "NO_MODEL") patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "error", message: String(e.message) }] }));
        break;
      case "done":
        // The final reply may include code-added notes the stream didn't carry.
        patchLast((m) => ({ ...m, text: String(e.reply) }));
        break;
    }
  }

  const lastId = messages.at(-1)?.id;

  return (
    <div className="mx-auto grid w-full max-w-5xl flex-1 gap-4 px-4 py-4 lg:grid-cols-[1fr_300px]">
      <section className="flex min-h-[70vh] flex-col rounded-xl border border-zinc-200 bg-white">
        <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2 text-sm text-zinc-500">
          <span>Hi {me.user.name.split(" ")[0]}, what are you craving?</span>
          <button onClick={newChat} className="text-orange-700 hover:underline" disabled={busy}>
            New chat
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
          {messages.length === 0 && (
            <div className="mt-10 text-center">
              <p className="text-zinc-600">Tell Genie what you want. It only orders after you say yes.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-sm text-orange-800 hover:bg-orange-100">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
              {m.role === "user" ? (
                <p className="max-w-[80%] rounded-2xl rounded-br-sm bg-orange-600 px-4 py-2 text-white">{m.text}</p>
              ) : (
                <div className="max-w-[90%] space-y-2">
                  {m.tools.length > 0 && (
                    <div className="space-y-1">
                      {m.tools.map((t) => (
                        <ToolTrace key={t.id} t={t} />
                      ))}
                    </div>
                  )}
                  {(m.text || m.streaming) && (
                    <p className="whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-zinc-100 px-4 py-2 text-zinc-900">
                      {m.text || <span className="text-zinc-400">Thinking…</span>}
                    </p>
                  )}
                  {m.cards.map((c, i) => (
                    <CardView key={i} card={c} active={m.id === lastId && !busy} onSend={send} />
                  ))}
                </div>
              )}
            </div>
          ))}
          <div ref={bottom} />
        </div>
        <form
          className="flex gap-2 border-t border-zinc-100 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="e.g. something spicy under ₹300, no peanuts"
            className="flex-1 rounded-lg border border-zinc-300 px-3 py-2 focus:border-orange-500 focus:outline-none"
            aria-label="Message Genie"
            maxLength={1000}
          />
          <button disabled={busy || !input.trim()} className="rounded-lg bg-orange-600 px-4 py-2 font-medium text-white hover:bg-orange-700 disabled:opacity-50">
            Send
          </button>
        </form>
      </section>

      <aside className="space-y-4">
        <CartPanel cart={cart} />
        <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm">
          <h2 className="font-semibold text-zinc-900">Always enforced</h2>
          <p className="mt-1 text-zinc-600">
            Diet: <b>{constraints?.diet && constraints.diet !== me.profile.diet ? `${constraints.diet} (this chat)` : me.profile.diet}</b>
          </p>
          <p className="text-zinc-600">
            Allergies:{" "}
            <b>{[...new Set([...me.profile.allergens, ...(constraints?.allergens ?? [])])].join(", ") || "none"}</b>
          </p>
          {constraints?.maxTotal ? <p className="text-zinc-600">Max total: <b>₹{constraints.maxTotal}</b></p> : null}
          <p className="mt-1 text-zinc-500">Delivering to {me.profile.address_line}, {me.profile.city}.</p>
        </div>
      </aside>
    </div>
  );
}

function ToolTrace({ t }: { t: ToolChip }) {
  const args = Object.entries(t.args ?? {})
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
  const status = t.ok === undefined ? "…" : t.ok ? summarize(t) : t.code;
  return (
    <details className="rounded-md border border-zinc-200 bg-zinc-50 text-xs text-zinc-600">
      <summary className="cursor-pointer px-2 py-1 font-mono">
        <span className={t.ok === false ? "text-red-700" : ""}>
          🔧 {t.name}({args}) → {status}
          {t.ms !== undefined ? ` · ${t.ms} ms` : ""}
        </span>
        {t.by === "code" && <span className="ml-2 rounded bg-zinc-200 px-1">by app</span>}
      </summary>
      <pre className="max-h-60 overflow-auto px-2 pb-2">{JSON.stringify(t.result ?? {}, null, 2)}</pre>
    </details>
  );
}

function summarize(t: ToolChip): string {
  const r = t.result ?? {};
  if (t.name === "search_restaurants") return `${(r.restaurants as unknown[] | undefined)?.length ?? 0} results`;
  if (t.name === "get_menu") return `${(r.dishes as unknown[] | undefined)?.length ?? 0} dishes`;
  if (t.name === "preview_order") return `₹${r.total}`;
  if (t.name === "place_order") return `${r.order_id}`;
  return "ok";
}

function CardView({ card, active, onSend }: { card: Card; active: boolean; onSend: (t: string) => void }) {
  if (card.kind === "error") return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{card.message}</p>;
  if (card.kind === "clarify")
    return (
      <div className="flex flex-wrap gap-2">
        {card.options.map((o) => (
          <button key={o} disabled={!active} onClick={() => onSend(o)} className="rounded-full border border-orange-300 px-3 py-1 text-sm text-orange-800 hover:bg-orange-50 disabled:opacity-50">
            {o}
          </button>
        ))}
      </div>
    );
  if (card.kind === "order") {
    const o = card.order;
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900">
        <p className="font-semibold">Order placed · {String(o.order_id)}</p>
        <p>
          ₹{String(o.total)} · arriving in about {String(o.eta_minutes)} min · status {String(o.status ?? "PLACED")}
        </p>
        <button disabled={!active} onClick={() => onSend("Where is my order?")} className="mt-2 rounded-md border border-green-300 px-2 py-1 hover:bg-green-100 disabled:opacity-50">
          Track it
        </button>{" "}
        <a href={`/orders/${String(o.order_id)}`} className="mt-2 inline-block rounded-md border border-green-300 px-2 py-1 hover:bg-green-100">
          Live status
        </a>
      </div>
    );
  }
  const p = card.preview;
  const items = (p.items as Line[] | undefined) ?? [];
  const restaurant = (p.restaurant as { name?: string } | undefined)?.name;
  const warnings = (p.warnings as string[] | undefined) ?? [];
  return (
    <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm">
      <p className="font-semibold text-zinc-900">{card.reconfirm ? "Above ₹2,000: please confirm again" : "Confirm your order"}</p>
      {restaurant && <p className="text-zinc-700">{restaurant}</p>}
      {items.length > 0 && (
        <ul className="mt-1 text-zinc-700">
          {items.map((i) => (
            <li key={i.dish_id}>
              {i.quantity} × {i.name} {i.line_total !== undefined && <span className="text-zinc-500">₹{i.line_total}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 font-medium text-zinc-900">
        Total ₹{String(p.total)}
        {p.eta_minutes !== undefined && <span className="font-normal text-zinc-600"> · about {String(p.eta_minutes)} min</span>}
      </p>
      {p.delivery_address !== undefined && <p className="text-zinc-600">To {String(p.delivery_address)}</p>}
      {warnings.map((w) => (
        <p key={w} className="text-amber-800">⚠ {w}</p>
      ))}
      <div className="mt-2 flex gap-2">
        <button disabled={!active} onClick={() => onSend("Yes, place it")} className="rounded-md bg-orange-600 px-3 py-1.5 font-medium text-white hover:bg-orange-700 disabled:opacity-50">
          Yes, place it
        </button>
        <button disabled={!active} onClick={() => onSend("No")} className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 hover:bg-zinc-50 disabled:opacity-50">
          Not now
        </button>
      </div>
    </div>
  );
}

function CartPanel({ cart }: { cart: Json | null }) {
  const items = (cart?.items as Line[] | undefined) ?? [];
  const restaurant = (cart?.restaurant as { name?: string } | null | undefined)?.name;
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm">
      <h2 className="font-semibold text-zinc-900">Cart</h2>
      {items.length === 0 ? (
        <p className="mt-1 text-zinc-500">Empty. It fills in as you chat.</p>
      ) : (
        <>
          <p className="text-zinc-600">{restaurant}</p>
          <ul className="mt-2 space-y-1">
            {items.map((i) => (
              <li key={i.dish_id} className="flex justify-between gap-2">
                <span>
                  {i.quantity} × {i.name}
                </span>
                {i.line_total !== undefined && <span className="text-zinc-600">₹{i.line_total}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 border-t border-zinc-100 pt-2 font-medium">Subtotal ₹{String(cart?.subtotal)}</p>
        </>
      )}
    </div>
  );
}
