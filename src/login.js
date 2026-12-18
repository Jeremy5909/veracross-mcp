// Sign-in helper. Runs on your Mac (needs Google Chrome); the server itself doesn't.
// Opens a NORMAL Chrome window (not automation-controlled, so Google SSO allows it)
// on its own profile, waits for you to sign in, and returns the session cookies.

import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { spawn } from "node:child_process";

const SCHOOL = process.env.VERACROSS_SCHOOL || "brophyprep";
const PORTAL = `https://portals.veracross.com/${SCHOOL}/student`;
const PROFILE_DIR =
  process.env.VERACROSS_PROFILE_DIR || path.join(os.homedir(), ".veracross-mcp", "profile");
const CHROME_PATH =
  process.env.VERACROSS_CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export async function interactiveLogin({ timeoutMs = 10 * 60 * 1000 } = {}) {
  const { chromium } = await import("playwright-core");
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const port = 9300 + Math.floor(Math.random() * 600);
  const proc = spawn(
    CHROME_PATH,
    [
      `--user-data-dir=${PROFILE_DIR}`,
      `--remote-debugging-port=${port}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      `${PORTAL}/student/overview`,
    ],
    { stdio: "ignore" }
  );
  let exited = false;
  proc.on("exit", () => (exited = true));

  let cdp = null;
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !exited) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        cdp ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const c = cdp.contexts()[0];
        const res = await c.request.get(`${PORTAL}/student/overview`, { timeout: 15000 });
        const body = await res.text();
        if (res.ok() && !res.url().includes("accounts.veracross.com") && body.includes("course-list-item")) {
          return await c.storageState();
        }
      } catch {
        cdp = null; // Chrome still starting, or mid-redirect; keep waiting
      }
    }
    throw new Error(
      exited
        ? "The sign-in window was closed before sign-in finished. Run the login again."
        : "Timed out waiting for sign-in."
    );
  } finally {
    if (!exited) proc.kill();
  }
}
