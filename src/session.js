// Saved Veracross sign-in: a cookie jar persisted as a Playwright-style storageState file
// ({ cookies: [...] }). No browser is needed to use it, so the server can run anywhere.

import { CookieJar, Cookie } from "tough-cookie";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export const STATE_FILE =
  process.env.VERACROSS_SESSION_FILE || path.join(os.homedir(), ".veracross-mcp", "session.json");

let jar = null;
let saveTimer = null;

function toTough(c) {
  const hostOnly = !c.domain.startsWith(".");
  return new Cookie({
    key: c.name,
    value: c.value,
    domain: c.domain.replace(/^\./, ""),
    hostOnly,
    path: c.path || "/",
    expires: c.expires && c.expires > 0 ? new Date(c.expires * 1000) : "Infinity",
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
  });
}

function fromTough(c) {
  return {
    name: c.key,
    value: c.value,
    domain: c.hostOnly ? c.domain : `.${c.domain}`,
    path: c.path,
    expires: c.expires instanceof Date ? Math.floor(c.expires.getTime() / 1000) : -1,
    httpOnly: !!c.httpOnly,
    secure: !!c.secure,
    sameSite: "Lax",
  };
}

/** Load a storageState object ({cookies:[...]}) into a fresh jar. */
export function jarFromState(state) {
  const j = new CookieJar(undefined, { looseMode: true, rejectPublicSuffixes: false });
  for (const c of state.cookies || []) {
    const tc = toTough(c);
    j.store.putCookie(tc, () => {});
  }
  return j;
}

export function stateFromJar(j) {
  return { cookies: j.serializeSync().cookies.map((c) => fromTough(Cookie.fromJSON(c))), origins: [] };
}

function readState() {
  if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  // Cloud hosts with no persistent disk can seed the session from an env var.
  if (process.env.VERACROSS_SESSION_B64) {
    return JSON.parse(Buffer.from(process.env.VERACROSS_SESSION_B64, "base64").toString("utf8"));
  }
  return null;
}

export function getJar() {
  if (jar) return jar;
  const state = readState();
  if (!state) return null;
  jar = jarFromState(state);
  return jar;
}

export function hasSession() {
  return !!getJar();
}

/** Replace the saved session (used by login and by the /session upload endpoint). */
export function setSession(state) {
  if (!state || !Array.isArray(state.cookies) || !state.cookies.length) {
    throw new Error("Session must be a storageState object with a non-empty cookies array.");
  }
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
  fs.chmodSync(STATE_FILE, 0o600);
  jar = jarFromState(state);
}

/** Persist cookie updates (Veracross refreshes its session cookie) without hammering the disk. */
export function scheduleSave() {
  if (saveTimer || !jar) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify(stateFromJar(jar)));
      fs.chmodSync(STATE_FILE, 0o600);
    } catch {
      /* read-only disk: keep in memory */
    }
  }, 2000);
}
