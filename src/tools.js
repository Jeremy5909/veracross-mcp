import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as vc from "./veracross.js";

/**
 * Builds the MCP server with all tools.
 * remote: true when served over HTTP (no local files, no Chrome); then makeDownloadLink(buf, name) -> url.
 * login: local only; opens Chrome for sign-in (kept out of this module so hosted builds skip Playwright).
 */
export function buildServer({ remote = false, makeDownloadLink, login } = {}) {
  const server = new McpServer({ name: "veracross", version: "2.0.0" });

  const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
  const wrap = (fn) => async (args) => {
    try {
      return ok(await fn(args ?? {}));
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: e.message }] };
    }
  };

  server.registerTool(
    "veracross_login",
    {
      title: "Sign in to Veracross",
      description: remote
        ? "Explains how to renew the Veracross sign-in. Use when another tool says the session expired."
        : "Opens a Chrome window on the Veracross student portal so the student can sign in themselves. " +
          "Use when another tool says the session expired or you're not signed in. Waits up to 10 minutes.",
      inputSchema: {},
    },
    wrap(async () => {
      if (remote) {
        return {
          signed_in: await vc.keepAlive(),
          how_to_renew:
            "Sign-in can't be done from here. On your Mac, open Terminal in the veracross-mcp folder and run " +
            "`npm run login -- --push`, then sign in in the Chrome window that opens. The hosted connector " +
            "picks up the new session immediately.",
        };
      }
      await login();
      return { signed_in: true };
    })
  );

  server.registerTool(
    "list_classes",
    {
      title: "List classes and current grades",
      description:
        "Lists the student's classes (current, next semester, past) with teacher, letter grade and percentage. " +
        "Classes showing 0% or no grade usually have no graded work yet this term (e.g. semester-2 sections).",
      inputSchema: {
        term: z
          .enum(["current", "next", "past", "all"])
          .optional()
          .describe("'next' = next semester's classes. Default all; each class lists its terms."),
      },
    },
    wrap(({ term }) => vc.listClasses({ term }))
  );

  server.registerTool(
    "list_reports",
    {
      title: "List report cards and transcripts",
      description: "Lists the report cards / transcripts published in the portal, newest first.",
      inputSchema: {},
    },
    wrap(() => vc.listReports())
  );

  server.registerTool(
    "download_report",
    {
      title: "Download a report card / transcript PDF",
      description: remote
        ? "Gets a report card or transcript PDF (default: the most recent) and returns a private download " +
          "link valid for 1 hour. Give the student the link."
        : "Downloads a report card or transcript as a PDF (default: the most recent) into ~/Downloads " +
          "and returns the file path.",
      inputSchema: remote
        ? { which: z.string().optional().describe("Report name or part of it, e.g. 'Q4'. Default: latest.") }
        : {
            which: z.string().optional().describe("Report name or part of it, e.g. 'Q4' or 'Summer'. Default: latest."),
            folder: z.string().optional().describe("Folder to save into. Default ~/Downloads."),
          },
    },
    wrap(async ({ which, folder }) => {
      if (!remote) return vc.downloadReport(which, folder);
      const { report, buf, others } = await vc.fetchReportPdf(which);
      return {
        report: report.name,
        download_url: await makeDownloadLink(buf, `Veracross - ${report.name}.pdf`),
        expires_in: "1 hour",
        other_reports: others,
      };
    })
  );

  server.registerTool(
    "get_schedule",
    {
      title: "Daily class schedule",
      description:
        "Gets the class schedule (times, periods, rooms, teachers, rotation day) for a date. " +
        "Accepts 'today', 'tomorrow', a weekday name like 'monday', or YYYY-MM-DD.",
      inputSchema: { date: z.string().optional().describe("Defaults to today") },
    },
    wrap(({ date }) => vc.getSchedule(date))
  );

  server.registerTool(
    "get_class_assignments",
    {
      title: "Assignments for one class",
      description:
        "All assignments for a class with due date, type, status and score. " +
        "Class can be part of the name ('calc', 'psych') or the teacher's name.",
      inputSchema: {
        class: z.string().describe("Class name, partial name, teacher, or class id"),
        status: z
          .enum(["all", "graded", "pending", "missing"])
          .optional()
          .describe("Filter. Default all."),
        limit: z.number().int().positive().optional().describe("Max rows, newest first. Default 60."),
      },
    },
    wrap(async ({ class: q, status = "all", limit = 60 }) => {
      const cls = await vc.findClass(q);
      let list = await vc.getAssignments(cls);
      if (status === "graded") list = list.filter((a) => a.score != null);
      if (status === "pending") list = list.filter((a) => a.status === "Pending");
      if (status === "missing") list = list.filter((a) => /not turned in|missing|late|incomplete/i.test(a.status));
      list.sort((a, b) => (b.due || "").localeCompare(a.due || ""));
      return { class: cls.name, teacher: cls.teacher, total: list.length, assignments: list.slice(0, limit) };
    })
  );

  server.registerTool(
    "analyze_grade",
    {
      title: "Explain a class grade",
      description:
        "Explains a class grade: category weights and averages, and the assignments costing the most " +
        "percentage points (how much the grade would rise with full credit). Flags items recorded as 0 " +
        "even though marked 'Complete'. Use for 'what's bringing my grade down?'.",
      inputSchema: {
        class: z.string(),
        grading_period: z.string().optional().describe("e.g. 'Semester 1'. Defaults to the latest with grades."),
      },
    },
    wrap(async ({ class: q, grading_period }) => vc.analyzeGrade(await vc.findClass(q), grading_period))
  );

  server.registerTool(
    "what_if_grade",
    {
      title: "Grade what-if calculator",
      description:
        "Projects a class grade after adding a hypothetical score, e.g. 'what if I get 60/70 on the final test'. " +
        "Type must be one of the class's assignment types (see analyze_grade).",
      inputSchema: {
        class: z.string(),
        type: z.string().describe("Assignment type, e.g. Test, Homework, Quiz"),
        points_earned: z.number(),
        points_possible: z.number().positive(),
        grading_period: z.string().optional(),
      },
    },
    wrap(async ({ class: q, grading_period, ...hyp }) =>
      vc.whatIf(await vc.findClass(q), hyp, grading_period)
    )
  );

  server.registerTool(
    "upcoming_assignments",
    {
      title: "Upcoming and missing work across all classes",
      description:
        "Assignments due in the next N days across every class that aren't complete, plus anything " +
        "marked Not Turned In / Missing / Late.",
      inputSchema: { days: z.number().int().positive().max(60).optional().describe("Default 7") },
    },
    wrap(({ days }) => vc.upcomingAndMissing(days ?? 7))
  );

  return server;
}
