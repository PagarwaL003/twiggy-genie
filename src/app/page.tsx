"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { GenieChat, type Me } from "@/components/GenieChat";

// Home: the Genie chat when logged in, otherwise a short landing page.
export default function Home() {
  const [me, setMe] = useState<Me | null | "anonymous">(null);

  useEffect(() => {
    fetch("/api/me")
      .then(async (res) => setMe(res.ok ? ((await res.json()) as Me) : "anonymous"))
      .catch(() => setMe("anonymous"));
  }, []);

  if (me === null) return <main className="mx-auto max-w-3xl px-4 py-16 text-zinc-500">Loading…</main>;
  if (me !== "anonymous") return <GenieChat me={me} />;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-16">
      <p className="text-sm font-medium uppercase tracking-wide text-orange-600">Twiggy · 6 cities · 120 restaurants</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight text-zinc-900">Order food by just saying what you want.</h1>
      <p className="mt-4 max-w-xl text-lg text-zinc-600">
        “Something spicy under ₹300, no peanuts, I’m vegetarian.” Genie finds it, shows you the cart, and only orders
        when you say yes. Your diet and allergies are enforced on every order, whichever assistant you use.
      </p>
      <div className="mt-8 flex gap-3">
        <Link href="/signup" className="rounded-lg bg-orange-600 px-5 py-2.5 font-medium text-white hover:bg-orange-700">
          Create an account
        </Link>
        <Link href="/login" className="rounded-lg border border-zinc-300 bg-white px-5 py-2.5 font-medium text-zinc-800 hover:bg-zinc-50">
          Log in
        </Link>
      </div>
    </main>
  );
}
