// Hosted mode: MCP over Streamable HTTP, for claude.ai custom connectors (works on the phone app).
//
// Security: every route except /healthz needs the secret token, either in the path
// (/mcp/<token>, which is what you paste into claude.ai) or as "Authorization: Bearer <token>".
// Anyone with the connector URL can read your portal data, so keep it private.

import http from "node:http";
import crypto from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./tools.js";
import { setSession, hasSession } from "./session.js";
import * as vc from "./veracross.js";

const TOKEN = process.env.VERACROSS_MCP_TOKEN || "";
const PORT = Number(process.env.PORT || 8787);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const KEEPALIVE_MIN = Number(process.env.VERACROSS_KEEPALIVE_MIN || 20);

const safeEqual = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Short-lived download links for PDFs (in memory, 1 hour).
const downloads = new Map();
function makeDownloadLink(buf, filename) {
  const id = crypto.randomBytes(24).toString("base64url");
  downloads.set(id, { buf, filename, exp: Date.now() + 60 * 60 * 1000 });
  return `${PUBLIC_URL}/dl/${id}`;
}
setInterval(() => {
  for (const [k, v] of downloads) if (v.exp < Date.now()) downloads.delete(k);
}, 10 * 60 * 1000).unref();

async function readBody(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("Body too large"), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

const send = (res, status, obj) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
};

export async function startHttp() {
  if (TOKEN.length < 24) {
    console.error("Set VERACROSS_MCP_TOKEN to a random secret of at least 24 characters (e.g. `openssl rand -hex 24`).");
    process.exit(1);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      const parts = url.pathname.split("/").filter(Boolean);

      if (url.pathname === "/healthz") return send(res, 200, { ok: true });

      // Download links are themselves unguessable and expire; no token needed (the phone opens them).
      if (parts[0] === "dl" && parts[1] && req.method === "GET") {
        const d = downloads.get(parts[1]);
        if (!d || d.exp < Date.now()) return send(res, 404, { error: "Link expired. Ask Claude for a new one." });
        res.writeHead(200, {
          "content-type": "application/pdf",
          "content-disposition": `inline; filename="${d.filename.replace(/"/g, "")}"`,
          "cache-control": "no-store",
        });
        return res.end(d.buf);
      }

      // Everything else needs the token.
      const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const pathToken = parts[0] === "mcp" ? parts[1] || "" : "";
      if (!safeEqual(pathToken || bearer, TOKEN)) return send(res, 401, { error: "Unauthorized" });

      // Session upload from `npm run login -- --push`.
      if (parts[0] === "session") {
        if (req.method === "GET") return send(res, 200, { has_session: await hasSession(), signed_in: await vc.keepAlive() });
        if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
        await setSession(await readBody(req));
        const ok = await vc.keepAlive();
        return send(res, ok ? 200 : 400, { signed_in: ok });
      }

      if (parts[0] === "mcp") {
        // Stateless: a fresh server + transport per request.
        const mcp = buildServer({ remote: true, makeDownloadLink });
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => {
          transport.close();
          mcp.close();
        });
        await mcp.connect(transport);
        const body = req.method === "POST" ? await readBody(req) : undefined;
        return await transport.handleRequest(req, res, body);
      }

      send(res, 404, { error: "Not found" });
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    }
  });

  server.listen(PORT, () => {
    console.log(`Veracross MCP listening on :${PORT}`);
    console.log(`Connector URL: ${PUBLIC_URL}/mcp/<your token>`);
  });

  // Keep the Veracross session warm so it doesn't idle out.
  setInterval(async () => {
    if (!(await hasSession())) return;
    try {
      const ok = await vc.keepAlive();
      if (!ok) console.warn("Veracross session expired; run `npm run login -- --push` on your Mac.");
    } catch (e) {
      console.warn("keep-alive failed:", e.message);
    }
  }, KEEPALIVE_MIN * 60 * 1000).unref?.();
}
