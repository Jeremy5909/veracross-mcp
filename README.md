# veracross-mcp

Ask Claude about your **Veracross** student portal: *"What's my schedule tomorrow?"*, *"What's due this
week?"*, *"What's bringing my calc grade down?"*, *"Download my latest report card."*

An unofficial [MCP](https://modelcontextprotocol.io) server. It works with any Veracross school, and
you sign in yourself in a normal Chrome window, so it never sees your password.

**You need:** a Mac, [Google Chrome](https://www.google.com/chrome/), [Node.js 18+](https://nodejs.org),
and [Claude Code](https://claude.com/claude-code) or the Claude desktop app.

## Install with Claude (easiest)

Open Claude Code and paste this, with your portal link filled in:

```text
Install the Veracross MCP server from https://github.com/Jeremy5909/veracross-mcp for me.
My Veracross student portal link is: PASTE_YOUR_PORTAL_LINK_HERE

1. Clone the repo into ~/veracross-mcp and run `npm install` there.
2. My school code is the part of my portal link right after "portals.veracross.com/"
   (for example "brophyprep"). Use it as VERACROSS_SCHOOL below.
3. Run `VERACROSS_SCHOOL=<school code> npm run login` in ~/veracross-mcp, in the background.
   A Chrome window will open and I'll sign in myself. Never ask for or type my password.
   Wait until the command finishes.
4. Register the server for Claude Code:
   `claude mcp add -s user veracross -e VERACROSS_SCHOOL=<school code> -- <absolute path to node> <absolute path to ~/veracross-mcp/src/index.js>`
5. Also add it to the Claude desktop app: in ~/Library/Application Support/Claude/claude_desktop_config.json,
   add "veracross" under "mcpServers" with the same command, args and VERACROSS_SCHOOL env var
   (back the file up first and keep everything else in it unchanged).
6. Test it by calling get_schedule for today and tell me what you got.
   Then remind me to fully quit and reopen the Claude desktop app.
```

## Install by hand

```bash
git clone https://github.com/Jeremy5909/veracross-mcp.git ~/veracross-mcp
cd ~/veracross-mcp
npm install
VERACROSS_SCHOOL=yourschool npm run login    # sign in in the Chrome window that opens
claude mcp add -s user veracross -e VERACROSS_SCHOOL=yourschool -- "$(which node)" ~/veracross-mcp/src/index.js
```

Replace `yourschool` with the part of your portal link after `portals.veracross.com/`.
For the Claude desktop app, see [Local setup](#local-setup-claude-code--claude-desktop-on-your-mac).

**Signed out later?** Run `VERACROSS_SCHOOL=yourschool npm run login` again, or just ask Claude to sign
you in (it opens the same Chrome window).

**Want it on your phone?** See [Hosted setup on Cloudflare Workers](#hosted-setup-on-cloudflare-workers-use-it-from-the-claude-phone-app).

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

## Hosted setup on Cloudflare Workers (use it from the Claude phone app)

The `worker/` folder deploys the same tools as a Cloudflare Worker. The saved sign-in and one-hour
PDF links live in Workers KV, and a cron trigger pings the portal every 20 minutes so the session
doesn't idle out. Add it on claude.ai as a custom connector (Settings → Connectors → Add custom
connector); connectors added there also appear in the phone app.

```bash
npm install && (cd worker && npm install)
cd worker
# edit cloudflare.config.ts: set VERACROSS_SCHOOL and VERACROSS_TZ for your school
echo "{\"MCP_TOKEN\":\"$(openssl rand -hex 32)\"}" > secrets.json   # keep this secret
cf deploy --secrets-file secrets.json                                   # creates the KV namespace too
rm secrets.json
```

Then, on your Mac:

1. Create `~/.veracross-mcp/remote.json`: `{ "url": "https://<worker>.workers.dev", "token": "<MCP_TOKEN>" }`
2. `npm run login -- --push` to sign in and send the session to the Worker. Run it again whenever
   the connector says the session expired.
3. Add the connector URL `https://<worker>.workers.dev/mcp/<MCP_TOKEN>` in claude.ai.

**Keep that URL private.** Anyone who has it can read your portal data.

Routes: `POST /mcp/<token>` (MCP), `GET|POST /session` (Bearer token), `GET /dl/<id>` (PDF links),
`GET /healthz`. `npm run start:http` runs the same thing as a plain Node server (see `Dockerfile`)
if you'd rather host it elsewhere.

## Configuration

| Env var | Default |
| --- | --- |
| `VERACROSS_SCHOOL` | `brophyprep` (the part of your portal link after `portals.veracross.com/`) |
| `VERACROSS_CHROME_PATH` | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` |
| `VERACROSS_PROFILE_DIR` | `~/.veracross-mcp/profile` (Chrome profile used for sign-in) |
| `VERACROSS_SESSION_FILE` | `~/.veracross-mcp/session.json` |
| `VERACROSS_SESSION_B64` | Optional base64 session to seed a host with no disk |
| `VERACROSS_TZ` | Your computer's time zone (for "today"/"tomorrow"); on Cloudflare, set it in `worker/cloudflare.config.ts` |
| `VERACROSS_MCP_TOKEN`, `PUBLIC_URL`, `PORT` | Node HTTP mode only (the Worker uses the `MCP_TOKEN` secret) |

## Disclaimer

Unofficial; not affiliated with Veracross. Built and tested at one school; other schools' portals
may be set up differently, so some tools might need tweaks. It reads only your own data through your own session.
Portal pages can change without notice and break parsing.
