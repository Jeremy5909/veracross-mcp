import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "veracross-mcp",
		compatibilityDate: "2026-12-16",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			// Saved Veracross sign-in and one-hour PDF download links.
			SESSION: bindings.kv(),
			// Secret in the connector URL; set with `cf workers secrets update`.
			MCP_TOKEN: bindings.secret(),
		},
		triggers: [triggers.scheduled({ schedule: "*/20 * * * *" })],
	},
});
