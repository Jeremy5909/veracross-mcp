import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

it("serves the health check", async () => {
	const response = await exports.default.fetch("https://example.com/healthz");
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ ok: true });
});

it("rejects MCP requests without the secret", async () => {
	const response = await exports.default.fetch("https://example.com/mcp/wrong-token", { method: "POST" });
	expect([401, 500]).toContain(response.status);
});
