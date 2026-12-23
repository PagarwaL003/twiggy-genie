// Tiny HTTP client the evals share. Everything goes through the public API,
// exactly like an outside grader would call it.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
export type Res = { status: number; json: Json };
export type Profile = { diet: string; allergens: string[]; city: string; budget?: number };

export function client(base: string) {
  async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Res> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      return { status: res.status, json: text };
    }
  }

  /** A fresh eval user with this profile; returns its MCP bearer token. */
  async function newUser(profile: Profile): Promise<string> {
    const r = await call(null, "POST", "/api/eval/token", { budget: 500, ...profile });
    if (r.status !== 200 && r.status !== 201) throw new Error(`eval token failed: ${r.status} ${JSON.stringify(r.json)}`);
    return r.json.token;
  }

  return { call, newUser };
}

export type Client = ReturnType<typeof client>;
