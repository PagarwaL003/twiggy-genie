"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ProfileFields, type ProfileValues } from "@/components/ProfileFields";

type Me = { user: { name: string; email: string }; profile: ProfileValues & { lat: number; lng: number } };

export default function ProfilePage() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [form, setForm] = useState<ProfileValues | null>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/me").then(async (res) => {
      if (res.status === 401) return router.replace("/login");
      const data: Me = await res.json();
      setMe(data);
      setForm(data.profile);
    });
  }, [router]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setStatus(null);
    const res = await fetch("/api/me/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, address_line: form.address_line || undefined }),
    });
    setBusy(false);
    const data = await res.json();
    if (res.ok) {
      setMe(data);
      setForm(data.profile);
      setStatus({ kind: "ok", text: "Saved." });
    } else setStatus({ kind: "error", text: data.error?.message ?? "Could not save." });
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  if (!me || !form) return <main className="mx-auto max-w-md px-4 py-10 text-zinc-500">Loading…</main>;

  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">Hi, {me.user.name}</h1>
          <p className="text-sm text-zinc-600">{me.user.email}</p>
        </div>
        <button onClick={logout} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-50">
          Log out
        </button>
      </div>

      <form onSubmit={save} className="mt-6 space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
        <ProfileFields value={form} onChange={setForm} />
        {status && (
          <p className={`rounded-lg px-3 py-2 text-sm ${status.kind === "ok" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
            {status.text}
          </p>
        )}
        <button disabled={busy} className="w-full rounded-lg bg-orange-600 px-4 py-2.5 font-medium text-white hover:bg-orange-700 disabled:opacity-60">
          {busy ? "Saving…" : "Save profile"}
        </button>
      </form>
    </main>
  );
}
