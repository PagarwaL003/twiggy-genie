"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type OrderRow = { order_id: string; status: string; total: number; placed_at: string; items: { name: string; quantity: number }[] };

export default function OrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);

  useEffect(() => {
    fetch("/api/orders?limit=20").then(async (res) => {
      if (res.status === 401) return router.replace("/login");
      setOrders((await res.json()).orders ?? []);
    });
  }, [router]);

  return (
    <main className="mx-auto w-full max-w-xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold text-zinc-900">Your orders</h1>
      {orders === null ? (
        <p className="text-zinc-500">Loading…</p>
      ) : orders.length === 0 ? (
        <p className="text-zinc-600">
          No orders yet.{" "}
          <Link href="/" className="text-orange-700 hover:underline">
            Ask Genie for something
          </Link>
          .
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white">
          {orders.map((o) => (
            <li key={o.order_id}>
              <Link href={`/orders/${o.order_id}`} className="flex items-center justify-between gap-3 p-4 hover:bg-zinc-50">
                <span>
                  <span className="block font-medium text-zinc-900">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</span>
                  <span className="text-sm text-zinc-500">
                    {new Date(o.placed_at).toLocaleString()} · ₹{o.total}
                  </span>
                </span>
                <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700">{o.status.replaceAll("_", " ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
