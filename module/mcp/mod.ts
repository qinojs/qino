import { ApiError, Output, toTools, walk, isEmptyObject } from "@qino/qino";

import denoJson from "../../deno.json" with { type: "json" };

import type { Params, Ctx, Tool } from "@qino/qino";

/** MCP server (Streamable HTTP, stateless): the app's api tree as MCP tools. Needs Bearer auth
 *  (e.g. auth.api_keys); every call checks access/guard via invoke. */

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type Rpc = { jsonrpc?: string; id?: number | string | null; method?: string; params?: unknown };

class RpcErr extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Handle one MCP request; always signals the response via thrown `Output`. */
export async function mcpFetch(ctx: Ctx): Promise<never> {
  if (ctx.req.method !== "POST") throw new Output({ error: "Method Not Allowed" }, { status: 405, headers: { Allow: "POST" } });
  if (!ctx.statelessAuth) throw unauthorized(ctx);
  const msg = ctx.req.body as Rpc; // parsed in Req.create; null = no/invalid JSON body
  if (msg === null) throw new Output(rpcError(null, -32700, "Parse error"), { status: 400 });
  if (typeof msg !== "object" || Array.isArray(msg) || typeof msg.method !== "string")
    throw new Output(rpcError(null, -32600, "Invalid Request"), { status: 400 });
  if (msg.id == null) throw new Output(undefined, { status: 202 }); // notification, e.g. notifications/initialized
  throw new Output(await respond(msg, ctx));
}

/** 401 challenge. With `oauth_server` it points to the resource metadata, so clients without custom
 *  headers (browser connectors) find the authorization server. */
function unauthorized(ctx: Ctx) {
  const base = ctx.req.url.origin + ctx.req.appUrl.replace(/\/$/, "");
  const challenge = ctx.app.modules.linked("oauth_server")
    ? `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`
    : "Bearer";
  return new Output(rpcError(null, -32001, "Unauthorized: send an api key or OAuth access token as Bearer"), {
    status: 401,
    headers: { "WWW-Authenticate": challenge },
  });
}

async function respond(msg: Rpc, ctx: Ctx): Promise<unknown> {
  try {
    return { jsonrpc: "2.0", id: msg.id, result: await result(msg, ctx) };
  } catch (e) {
    if (e instanceof RpcErr) return rpcError(msg.id, e.code, e.message);
    console.error("[mcp]", e);
    const detail = ctx.app.dev && e instanceof Error ? e.message : "";
    return rpcError(msg.id, -32603, detail || "Internal error");
  }
}

async function result(msg: Rpc, ctx: Ctx): Promise<unknown> {
  const params = (msg.params ?? {}) as Params;
  switch (msg.method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      return {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "qino", version: denoJson.version },
      };
    }
    case "ping": return {};
    case "tools/list": return { tools: await listTools(ctx) };
    case "tools/call": return callTool(params, ctx);
  }
  throw new RpcErr(-32601, `Method not found: ${msg.method}`);
}

/** Same filter as cms.webmcp: `access` for the list, `guard` per call. Verbs requiring a step-up are
 *  left out (a Bearer token has no session). */
async function listTools(ctx: Ctx) {
  const meta = new Map(toTools(ctx.app.apiTree).map((t) => [t.name, t]));
  const items = await Promise.all(walk(ctx.app.apiTree).map(async (r) => {
    const t = r.verb.access && !r.verb.requireStepUp ? meta.get(r.name) : undefined;
    if (!t || !(await r.verb.access!(ctx))) return null;
    return { name: t.name, description: t.description, inputSchema: inputSchema(t) };
  }));
  return items.filter((t) => t !== null);
}

const inputSchema = (t: Tool) => isEmptyObject(t.parameters) ? { type: "object", properties: {} } : t.parameters;

async function callTool(params: Params, ctx: Ctx) {
  const name = String(params.name ?? "");
  const tool = toTools(ctx.app.apiTree).find((t) => t.name === name);
  if (!tool) throw new RpcErr(-32602, `Unknown tool: ${name}`);
  try {
    const result = await tool.execute(params.arguments ?? {}, ctx);
    return {
      content: [{ type: "text", text: result === undefined ? "ok" : JSON.stringify(result) }],
      ...(result !== null && typeof result === "object" && !Array.isArray(result) && { structuredContent: result }),
    };
  } catch (e) {
    if (e instanceof Output) return outputContent(e); // endpoints that answer with a raw response signal
    const detail = e instanceof ApiError ? e.message + (e.data !== undefined ? " " + JSON.stringify(e.data) : "")
      : ctx.app.dev && e instanceof Error ? e.message : "";
    if (!(e instanceof ApiError)) console.error("[mcp]", e);
    return { content: [{ type: "text", text: detail || "Internal error" }], isError: true };
  }
}

function outputContent(o: Output) {
  const text = typeof o.body === "string" ? o.body : "(non-text response)";
  return { content: [{ type: "text", text }], ...(o.status >= 400 && { isError: true }) };
}

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
