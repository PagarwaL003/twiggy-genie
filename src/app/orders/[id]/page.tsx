import { Suspense } from "react";
import OrderView from "./OrderView";

// The order id is only known at request time, so the client view streams in under Suspense.
export default function OrderPage() {
  return (
    <Suspense fallback={<p className="mx-auto max-w-xl px-4 py-8 text-zinc-500">Loading…</p>}>
      <OrderView />
    </Suspense>
  );
}
