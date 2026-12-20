// `npm run login` (local) and `npm run login -- --push` (also send the session to the hosted connector).
// The hosted URL and token are read from ~/.veracross-mcp/remote.json:
//   { "url": "https://your-host.example.com", "token": "<VERACROSS_MCP_TOKEN>" }

import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { interactiveLogin } from "./login.js";
import { setSession } from "./session.js";

const REMOTE_FILE = path.join(os.homedir(), ".veracross-mcp", "remote.json");

export async function runLoginCli({ push }) {
  let remote = null;
  if (push) {
    if (!fs.existsSync(REMOTE_FILE)) {
      console.error(`Missing ${REMOTE_FILE}. Create it with {"url": "https://...", "token": "..."} first.`);
      process.exit(1);
    }
    remote = JSON.parse(fs.readFileSync(REMOTE_FILE, "utf8"));
  }

  console.log("A Chrome window is opening. Sign in to Veracross there; it closes by itself when done.");
  const state = await interactiveLogin();
  await setSession(state);
  console.log("Signed in. Session saved to ~/.veracross-mcp/session.json.");

  if (remote) {
    const res = await fetch(`${remote.url.replace(/\/$/, "")}/session`, {
      method: "POST",
      headers: { authorization: `Bearer ${remote.token}`, "content-type": "application/json" },
      body: JSON.stringify(state),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.signed_in) {
      console.error(`Upload to the hosted connector failed: HTTP ${res.status} ${JSON.stringify(body)}`);
      process.exit(1);
    }
    console.log("Hosted connector updated; it's signed in.");
  }
}
