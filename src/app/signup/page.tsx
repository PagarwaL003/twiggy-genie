"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EMPTY_PROFILE, inputClass, ProfileFields, type ProfileValues } from "@/components/ProfileFields";

export default function SignupPage() {
  const router = useRouter();
  const [account, setAccount] = useState({ name: "", email: "", password: "" });
  const [profile, setProfile] = useState<ProfileValues>(EMPTY_PROFILE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...account, ...profile, address_line: profile.address_line || undefined }),
    });
    setBusy(false);
    if (res.ok) router.push("/profile");
    else setError((await res.json()).error?.message ?? "Sign-up failed.");
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <h1 className="text-2xl font-semibold text-zinc-900">Create your Twiggy account</h1>
      <p className="mt-1 text-sm text-zinc-600">Your diet and allergies are checked on every order, by every assistant.</p>

      <form onSubmit={submit} className="mt-6 space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <label className="block text-sm font-medium text-zinc-700">
          Name
          <input className={inputClass} required value={account.name} onChange={(e) => setAccount({ ...account, name: e.target.value })} />
        </label>
        <label className="block text-sm font-medium text-zinc-700">
          Email
          <input className={inputClass} type="email" required autoComplete="email" value={account.email} onChange={(e) => setAccount({ ...account, email: e.target.value })} />
        </label>
        <label className="block text-sm font-medium text-zinc-700">
          Password (8+ characters)
          <input className={inputClass} type="password" required minLength={8} autoComplete="new-password" value={account.password} onChange={(e) => setAccount({ ...account, password: e.target.value })} />
        </label>

        <hr className="border-zinc-200" />
        <ProfileFields value={profile} onChange={setProfile} />

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button disabled={busy} className="w-full rounded-lg bg-orange-600 px-4 py-2.5 font-medium text-white hover:bg-orange-700 disabled:opacity-60">
          {busy ? "Creating account…" : "Sign up"}
        </button>
        <p className="text-center text-sm text-zinc-600">
          Already have an account? <Link className="font-medium text-orange-700 hover:underline" href="/login">Log in</Link>
        </p>
      </form>
    </main>
  );
}
