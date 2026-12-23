"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

// Live order tracking: follows /api/orders/{id}/events (Server-Sent Events).
type Step = { status: string; at: string; reached: boolean };
type Order = {
  order_id: string;
  status: string;
  items: { dish_id: string; name: string; quantity: number; line_total?: number }[];
  total: number;
  delivery_address: string;
  placed_at: string;
  estimated_delivery_at: string;
  minutes_remaining: number;
  timeline: Step[];
  can_cancel: boolean;
  cancel_reason?: string | null;
};

const LABEL: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "Being prepared",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export default function OrderView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const source = new EventSource(`/api/orders/${encodeURIComponent(id)}/events`);
    source.addEventListener("status", (e) => {
      setOrder(JSON.parse((e as MessageEvent).data));
      setLive(true);
    });
    source.addEventListener("end", () => {
      source.close();
      setLive(false);
    });
    source.onerror = async () => {
      // A closed connection reconnects by itself; only give up on auth or not-found errors.
      const res = await fetch(`/api/orders/${encodeURIComponent(id)}`);
      if (res.status === 401) {
        source.close();
        router.replace("/login");
      } else if (!res.ok) {
        source.close();
        setError((await res.json()).error?.message ?? "Order not found.");
      } else setOrder(await res.json());
    };
    return () => source.close();
  }, [id, router]);

  async function cancel() {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: "Cancelled from the order page" }),
    });
    const data = await res.json();
    if (res.ok) setOrder(data);
    else setError(data.error?.message ?? "Could not cancel.");
  }

  if (error)
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        <p className="text-red-700">{error}</p>
        <Link href="/orders" className="text-orange-700 hover:underline">
          Your orders
        </Link>
      </main>
    );
  if (!order) return <main className="mx-auto max-w-xl px-4 py-10 text-zinc-500">Loading…</main>;

  const cancelled = order.status === "CANCELLED";
  return (
    <main className="mx-auto w-full max-w-xl space-y-4 px-4 py-8">
      <div>
        <p className="text-sm text-zinc-500">
          Order {order.order_id} {live && <span className="ml-1 rounded bg-green-100 px-1.5 text-green-800">live</span>}
        </p>
        <h1 className="text-2xl font-semibold text-zinc-900">{LABEL[order.status] ?? order.status}</h1>
        {!cancelled && order.status !== "DELIVERED" && (
          <p className="text-zinc-600">
            Arriving in about {order.minutes_remaining} min ({new Date(order.estimated_delivery_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})
          </p>
        )}
        {cancelled && order.cancel_reason && <p className="text-zinc-600">{order.cancel_reason}</p>}
      </div>

      <ol className="rounded-xl border border-zinc-200 bg-white p-4">
        {order.timeline.map((s) => (
          <li key={s.status} className="flex items-center gap-3 py-1.5">
            <span className={`h-3 w-3 rounded-full ${s.reached ? "bg-orange-600" : "bg-zinc-200"}`} aria-hidden />
            <span className={s.reached ? "text-zinc-900" : "text-zinc-400"}>{LABEL[s.status]}</span>
            <span className="ml-auto text-sm text-zinc-500">
              {new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </span>
          </li>
        ))}
      </ol>

      <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm">
        <ul className="space-y-1">
          {order.items.map((i) => (
            <li key={i.dish_id} className="flex justify-between">
              <span>
                {i.quantity} × {i.name}
              </span>
              {i.line_total !== undefined && <span>₹{i.line_total}</span>}
            </li>
          ))}
        </ul>
        <p className="mt-2 border-t border-zinc-100 pt-2 font-medium">Total ₹{order.total}</p>
        <p className="text-zinc-600">To {order.delivery_address}</p>
      </div>

      <div className="flex gap-3">
        {order.can_cancel && (
          <button onClick={cancel} className="rounded-lg border border-red-300 px-4 py-2 text-red-700 hover:bg-red-50">
            Cancel order
          </button>
        )}
        <Link href="/orders" className="rounded-lg border border-zinc-300 px-4 py-2 text-zinc-800 hover:bg-zinc-50">
          All orders
        </Link>
        <Link href="/" className="rounded-lg border border-zinc-300 px-4 py-2 text-zinc-800 hover:bg-zinc-50">
          Back to Genie
        </Link>
      </div>
    </main>
  );
}
