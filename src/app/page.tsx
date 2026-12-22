import Link from "next/link";

// Home page. The Genie chat (streaming replies, visible tool calls, live cart)
// replaces this placeholder once the commerce API and MCP server are in.
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-16">
      <p className="text-sm font-medium uppercase tracking-wide text-orange-600">Twiggy · 6 cities · 120 restaurants</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight text-zinc-900">
        Order food by just saying what you want.
      </h1>
      <p className="mt-4 max-w-xl text-lg text-zinc-600">
        “Something spicy under ₹300 in 30 minutes, no peanuts, I’m vegetarian.” Genie finds it, shows you the cart,
        and only orders when you say yes. Your diet and allergies are enforced on every order, whichever assistant
        you use.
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
