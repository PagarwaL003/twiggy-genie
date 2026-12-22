"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

// Connect any MCP client (Claude Desktop, Cursor, MCP Inspector) to your Twiggy account.
type TokenRow = { id: string; label: string | null; created_at: string; expires_at: string; last_used_at: string | null; revoked: boolean };

export default function ConnectPage() {
  const router = useRouter();
  // Real origin in the browser; the deployed URL while prerendering.
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "https://twiggy-genie-gilt.vercel.app",
  );
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [label, setLabel] = useState("Claude Desktop");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bumped after create/revoke so the effect below reloads the list.
  const [version, setVersion] = useState(0);
  const load = () => setVersion((v) => v + 1);

  useEffect(() => {
    fetch("/api/me/tokens").then(async (res) => {
      if (res.status === 401) return router.replace("/login");
      const data = await res.json();
      if (res.ok) setTokens(data.tokens);
      else setError(data.error?.message ?? "Could not load tokens.");
    });
  }, [router, version]);

  async function create() {
    setError(null);
    const res = await fetch("/api/me/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error?.message ?? "Could not create a token.");
    setFresh(data.token);
    load();
  }

  async function revoke(id: string) {
    await fetch(`/api/me/tokens?id=${id}`, { method: "DELETE" });
    load();
  }

  const url = `${origin}/mcp`;
  const token = fresh ?? "<your token>";
  const desktop = JSON.stringify(
    { mcpServers: { twiggy: { command: "npx", args: ["mcp-remote", url, "--header", `Authorization: Bearer ${token}`] } } },
    null,
    2,
  );
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900">Connect an AI assistant</h1>
        <p className="mt-1 text-zinc-600">
          Order from Claude Desktop, Cursor or any MCP client. Your diet and allergies are enforced by the server, whichever
          assistant you use, and orders still need your confirmation.
        </p>
      </div>

      <section className="rounded-xl border border-zinc-200 bg-white p-4">
        <h2 className="font-semibold text-zinc-900">1. Create a token</h2>
        <div className="mt-2 flex gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="flex-1 rounded-lg border border-zinc-300 px-3 py-2"
            aria-label="Token label"
            maxLength={60}
          />
          <button onClick={create} className="rounded-lg bg-orange-600 px-4 py-2 font-medium text-white hover:bg-orange-700">
            Create token
          </button>
        </div>
        {fresh && (
          <div className="mt-3 rounded-lg bg-green-50 p-3 text-sm text-green-900">
            <p className="font-medium">Copy it now: it won&apos;t be shown again.</p>
            <Copyable text={fresh} />
          </div>
        )}
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      </section>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4">
        <h2 className="font-semibold text-zinc-900">2. Add Twiggy to your client</h2>
        <p className="text-sm text-zinc-600">
          Server URL: <code className="rounded bg-zinc-100 px-1">{url}</code> (Streamable HTTP, header{" "}
          <code className="rounded bg-zinc-100 px-1">Authorization: Bearer &lt;token&gt;</code>)
        </p>
        <div>
          <h3 className="text-sm font-medium text-zinc-800">Claude Desktop (claude_desktop_config.json)</h3>
          <Copyable text={desktop} block />
        </div>
        <div>
          <h3 className="text-sm font-medium text-zinc-800">Cursor (.cursor/mcp.json)</h3>
          <Copyable text={cursor} block />
        </div>
        <div>
          <h3 className="text-sm font-medium text-zinc-800">MCP Inspector</h3>
          <Copyable text="npx @modelcontextprotocol/inspector" />
          <p className="text-sm text-zinc-600">Choose Streamable HTTP, paste the URL above and add the Authorization header.</p>
        </div>
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white p-4">
        <h2 className="font-semibold text-zinc-900">Your tokens</h2>
        {tokens === null ? (
          <p className="mt-2 text-sm text-zinc-500">Loading…</p>
        ) : tokens.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">None yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-zinc-100 text-sm">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <b>{t.label ?? "MCP client"}</b>{" "}
                  <span className="text-zinc-500">
                    created {new Date(t.created_at).toLocaleDateString()} ·{" "}
                    {t.revoked ? "revoked" : `expires ${new Date(t.expires_at).toLocaleDateString()}`}
                    {t.last_used_at ? ` · last used ${new Date(t.last_used_at).toLocaleString()}` : ""}
                  </span>
                </span>
                {!t.revoked && (
                  <button onClick={() => revoke(t.id)} className="text-red-700 hover:underline">
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function Copyable({ text, block }: { text: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative mt-1">
      <pre className={`overflow-x-auto rounded-lg bg-zinc-900 p-3 pr-16 text-xs text-zinc-100 ${block ? "" : "whitespace-pre-wrap break-all"}`}>{text}</pre>
      <button
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="absolute right-2 top-2 rounded bg-zinc-700 px-2 py-0.5 text-xs text-white hover:bg-zinc-600"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
