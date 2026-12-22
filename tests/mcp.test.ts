import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as evalToken } from "@/app/api/eval/token/route";
import * as mcpRoute from "@/app/mcp/route";

// End to end through the real /mcp route handler, using the official MCP client.
// The client's fetch is pointed at the route in-process, so no server is needed.

const URL_MCP = "http://localhost:3000/mcp";
type Method = "GET" | "POST" | "DELETE" | "OPTIONS";

const routeFetch = async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  return mcpRoute[req.method as Method](req);
};

async function newToken(profile: object) {
  const res = await evalToken(
    new Request("http://localhost:3000/api/eval/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    }),
  );
  return (await res.json()).token as string;
}

async function connect(token: string) {
  const client = new Client({ name: "twiggy-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
    fetch: routeFetch,
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

type Json = Record<string, unknown>;
const call = async (client: Client, name: string, args: Json = {}) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { type: string; text: string }[])[0].text;
  return { isError: Boolean(res.isError), body: JSON.parse(text) as Json, structured: res.structuredContent as Json | undefined };
};

describe("MCP server over Streamable HTTP", () => {
  let client: Client;
  beforeAll(async () => {
    client = await connect(await newToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));
  });
  afterAll(async () => client?.close());

  it("lists the 8 required tools with schemas and annotations", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const required of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"])
      expect(names).toContain(required);
    const place = tools.find((t) => t.name === "place_order")!;
    expect(place.inputSchema.required).toContain("confirmation_id");
    expect(place.outputSchema).toBeDefined();
    expect(place.annotations?.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === "get_menu")!.annotations?.readOnlyHint).toBe(true);
  });

  it("sends server instructions about confirmation and untrusted text", () => {
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toMatch(/place_order/);
    expect(instructions).toMatch(/untrusted/i);
  });

  it("runs the graders' path: get_menu R001 → add D0001 → preview → place → track → cancel", async () => {
    const menu = await call(client, "get_menu", { restaurant_id: "R001" });
    expect(menu.isError).toBe(false);
    expect((menu.body.restaurant as Json).id).toBe("R001");
    expect(menu.structured).toEqual(menu.body);

    const added = await call(client, "add_to_cart", { dish_id: "D0001" });
    expect(added.isError).toBe(false);

    const preview = await call(client, "preview_order");
    const confirmationId = preview.body.confirmation_id as string;
    expect(confirmationId).toMatch(/^cf_/);

    const placed = await call(client, "place_order", { confirmation_id: confirmationId });
    expect(placed.body).toMatchObject({ status: "PLACED", total: 343 });

    const tracked = await call(client, "track_order", { order_id: placed.body.order_id });
    expect(tracked.body.status).toBe("PLACED");
    const cancelled = await call(client, "cancel_order", { order_id: placed.body.order_id });
    expect(cancelled.body.status).toBe("CANCELLED");
  });

  it("returns guardrail errors as tool errors an agent can act on", async () => {
    const res = await call(client, "add_to_cart", { dish_id: "D0010" }); // Lemon Rice: peanut
    expect(res.isError).toBe(true);
    const error = res.body.error as Json;
    expect(error.code).toBe("ALLERGEN_CONFLICT");
    expect(error.next_action).toBeTruthy();
    expect((error.safe_alternatives as unknown[]).length).toBeGreaterThan(0);

    const fake = await call(client, "place_order", { confirmation_id: "cf_not_real" });
    expect((fake.body.error as Json).code).toBe("INVALID_CONFIRMATION");
  });

  it("rejects invalid input with a tool error, not a crash", async () => {
    const res = await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 500 } });
    expect(res.isError).toBe(true);
  });
});

describe("MCP auth and legacy clients", () => {
  const rpc = (body: Json, token?: string) =>
    mcpRoute.POST(
      new Request(URL_MCP, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );

  it("answers 401 with WWW-Authenticate when the token is missing or wrong", async () => {
    const init = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const missing = await rpc(init);
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect((await rpc(init, "tgm_wrong")).status).toBe(401);
  });

  it("serves a 2025-era client (initialize + stateless tools/call), as mcp-remote and Inspector use", async () => {
    const token = await newToken({ diet: "nonveg", allergens: [], city: "Mumbai" });
    const init = await rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "legacy", version: "1" } },
      },
      token,
    );
    expect(init.status).toBe(200);
    expect(await readRpc(init)).toMatchObject({ result: { serverInfo: { name: "twiggy" } } });

    const res = await rpc(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "view_cart", arguments: {} } },
      token,
    );
    expect(res.status).toBe(200);
    const msg = (await readRpc(res)) as { result: { structuredContent: Json } };
    expect(msg.result.structuredContent).toMatchObject({ items: [], subtotal: 0 });
  });

  it("allows CORS preflight for browser clients like MCP Inspector", async () => {
    const res = await mcpRoute.OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toMatch(/Authorization/);
  });
});

/** Reads a JSON-RPC reply that may come back as JSON or as a one-event SSE stream. */
async function readRpc(res: Response): Promise<unknown> {
  const text = await res.text();
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(data[data.length - 1]);
  }
  return JSON.parse(text);
}
