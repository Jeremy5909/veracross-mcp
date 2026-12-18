# veracross-mcp

An [MCP](https://modelcontextprotocol.io) server that lets Claude (or any MCP client) read a student's
**Veracross** portal: daily schedule, classes and grades, assignments, and a grade breakdown that
shows what's pulling a grade down.

Built for Brophy College Preparatory (`brophyprep`), but any Veracross school should work by setting
`VERACROSS_SCHOOL`.

## Tools

| Tool | What it does |
| --- | --- |
| `get_schedule` | Classes for a date (`today`, `tomorrow`, `monday`, `YYYY-MM-DD`): times, periods, rooms, teachers, rotation day |
| `list_classes` | Classes with teacher, letter grade and percentage; filter by `current`, `next` (next semester) or `past` |
| `list_reports` | Report cards / transcripts published in the portal, newest first |
| `download_report` | Saves a report card / transcript PDF (default: latest) to `~/Downloads` |
| `get_class_assignments` | Assignments for one class (fuzzy name match, e.g. `calc`), filter by graded/pending/missing |
| `analyze_grade` | Category weights and averages, plus the assignments costing the most percentage points |
| `what_if_grade` | Projected grade after a hypothetical score |
| `upcoming_assignments` | Work due in the next N days across all classes, plus missing/late items |
| `veracross_login` | Opens a Chrome window to sign in when the session expires |

If the school has grades hidden (common during breaks/finals), the grade tools say so instead of failing.

## How it works

- **Sign-in:** `npm run login` opens a normal Google Chrome window on the portal. You sign in yourself
  (Google/Microsoft SSO works); the server then saves the session cookies to
  `~/.veracross-mcp/session.json` (mode 600). It never sees your password.
- **Data:** it reads the same pages the portal shows you, using that session in headless Chrome:
  the class overview, each class's assignment JSON feed, the grade-detail document, and the daily
  schedule. Requests are cached for 5 minutes and spaced out, since the portal rate-limits.

## Setup

Requires Node 18+ and Google Chrome.

```bash
npm install
npm run login
```

Claude Code:

```bash
claude mcp add -s user veracross -- node /absolute/path/to/veracross-mcp/src/index.js
```

Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "veracross": { "command": "/absolute/path/to/node", "args": ["/absolute/path/to/veracross-mcp/src/index.js"] }
  }
}
```

## Configuration

| Env var | Default |
| --- | --- |
| `VERACROSS_SCHOOL` | `brophyprep` |
| `VERACROSS_CHROME_PATH` | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| `VERACROSS_CHROME_CHANNEL` | `chrome` |
| `VERACROSS_PROFILE_DIR` | `~/.veracross-mcp/profile` |

## Disclaimer

Unofficial; not affiliated with Veracross. It reads only your own data through your own session.
Portal pages can change without notice and break parsing.
