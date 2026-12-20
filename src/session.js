// Saved Veracross sign-in: a cookie jar persisted as a Playwright-style storageState
// ({ cookies: [...] }). No browser is needed to use it, so the server can run anywhere.
//
// Where it's stored is pluggable: a file on your Mac by default, or Cloudflare KV on the
// Worker (see worker/src/index.ts, which calls useStore()).

import { CookieJar, Cookie } from "tough-cookie";

let jar = null;
let dirty = false;
let saveTimer = null;

/** Default store: ~/.veracross-mcp/session.json (or VERACROSS_SESSION_FILE / VERACROSS_SESSION_B64). */
export const fileStore = {
  async file() {
    if (process.env.VERACROSS_SESSION_FILE) return process.env.VERACROSS_SESSION_FILE;
    const [os, path] = await Promise.all([import("node:os"), import("node:path")]);
    return path.join(os.homedir(), ".veracross-mcp", "session.json");
  },
  async load() {
    const fs = await import("node:fs");
    const f = await this.file();
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
    if (process.env.VERACROSS_SESSION_B64) {
      return JSON.parse(Buffer.from(process.env.VERACROSS_SESSION_B64, "base64").toString("utf8"));
    }
    return null;
  },
  async save(state) {
    const [fs, path] = await Promise.all([import("node:fs"), import("node:path")]);
    const f = await this.file();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(state));
    fs.chmodSync(f, 0o600);
  },
};

let store = fileStore;
/** Swap the storage backend; `autosave: false` means the caller calls flush() itself. */
let autosave = true;
export function useStore(s, { autosave: a = true } = {}) {
  store = s;
  autosave = a;
  jar = null;
}

function toTough(c) {
  return new Cookie({
    key: c.name,
    value: c.value,
    domain: c.domain.replace(/^\./, ""),
    hostOnly: !c.domain.startsWith("."),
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

export function jarFromState(state) {
  const j = new CookieJar(undefined, { looseMode: true, rejectPublicSuffixes: false });
  for (const c of state.cookies || []) j.store.putCookie(toTough(c), () => {});
  return j;
}

export function stateFromJar(j) {
  return { cookies: j.serializeSync().cookies.map((c) => fromTough(Cookie.fromJSON(c))), origins: [] };
}

export async function getJar() {
  if (jar) return jar;
  const state = await store.load();
  if (!state) return null;
  jar = jarFromState(state);
  return jar;
}

export async function hasSession() {
  return !!(await getJar());
}

function validate(state) {
  if (!state || !Array.isArray(state.cookies) || !state.cookies.length) {
    throw new Error("Session must be a storageState object with a non-empty cookies array.");
  }
}

/** Replace the saved session (used by login and by the /session upload endpoint). */
export async function setSession(state) {
  validate(state);
  await store.save(state);
  jar = jarFromState(state);
  dirty = false;
}

/** Called after Veracross sets cookies (it refreshes its session cookie). */
export function markDirty() {
  dirty = true;
  if (!autosave || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flush().catch(() => {});
  }, 2000);
}

/** Persist cookie updates now, if any. */
export async function flush() {
  if (!dirty || !jar) return;
  dirty = false;
  await store.save(stateFromJar(jar));
}
