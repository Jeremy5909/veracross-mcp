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
| `veracross_login` | Opens a Chrome window to sign in (local), or explains how to renew (hosted) |

If the school has grades hidden (common during breaks/finals), the grade tools say so instead of failing.

## How it works

- **Sign-in:** `npm run login` opens a normal Google Chrome window on the portal. You sign in yourself
  (Google/Microsoft SSO works), and the session cookies are saved to `~/.veracross-mcp/session.json`
  (mode 600). It never sees your password.
- **Data:** plain HTTPS requests with those cookies (no browser needed at runtime) to the same pages
  the portal shows you: the class overview, each class's assignment JSON feed, the grade-detail
  document, report-card PDFs and the daily schedule. Requests are cached for 5 minutes and spaced out,
  since the portal rate-limits.

## Local setup (Claude Code / Claude Desktop on your Mac)

Requires Node 18+ and Google Chrome (Chrome is only used to sign in).

```bash
npm install
npm run login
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

## Hosted setup (use it from the Claude phone app)

Run the server in HTTP mode somewhere public, then add it on claude.ai as a custom connector
(Settings → Connectors → Add custom connector). Connectors added there also appear in the phone app.

1. Make a secret: `openssl rand -hex 24`.
2. Deploy with the `Dockerfile` (or `npm run start:http`) and set:
   - `VERACROSS_MCP_TOKEN`: the secret
   - `PUBLIC_URL`: the server's public `https://` address
   - a persistent volume at `/data` (so the saved session survives restarts)
3. On your Mac, create `~/.veracross-mcp/remote.json`:
   `{ "url": "https://your-host", "token": "<the secret>" }`
4. Run `npm run login -- --push` to sign in and send the session to the server.
   Run it again whenever the connector says the session expired.
5. Add the connector URL `https://your-host/mcp/<the secret>` in claude.ai.

**Keep that URL private.** Anyone who has it can read your portal data.

In hosted mode, `download_report` returns a private PDF link valid for 1 hour instead of saving a
file, and the server pings the portal every 20 minutes to keep the session from idling out.

## Configuration

| Env var | Default |
| --- | --- |
| `VERACROSS_SCHOOL` | `brophyprep` |
| `VERACROSS_CHROME_PATH` | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| `VERACROSS_PROFILE_DIR` | `~/.veracross-mcp/profile` (Chrome profile used for sign-in) |
| `VERACROSS_SESSION_FILE` | `~/.veracross-mcp/session.json` |
| `VERACROSS_SESSION_B64` | Optional base64 session to seed a host with no disk |
| `VERACROSS_TZ` | `America/Phoenix` (for "today"/"tomorrow") |
| `VERACROSS_MCP_TOKEN`, `PUBLIC_URL`, `PORT` | Hosted mode only |

## Disclaimer

Unofficial; not affiliated with Veracross. It reads only your own data through your own session.
Portal pages can change without notice and break parsing.
