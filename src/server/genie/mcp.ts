/**
 * Genie's connection to the Twiggy MCP server.
 *
 * Genie uses the SAME MCP tools as Claude Desktop, Cursor or the graders' agent:
 * an official MCP client talks to the same server code. The only difference is
 * the transport: instead of a network round trip to /mcp, the client's fetch is
 * handed straight to an in-process MCP handler, already authenticated as the
 * signed-in user. Tool calls are logged with source "genie".
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Db } from "@/server/db/client";
import type { Shopper } from "@/server/domain/catalog";
import { buildMcpServer } from "@/server/mcp/server";

export type ToolInfo = { name: string; description?: string; inputSchema: Record<string, unknown> };
export type ToolOutcome = { ok: boolean; code?: string; body: Record<string, unknown> };

export type GenieMcp = {
  tools: ToolInfo[];
  call(name: string, args: Record<string, unknown>): Promise<ToolOutcome>;
  close(): Promise<void>;
};

export async function connectGenieMcp(db: Db, shopper: Shopper): Promise<GenieMcp> {
  const handler = createMcpHandler(async () => buildMcpServer(db, shopper, "genie"));
  const authInfo = { token: "genie-in-process", clientId: shopper.userId, scopes: [], extra: { shopper } };
  const transport = new StreamableHTTPClientTransport(new URL("http://genie.internal/mcp"), {
    fetch: (input: string | URL | Request, init?: RequestInit) => handler.fetch(new Request(input, init), { authInfo }),
  });
  const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
  await client.connect(transport);
  const { tools } = await client.listTools();

  return {
    tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema as Record<string, unknown> })),
    async call(name, args) {
      const res = await client.callTool({ name, arguments: args });
      const text = (res.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === "text")?.text;
      let body: Record<string, unknown> = {};
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        body = { message: text };
      }
      if (res.isError) {
        const err = (body.error ?? body) as { code?: string };
        return { ok: false, code: err.code ?? "TOOL_ERROR", body };
      }
      return { ok: true, body };
    },
    close: () => client.close(),
  };
}
