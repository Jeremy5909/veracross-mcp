// Cloudflare Worker: the Veracross MCP connector for claude.ai (and the Claude phone app).
//
//   POST /mcp/<MCP_TOKEN>   MCP over Streamable HTTP (paste this URL into claude.ai)
//   GET|POST /session       check / replace the saved sign-in (Authorization: Bearer <MCP_TOKEN>)
//   GET /dl/<id>            one-hour PDF download links created by download_report
//   GET /healthz            liveness
// A cron trigger pings the portal every 20 minutes so the sign-in doesn't idle out.

import { env } from "cloudflare:workers";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "../../src/tools.js";
import { useStore, setSession, hasSession, flush } from "../../src/session.js";
import * as vc from "../../src/veracross.js";

const SESSION_KEY = "session";
const DL_TTL_SECONDS = 60 * 60;

// The saved sign-in lives in KV. Reload it on every request so an upload from one
// isolate is seen by the others; cookie refreshes are written back with flush().
function attachStore() {
	useStore(
		{
			load: () => env.SESSION.get(SESSION_KEY, "json"),
			save: (state: unknown) => env.SESSION.put(SESSION_KEY, JSON.stringify(state)),
		},
		{ autosave: false },
	);
}

function safeEqual(a: string, b: string): boolean {
	if (!a || !b || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function randomId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export default {
	async fetch(request, _env, ctx): Promise<Response> {
		const url = new URL(request.url);
		const parts = url.pathname.split("/").filter(Boolean);

		if (url.pathname === "/healthz") return json(200, { ok: true });

		// Download links are unguessable and expire; the phone opens them directly.
		if (parts[0] === "dl" && parts[1] && request.method === "GET") {
			const { value, metadata } = await env.SESSION.getWithMetadata<{ filename: string }>(
				`dl:${parts[1]}`,
				"arrayBuffer",
			);
			if (!value) return json(404, { error: "Link expired. Ask Claude for a new one." });
			const filename = (metadata?.filename || "report.pdf").replace(/"/g, "");
			return new Response(value, {
				headers: {
					"content-type": "application/pdf",
					"content-disposition": `inline; filename="${filename}"`,
					"cache-control": "no-store",
				},
			});
		}

		const token = env.MCP_TOKEN;
		if (!token || token.length < 24) return json(500, { error: "MCP_TOKEN secret is not set." });
		const bearer = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
		const pathToken = parts[0] === "mcp" ? parts[1] || "" : "";
		if (!safeEqual(pathToken || bearer, token)) return json(401, { error: "Unauthorized" });

		attachStore();

		if (parts[0] === "session") {
			if (request.method === "GET") {
				const response = json(200, { has_session: await hasSession(), signed_in: await vc.keepAlive() });
				ctx.waitUntil(flush());
				return response;
			}
			if (request.method !== "POST") return json(405, { error: "Method not allowed" });
			try {
				await setSession(await request.json());
			} catch (e) {
				return json(400, { error: (e as Error).message });
			}
			const ok = await vc.keepAlive();
			ctx.waitUntil(flush());
			return json(ok ? 200 : 400, { signed_in: ok });
		}

		if (parts[0] === "mcp") {
			const origin = url.origin;
			const server = buildServer({
				remote: true,
				makeDownloadLink: async (buf: Uint8Array, filename: string) => {
					const id = randomId();
					await env.SESSION.put(`dl:${id}`, buf, { expirationTtl: DL_TTL_SECONDS, metadata: { filename } });
					return `${origin}/dl/${id}`;
				},
			});
			const transport = new WebStandardStreamableHTTPServerTransport({
				sessionIdGenerator: undefined,
				enableJsonResponse: true,
			});
			await server.connect(transport);
			const response = await transport.handleRequest(request);
			ctx.waitUntil(flush());
			return response;
		}

		return json(404, { error: "Not found" });
	},

	async scheduled(_controller, _env, ctx): Promise<void> {
		attachStore();
		if (!(await hasSession())) return;
		const ok = await vc.keepAlive();
		if (!ok) console.warn("Veracross session expired; run `npm run login -- --push` on your Mac.");
		ctx.waitUntil(flush());
	},
} satisfies ExportedHandler<Env>;
