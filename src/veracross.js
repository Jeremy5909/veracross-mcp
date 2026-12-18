// Veracross student-portal client.
// Auth: a persistent Chrome profile that YOU sign into once (see login()).
// All data requests reuse that profile's cookies via Playwright's request API,
// so this code never sees or stores your password.

import { chromium } from "playwright-core";
import * as cheerio from "cheerio";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export const SCHOOL = process.env.VERACROSS_SCHOOL || "brophyprep";
const PORTAL = `https://portals.veracross.com/${SCHOOL}/student`;
const EMBED = `https://portals-embed.veracross.com/${SCHOOL}/student`;
const DOCS = `https://documents.veracross.com/${SCHOOL}`;
const PROFILE_DIR =
  process.env.VERACROSS_PROFILE_DIR ||
  path.join(os.homedir(), ".veracross-mcp", "profile");
const CHROME_CHANNEL = process.env.VERACROSS_CHROME_CHANNEL || "chrome";
const CACHE_MS = 5 * 60 * 1000;

export class NotLoggedInError extends Error {
  constructor() {
    super(
      "Not signed in to Veracross (or the session expired). Call the `veracross_login` tool, " +
        "or run `npm run login` in the veracross-mcp folder, and sign in in the window that opens."
    );
  }
}

let browser = null;
let ctx = null; // headless context loaded with the saved session, opened lazily
const cache = new Map();
let lastRequest = 0;
const STATE_FILE = path.join(path.dirname(PROFILE_DIR), "session.json");
const CHROME_PATH =
  process.env.VERACROSS_CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function getContext() {
  if (ctx) return ctx;
  if (!fs.existsSync(STATE_FILE)) throw new NotLoggedInError();
  browser = await chromium.launch({ channel: CHROME_CHANNEL, headless: true });
  ctx = await browser.newContext({ storageState: STATE_FILE });
  return ctx;
}

export async function close() {
  if (browser) await browser.close().catch(() => {});
  browser = null;
  ctx = null;
}

/**
 * Opens a NORMAL Chrome window (not automation-controlled, so Google SSO allows it)
 * on its own profile, waits for the student to sign in, then saves the session
 * cookies to ~/.veracross-mcp/session.json (readable only by you).
 */
export async function login({ timeoutMs = 10 * 60 * 1000 } = {}) {
  await close();
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const { spawn } = await import("node:child_process");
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
          await c.storageState({ path: STATE_FILE });
          fs.chmodSync(STATE_FILE, 0o600);
          cache.clear();
          return true;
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

async function get(url, { json = false } = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.v;

  const c = await getContext();
  // Be gentle: the portal rate-limits (HTTP 429).
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = 350 - (Date.now() - lastRequest);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequest = Date.now();
    const res = await c.request.get(url, {
      headers: json ? { accept: "application/json" } : {},
      timeout: 30000,
    });
    if (res.status() === 429) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    const finalUrl = res.url();
    if (finalUrl.includes("accounts.veracross.com") || res.status() === 401) {
      throw new NotLoggedInError();
    }
    if (!res.ok()) throw new Error(`Veracross returned HTTP ${res.status()} for ${url}`);
    let v;
    if (json) {
      const text = await res.text();
      if (text.trimStart().startsWith("<")) throw new NotLoggedInError();
      v = JSON.parse(text);
    } else {
      v = await res.text();
      if (/Please log in\./.test(v) && /portals\/login/.test(v)) throw new NotLoggedInError();
    }
    cache.set(url, { t: Date.now(), v });
    return v;
  }
  throw new Error("Veracross is rate-limiting requests (HTTP 429). Try again in a minute.");
}

const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
const num = (s) => {
  const n = parseFloat(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

// ---------- classes ----------

const TERM_NAMES = { active: "current", future: "next", past: "past" };

export async function listClasses({ term } = {}) {
  const html = await get(`${PORTAL}/student/overview`);
  const $ = cheerio.load(html);
  const classes = [];
  $("li.course-list-item").each((_, li) => {
    const el = $(li);
    const name = clean(el.find(".course-description").first().text());
    if (!name) return;
    const gradeHref = el.find("a.course-list-grade-link").attr("href") || "";
    const allHref = el.find("a.assignments-link").attr("href") || "";
    const id = (gradeHref.match(/classes\/(\d+)/) || allHref.match(/classes\/(\d+)/) || [])[1];
    const pct = clean(el.find(".course-numeric-grade").text());
    const listCls = el.closest("ul.course-list").attr("class") || "";
    const listKey = Object.keys(TERM_NAMES).find((k) => listCls.split(/\s+/).includes(k));
    classes.push({
      terms: listKey ? [TERM_NAMES[listKey]] : [],
      id: id ? Number(id) : null,
      name,
      type: clean(el.find(".course-type").text()) || null,
      teacher: clean(el.find(".course-teacher").text()) || null,
      letter_grade: clean(el.find(".course-letter-grade").text()) || null,
      percent: pct ? num(pct) : null,
      new_updates: num(el.find(".notification-badge").text()),
    });
  });
  // De-duplicate (the page lists Active/Past/Future tabs); prefer the copy that has a grade.
  const byKey = new Map();
  for (const c of classes) {
    const k = `${c.id}|${c.name}`;
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, c);
    else {
      const terms = [...new Set([...prev.terms, ...c.terms])];
      byKey.set(k, prev.percent == null && c.percent != null ? { ...c, terms } : { ...prev, terms });
    }
  }
  let out = [...byKey.values()];
  if (term && term !== "all") out = out.filter((c) => c.terms.includes(term));
  if (out.length && out.every((c) => c.percent == null && !c.letter_grade)) {
    return {
      grades_hidden: true,
      note:
        "The school has grades hidden in the portal right now (common during breaks/finals). " +
        "Classes are listed without grades; assignment lists may still work.",
      classes: out,
    };
  }
  return { grades_hidden: false, classes: out };
}

// ---------- report cards / transcripts ----------

export async function listReports() {
  const html = await get(`${PORTAL}/student/academic-report-history`);
  const $ = cheerio.load(html);
  const seen = new Set();
  const reports = [];
  $('a[href*="documents.veracross.com"][href*="academic_document"]').each((_, a) => {
    const url = $(a).attr("href");
    const id = (url.match(/academic_document\/(\d+)/) || [])[1];
    if (!id || seen.has(id)) return;
    seen.add(id);
    reports.push({ id: Number(id), name: clean($(a).text()), url, pdf_url: `${DOCS}/academic_document/${id}.pdf` });
  });
  // The portal lists newest first.
  return reports;
}

/** Downloads a report card/transcript PDF to a folder (default ~/Downloads). */
export async function downloadReport(which, dir) {
  const reports = await listReports();
  if (!reports.length) throw new Error("No report cards or transcripts are published in the portal.");
  let r = reports[0];
  if (which && !/^(latest|most recent|newest)$/i.test(which)) {
    const q = String(which).toLowerCase();
    r = reports.find((x) => String(x.id) === q || x.name.toLowerCase().includes(q));
    if (!r) throw new Error(`No report matches "${which}". Available: ${reports.map((x) => x.name).join("; ")}`);
  }
  const c = await getContext();
  const res = await c.request.get(r.pdf_url, { timeout: 60000 });
  if (res.url().includes("accounts.veracross.com")) throw new NotLoggedInError();
  const buf = await res.body();
  if (!res.ok() || buf.subarray(0, 4).toString() !== "%PDF") {
    throw new Error(`Veracross didn't return a PDF for "${r.name}" (HTTP ${res.status()}).`);
  }
  const folder = dir ? dir.replace(/^~(?=$|\/)/, os.homedir()) : path.join(os.homedir(), "Downloads");
  fs.mkdirSync(folder, { recursive: true });
  const safe = r.name.replace(/[^\w\s().-]+/g, "").replace(/\s+/g, " ").trim();
  let file = path.join(folder, `Veracross - ${safe}.pdf`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(folder, `Veracross - ${safe} (${n}).pdf`);
  fs.writeFileSync(file, buf);
  return { report: r.name, saved_to: file, bytes: buf.length, other_reports: reports.filter((x) => x !== r).map((x) => x.name) };
}

/** Fuzzy-match a class by name, teacher, or id. Throws with candidates if ambiguous. */
export async function findClass(query) {
  const classes = (await listClasses()).classes.filter((c) => c.id);
  const q = String(query).toLowerCase().trim();
  if (/^\d+$/.test(q)) {
    const c = classes.find((c) => String(c.id) === q);
    if (c) return c;
  }
  const exact = classes.filter((c) => c.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const tokens = q.split(/\s+/).filter(Boolean);
  const score = (c) => {
    const hay = `${c.name} ${c.teacher || ""}`.toLowerCase();
    return tokens.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0);
  };
  const ranked = classes
    .map((c) => ({ c, s: score(c) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  if (!ranked.length) {
    throw new Error(
      `No class matches "${query}". Classes: ${classes.map((c) => c.name).join("; ")}`
    );
  }
  const top = ranked.filter((x) => x.s === ranked[0].s);
  // Prefer graded (percent>0) classes when ambiguous, e.g. a semester-1 vs semester-2 section.
  if (top.length > 1) {
    const graded = top.filter((x) => x.c.percent);
    if (graded.length === 1) return graded[0].c;
    throw new Error(
      `"${query}" matches several classes: ${top.map((x) => x.c.name).join("; ")}. Be more specific.`
    );
  }
  return top[0].c;
}

// ---------- assignments ----------

function shapeAssignment(a, className) {
  const raw = a.raw_score === "" || a.raw_score == null ? null : num(a.raw_score);
  const max = a.maximum_score ?? null;
  const [m, d, y] = (a._date || "").split("/");
  return {
    class: className,
    title: clean(a.assignment_description),
    type: a.assignment_type,
    due: y ? `${y}-${m}-${d}` : null,
    status: a.completion_status,
    score: raw,
    max_score: max,
    points_possible: a.points_possible ?? null,
    percent: raw != null && max ? Math.round((raw / max) * 10000) / 100 : null,
    counts_toward_grade: a.include_in_calculated_grade === 1,
    extra_credit: !!a.extra_credit,
    grading_period: a.grading_period,
    notes: clean(a.assignment_notes) || null,
  };
}

export async function getAssignments(cls) {
  const j = await get(`${EMBED}/enrollment/${cls.id}/assignments`, { json: true });
  return (j.assignments || []).map((a) => shapeAssignment(a, cls.name));
}

// ---------- schedule ----------

export function resolveDate(input) {
  const now = new Date();
  const fmt = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (!input || /^today$/i.test(input)) return fmt(now);
  if (/^tomorrow$/i.test(input)) return fmt(new Date(now.getTime() + 864e5));
  if (/^yesterday$/i.test(input)) return fmt(new Date(now.getTime() - 864e5));
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const di = days.indexOf(String(input).toLowerCase().replace(/^next\s+/, ""));
  if (di >= 0) {
    let delta = (di - now.getDay() + 7) % 7 || 7;
    return fmt(new Date(now.getTime() + delta * 864e5));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  const d = new Date(input);
  if (!isNaN(d)) return fmt(d);
  throw new Error(`Can't understand date "${input}". Use YYYY-MM-DD, today, tomorrow, or a weekday.`);
}

export async function getSchedule(dateInput) {
  const date = resolveDate(dateInput);
  const html = await get(`${PORTAL}/student/daily-schedule?date=${date}`);
  const $ = cheerio.load(html);
  const blocks = [];
  $(".schedule .vx-schedule-item").each((_, el) => {
    const e = $(el);
    const timeEl = e.find(".item-time").clone();
    timeEl.find("span").remove();
    const isNow = /\bNOW\b/.test(e.text());
    const kind = (e.find(".item-type").attr("class") || "").replace("item-type", "").trim();
    const assignments = e
      .find("table.assignments tr")
      .map((_, tr) => clean($(tr).text()))
      .get()
      .filter(Boolean);
    const sub = clean(e.find(".item-subtitle").text());
    const [teacher, period, room] = sub.split("•").map(clean);
    blocks.push({
      time: clean(timeEl.text()).replace(/\s*NOW$/, ""),
      happening_now: isNow || undefined,
      name: clean(e.find(".item-main-description").text()),
      kind: kind || null,
      teacher: kind === "class" ? teacher || null : null,
      period: kind === "class" ? period || null : null,
      room: kind === "class" ? room || null : null,
      details: kind === "class" ? null : sub || null,
      assignments_due: assignments.length ? assignments : undefined,
    });
  });
  return {
    date,
    day_label: clean($(".date-header").first().text()),
    rotation_day: clean($(".rotation-day-header").first().text()) || null,
    blocks,
    note: blocks.length ? undefined : "No classes scheduled (weekend, holiday, or break).",
  };
}

// ---------- grade detail / analysis ----------

async function gradingPeriods(cls) {
  const html = await get(`${EMBED}/classes/${cls.id}/grade_detail`);
  const $ = cheerio.load(html);
  const periods = [];
  $(`a[href*="documents.veracross.com"][href*="grade_detail"]`).each((_, a) => {
    const href = $(a).attr("href");
    const id = (href.match(/grading_period=(\d+)/) || [])[1];
    if (id) periods.push({ id: Number(id), name: clean($(a).text()), url: href });
  });
  return periods;
}

function parseGradeDoc(html) {
  const $ = cheerio.load(html);
  const text = clean($("body").text());
  const overall = text.match(/Weighting[^0-9]*?(\d+(?:\.\d+)?)\s+([A-F][+-]?)?/);
  const categories = [];
  $("table.data_table")
    .not(".grades")
    .first()
    .find("tbody tr")
    .each((_, tr) => {
      const r = $(tr);
      const name = clean(r.find("td.description strong").text());
      if (!name) return;
      categories.push({
        type: name,
        weight_pct: num(r.find("td.weight .label").text()),
        points_earned: num(r.find("td.points_earned").text()),
        points_possible: num(r.find("td.points_possible").text()),
        average: num(r.find("td.average").text()),
      });
    });
  const items = [];
  $("table.data_table.grades tbody").each((_, tb) => {
    const t = $(tb);
    const type = clean(t.find("tr.group_header th").first().text());
    t.find("tr")
      .not(".group_header, .subtotal")
      .each((_, tr) => {
        const r = $(tr);
        const title = clean(r.find("td.assignment").text());
        if (!title) return;
        items.push({
          type,
          due: clean(r.find("td.due_date").text()),
          title,
          score_text: clean(r.find("td.score").text()),
          grade_pct: num(r.find("td.grade").text()),
          points_earned: num(r.find("td.points_earned").text()),
          points_possible: num(r.find("td.points_possible").text()),
        });
      });
  });
  return {
    overall_percent: overall ? Number(overall[1]) : null,
    overall_letter: overall?.[2] || null,
    method: (text.match(/Weighting by [A-Za-z ]+?(?= \d)/) || [null])[0],
    categories,
    items,
  };
}

export async function getGradeDetail(cls, periodName) {
  const periods = await gradingPeriods(cls);
  if (!periods.length) throw new Error(
      `No grade breakdown is available for ${cls.name} right now. The school may have grades ` +
        `hidden in the portal (common during breaks/finals), or this class has no graded work yet.`
    );
  let chosen = [];
  if (periodName) {
    const p = periods.find((p) => p.name.toLowerCase().includes(periodName.toLowerCase()));
    if (!p) throw new Error(`No period "${periodName}". Options: ${periods.map((p) => p.name).join(", ")}`);
    chosen = [p];
  } else {
    chosen = [...periods].reverse(); // latest first; use the latest that has grades
  }
  for (const p of chosen) {
    const doc = parseGradeDoc(await get(p.url.replace(/&amp;/g, "&")));
    if (doc.items.length || periodName) return { class: cls.name, grading_period: p.name, ...doc };
  }
  return { class: cls.name, grading_period: null, categories: [], items: [], overall_percent: null };
}

/**
 * Explains a class grade: category averages, and which assignments cost the most
 * percentage points of the overall grade (how much the grade would rise if that
 * assignment had been full credit).
 */
export async function analyzeGrade(cls, periodName) {
  const g = await getGradeDetail(cls, periodName);
  const cats = g.categories.filter((c) => c.points_possible > 0);
  const totalW = cats.reduce((s, c) => s + (c.weight_pct || 0), 0) || 1;
  const catByType = Object.fromEntries(cats.map((c) => [c.type, c]));
  const equalWeight = cats.every((c) => c.weight_pct == null);

  const totalPossible = cats.reduce((s, c) => s + c.points_possible, 0);
  const computed = cats.reduce(
    (s, c) =>
      s +
      (equalWeight ? c.points_possible / totalPossible : c.weight_pct / totalW) *
        (c.points_earned / c.points_possible),
    0
  );

  const drags = g.items
    .map((it) => {
      const c = catByType[it.type];
      if (!c || it.points_possible == null || it.points_earned == null) return null;
      const lost = it.points_possible - it.points_earned;
      if (lost <= 0) return null;
      const share = equalWeight ? 1 / totalPossible : c.weight_pct / totalW / c.points_possible;
      return {
        title: it.title,
        type: it.type,
        due: it.due,
        score: it.score_text,
        points_lost: Math.round(lost * 100) / 100,
        grade_points_lost: Math.round(lost * share * 10000) / 100, // % of overall grade
        zero_but_marked: /complete|not turned in|missing|late|incomplete/i.test(it.score_text)
          ? it.score_text
          : undefined,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.grade_points_lost - a.grade_points_lost);

  const zeros = drags.filter((d) => d.zero_but_marked && d.points_lost > 0);
  const catImpact = cats
    .map((c) => {
      const w = equalWeight ? c.points_possible / totalPossible : c.weight_pct / totalW;
      return {
        type: c.type,
        weight_pct: Math.round(w * 10000) / 100,
        average: Math.round((c.points_earned / c.points_possible) * 10000) / 100,
        points: `${c.points_earned} / ${c.points_possible}`,
        grade_points_lost: Math.round(w * (1 - c.points_earned / c.points_possible) * 10000) / 100,
      };
    })
    .sort((a, b) => b.grade_points_lost - a.grade_points_lost);

  return {
    class: g.class,
    grading_period: g.grading_period,
    overall_percent: g.overall_percent ?? Math.round(computed * 10000) / 100,
    overall_letter: g.overall_letter,
    weighting_method: g.method,
    categories: catImpact,
    biggest_drags: drags.slice(0, 15),
    zero_credit_items: zeros.length
      ? {
          count: zeros.length,
          total_grade_points_lost: Math.round(zeros.reduce((s, z) => s + z.grade_points_lost, 0) * 100) / 100,
          note:
            "These are recorded as 0 points even though their status text says e.g. 'Complete'. " +
            "That often means the teacher hasn't entered a score, or the work wasn't submitted correctly. Worth asking the teacher.",
          items: zeros.map((z) => `${z.due} ${z.title} (${z.score}, -${z.grade_points_lost}%)`),
        }
      : undefined,
    how_to_read:
      "grade_points_lost = how many percentage points the overall grade would rise if that item were full credit.",
  };
}

/** What would my grade be if I scored X on a future/hypothetical assignment? */
export async function whatIf(cls, { type, points_earned, points_possible }, periodName) {
  const g = await getGradeDetail(cls, periodName);
  const cats = g.categories.map((c) => ({ ...c }));
  let c = cats.find((c) => c.type.toLowerCase() === String(type).toLowerCase());
  if (!c) {
    throw new Error(`No assignment type "${type}". Types: ${cats.map((c) => c.type).join(", ")}`);
  }
  const before = blend(cats);
  c.points_earned += points_earned;
  c.points_possible += points_possible;
  const after = blend(cats);
  return {
    class: g.class,
    grading_period: g.grading_period,
    current_percent: round2(before * 100),
    projected_percent: round2(after * 100),
    change: round2((after - before) * 100),
  };
}

function blend(cats) {
  const cs = cats.filter((c) => c.points_possible > 0);
  const equal = cs.every((c) => c.weight_pct == null);
  const totalP = cs.reduce((s, c) => s + c.points_possible, 0);
  const totalW = cs.reduce((s, c) => s + (c.weight_pct || 0), 0);
  return cs.reduce(
    (s, c) =>
      s + (equal ? c.points_possible / totalP : c.weight_pct / totalW) * (c.points_earned / c.points_possible),
    0
  );
}
const round2 = (x) => Math.round(x * 100) / 100;

// ---------- cross-class ----------

export async function upcomingAndMissing(days = 7) {
  const classes = (await listClasses()).classes.filter((c) => c.id);
  const today = resolveDate("today");
  const end = resolveDate(new Date(Date.now() + days * 864e5).toISOString().slice(0, 10));
  const upcoming = [];
  const missing = [];
  for (const cls of classes) {
    let list;
    try {
      list = await getAssignments(cls);
    } catch (e) {
      if (e instanceof NotLoggedInError) throw e;
      continue;
    }
    for (const a of list) {
      if (!a.due) continue;
      if (a.due >= today && a.due <= end && a.status !== "Complete") upcoming.push(a);
      if (/not turned in|missing|late|incomplete/i.test(a.status || "")) missing.push(a);
    }
  }
  const strip = ({ notes, grading_period, counts_toward_grade, extra_credit, ...rest }) => rest;
  upcoming.sort((a, b) => a.due.localeCompare(b.due));
  missing.sort((a, b) => b.due.localeCompare(a.due));
  return { from: today, to: end, upcoming: upcoming.map(strip), missing_or_late: missing.map(strip) };
}
