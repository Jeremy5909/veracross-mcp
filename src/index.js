#!/usr/bin/env node
// Veracross MCP server.
//   node src/index.js                 stdio (Claude Code / Claude Desktop on this Mac)
//   node src/index.js --http          HTTP connector (hosted; see README)
//   node src/index.js --login         sign in on this Mac
//   node src/index.js --login --push  sign in, then send the session to the hosted connector
process.env.TZ ||= process.env.VERACROSS_TZ || "America/Phoenix"; // "today"/"tomorrow" in school time

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./tools.js";

const args = process.argv.slice(2);

if (args.includes("--login")) {
  const { runLoginCli } = await import("./push.js");
  await runLoginCli({ push: args.includes("--push") });
  process.exit(0);
} else if (args.includes("--http")) {
  const { startHttp } = await import("./http.js");
  await startHttp();
} else {
  const login = async () => {
    const [{ interactiveLogin }, { setSession }] = await Promise.all([import("./login.js"), import("./session.js")]);
    await setSession(await interactiveLogin());
  };
  const server = buildServer({ login });
  process.stdin.on("close", () => process.exit(0));
  await server.connect(new StdioServerTransport());
}
