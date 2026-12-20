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
			// Your school's code: the part of your portal link after "portals.veracross.com/".
			VERACROSS_SCHOOL: bindings.text("brophyprep"),
			// Your school's time zone, for "today"/"tomorrow" (Workers run on UTC).
			VERACROSS_TZ: bindings.text("America/Phoenix"),
		},
		triggers: [triggers.scheduled({ schedule: "*/20 * * * *" })],
	},
});
