// One HTTPS server that plays every site and the model provider, told apart by host name.
// Chrome is started so that these are the only hosts that exist.
import { readFile } from "node:fs/promises";
import https from "node:https";
import path from "node:path";

import { makeCertificate } from "./certificate.js";

export const MODEL_HOST = "api.otari.ai";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json" };
// Only the public agent files and the notice may be read by other origins, as a host should
// be set up. Everything else relies on being same-origin.
const PUBLIC = /^\/(agent-manifest\.json|links\.json|agent-mcp\.json|service-notice\.json|[\w-]+\.network\.json|\.well-known\/.+)$/;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

export class TestWeb {
  /** @param sites Folder by host name. */
  constructor(sites) {
    this.sites = sites;
    this.model = null;
    this.requests = [];
    this.overrides = new Map();
  }

  async start() {
    const { cert, key, fingerprint } = makeCertificate();
    this.fingerprint = fingerprint;
    this.server = https.createServer({ cert, key }, (request, response) => {
      this.answer(request, response).catch((error) => response.destroy(error));
    });
    await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = this.server.address().port;
    return this;
  }

  stop() {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(resolve));
  }

  reset(model) {
    this.model = model;
    this.requests = [];
    this.overrides.clear();
  }

  /**
   * Serve something else at one address: text, (text) => text, or {status, headers, body}.
   * Functions given for the same address all apply, in order.
   */
  override(url, value) {
    const earlier = this.overrides.get(url);
    const both = typeof value === "function" && typeof earlier === "function";
    this.overrides.set(url, both ? (text) => value(earlier(text)) : value);
  }

  to(host) {
    return this.requests.filter((request) => request.host === host);
  }

  async answer(request, response) {
    const host = request.headers.host.replace(/:\d+$/, "");
    const pathname = decodeURIComponent(new URL(request.url, "https://x").pathname).replace(/\/$/, "/index.html");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    this.requests.push({ host, path: pathname, method: request.method, headers: request.headers, url: request.url, body });

    if (host === MODEL_HOST) {
      return this.answerAsModel(request, response, pathname, body);
    }
    let text = null;
    if (this.sites[host] && !pathname.includes("..")) {
      text = await readFile(path.join(this.sites[host], pathname), "utf8").catch(() => null);
    }
    const override = this.overrides.get(`https://${host}${pathname}`);
    if (typeof override === "object") {
      response.writeHead(override.status ?? 200, { ...CORS, ...override.headers });
      return response.end(override.body ?? "");
    }
    if (override !== undefined) {
      text = typeof override === "function" ? override(text) : override;
    }
    response.writeHead(text === null ? 404 : 200, {
      "content-type": TYPES[path.extname(pathname)] ?? "text/plain",
      "cache-control": "no-store",
      ...(PUBLIC.test(pathname) ? { "access-control-allow-origin": "*" } : {}),
    });
    response.end(text ?? "Not found");
  }

  answerAsModel(request, response, pathname, body) {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS);
      return response.end();
    }
    if (!pathname.endsWith("/chat/completions")) {
      response.writeHead(200, { ...CORS, "content-type": "application/json" });
      return response.end(JSON.stringify({ data: [{ id: "alibaba/qwen3.8-flash" }] }));
    }
    const { calls, text } = this.model.reply(JSON.parse(body));
    const delta = calls
      ? {
          role: "assistant",
          tool_calls: calls.map(([name, args], index) => ({
            index, id: `call_${this.requests.length}_${index}`, type: "function",
            function: { name, arguments: JSON.stringify(args) },
          })),
        }
      : { role: "assistant", content: text };
    const event = (choice) => `data: ${JSON.stringify({ id: "test", object: "chat.completion.chunk", created: 1, model: "test", choices: [{ index: 0, ...choice }] })}\n\n`;
    response.writeHead(200, { ...CORS, "content-type": "text/event-stream" });
    response.end(`${event({ delta, finish_reason: null })}${event({ delta: {}, finish_reason: calls ? "tool_calls" : "stop" })}data: [DONE]\n\n`);
  }
}
