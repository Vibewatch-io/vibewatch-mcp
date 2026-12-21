# vibewatch-mcp

Connect any MCP client to your [Vibewatch](https://vibewatch.io) community-sentiment data.

Ask your assistant what the vibe is, why it changed, and who in your community is still waiting on a reply. Vibewatch's MCP server gives it your sentiment score and trend, message search and the conversations around a message, the Engage reply queue, daily insights, reports, and market context. Owners and admins can also have it mark who's been answered. The full list is under [Tools](#tools). This package is a thin stdio bridge to that server: it wraps [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) with the Vibewatch server URL and auth handling built in, plus a one-command setup for [Buzz](https://github.com/block/buzz) agents.

## Use with Claude

Claude connects to the hosted server directly, so there's nothing to install:

- **Claude (web, desktop, Cowork):** add a custom connector in Claude's connector settings with the URL `https://api.vibewatch.io/mcp/`, leave the OAuth client ID and secret blank, then click **Connect**.
- **Claude Code:** run `claude mcp add --transport http vibewatch https://api.vibewatch.io/mcp/`, then `/mcp` to sign in. If you've already run `connect-buzz` or installed the [plugin](#agent-marketplace-plugin), skip this: Claude Code already has Vibewatch, and adding it again mounts the same tools twice.

Connecting opens a Vibewatch sign-in page. Sign in, or start the 7-day free trial there if you don't have an account, then pick the organization Claude can read and approve. Claude can then read that organization's data through the [tools](#tools) below. If you're an owner or admin, it can also update your Engage reply queue. No tool posts a reply or changes your settings.

Before you connect:

- MCP access is opt-in per organization. An owner or admin turns it on by approving a connection on the sign-in page, or in [app.vibewatch.io](https://app.vibewatch.io) → **Settings → MCP Access**. After that, any member of the organization can connect, including viewers.
- It's available on every plan, including the free trial.
- Revoke Claude's access any time from **Settings → MCP Access**, or disconnect it in Claude.

Try "What's the vibe in my community this week?", "Who's still waiting on a reply from us?", "Summarize our latest weekly Vibewatch report", or "Find negative Discord messages from the last 7 days."

ChatGPT connects to the same server: install Vibewatch from the [ChatGPT plugin directory](https://chatgpt.com/plugins/plugin_asdk_app_6a98a5094158819184a2707539f04bd7).

## Use with Buzz

Two commands, one browser approval:

```bash
npm install -g vibewatch-mcp
vibewatch-mcp connect-buzz
```

`connect-buzz` signs you in to Vibewatch in the browser (no key to mint or copy), caches the sign-in for headless reuse, then registers the bridge in every agent harness it finds on your machine — Claude Code, Codex, and Goose. Restart your Buzz agents and they can answer questions from your community data.

Requires Node 18+. MCP access is opt-in per organization: an owner or admin turns it on by approving the sign-in, or in [app.vibewatch.io](https://app.vibewatch.io) → **Settings → MCP Access**.

Worth knowing:

- The registration is **user scope**: every session of a configured harness on your machine can query Vibewatch, not just Buzz-spawned ones. If you're an owner or admin, those sessions can also update your Engage reply queue.
- To switch organizations, run `vibewatch-mcp connect-buzz --reset`.
- Upgrading vibewatch-mcp keeps your sign-in: the bundled `mcp-remote` caches it in a place that no longer changes with its version, and a sign-in cached by an older vibewatch-mcp carries over automatically the first time the new one runs. The exception is a bridge you pass extra `mcp-remote` options that change which sign-in it uses (`--resource`, `--header`, `--authorize-param`): that one asks you to sign in once more.
- To undo: `claude mcp remove --scope user vibewatch`, `codex mcp remove vibewatch`, or delete the `extensions.vibewatch` entry from `~/.config/goose/config.yaml` (Windows: `%APPDATA%\Block\goose\config\config.yaml`). Revoke the app's access any time from **Settings → MCP Access**.

For the full Vibewatch-on-Buzz install — report delivery into a channel plus a ready-made @vibewatch persona — open the **Buzz tile** under **Settings → Reports** in app.vibewatch.io and follow the setup walkthrough.

## Headless / CI: use a key instead

Where a browser sign-in isn't possible, an org-scoped key works everywhere the bridge runs:

1. In [app.vibewatch.io](https://app.vibewatch.io), open **Settings → MCP Access** and mint a key. Keys start with `vw_mcp_` and are shown once — store them like passwords.
2. Pass it to `connect-buzz` (`vibewatch-mcp connect-buzz --key vw_mcp_...`) or set it directly where the bridge runs:

```bash
claude mcp add --scope user vibewatch -e VIBEWATCH_MCP_KEY=vw_mcp_... -- vibewatch-mcp
```

A key covers one organization and has the current role of the person who minted it: an owner's or admin's key can update the reply queue, and anyone else's can only read it. If their role changes, the key's does too. Revoke it any time from the same screen.

## Use with any stdio MCP client

Generic client config (Claude Desktop and compatible). GUI apps on macOS start with a minimal PATH, so use the absolute path from `which vibewatch-mcp`:

```json
{
  "mcpServers": {
    "vibewatch": {
      "command": "/opt/homebrew/bin/vibewatch-mcp"
    }
  }
}
```

With no `VIBEWATCH_MCP_KEY` set, the bridge uses the cached browser sign-in (run `connect-buzz` once to create it — or the client's first connection opens the sign-in page itself). Add an `env` block with `VIBEWATCH_MCP_KEY` to use a key instead.

The bridge owns sign-in tabs: `mcp-remote`'s own browser auto-open is disabled under the bridge, and the bridge opens the sign-in page itself — at most one tab machine-wide per sign-in, however many agent sessions are running. That covers mid-session re-auth too (a revoked or expired sign-in with many live sessions opens one tab, not one per session). If a sign-in page is never completed, the bridge won't open another one: later spawns (a client restarting the server, other agent sessions) exit with a pointer to `vibewatch-mcp connect-buzz` instead of opening more tabs. Sign in via `connect-buzz` (or complete the open tab) to clear it; after 24 hours an unanswered prompt expires and one fresh sign-in page is allowed again. On Windows, agent sessions launched at the same time also coordinate so only one of them opens the sign-in page — the others wait for it to finish.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `VIBEWATCH_MCP_KEY` | No | Org-scoped key (`vw_mcp_...`). When unset, the bridge uses the cached OAuth sign-in. |
| `VIBEWATCH_MCP_URL` | No | Override the server URL. Defaults to `https://api.vibewatch.io/mcp/`. |
| `VIBEWATCH_MCP_OPEN_CMD` | No | Override the browser opener the bridge uses for sign-in tabs (invoked with the URL as its single argument). For hosts where the platform default (`open`/`xdg-open`/`rundll32`) isn't right. |

Extra CLI arguments (e.g. `--debug`) pass through to `mcp-remote`.

The bridge never puts the key on a process argument list — it hands `mcp-remote` a `${VIBEWATCH_MCP_KEY}` placeholder and `mcp-remote` reads the value from the environment. One caveat: `connect-buzz --key` drives the harness CLIs (`claude mcp add -e ...`, `codex mcp add --env ...`), which only accept env values as arguments, so the key is briefly visible in those short-lived processes' argv. If that matters on your machine, use the browser sign-in instead — it involves no key at all.

## Tools

| Tool | What it returns |
|---|---|
| `get_sentiment_overview` | Current vibe score and how it moved |
| `get_sentiment_timeseries` | Daily sentiment trend over a date range |
| `search_messages` | Community messages matching a query, each with its `message_id` and, where they apply, why it might need a reply, the person it answers (with the start of their post), and the post it quotes |
| `get_thread` | The conversation around one message, as far as Vibewatch collected it, oldest first |
| `get_reply_queue` | The people worth replying to across your connected platforms, in the order your team sees them in the app, with the post, why it needs a reply, and a link when there is one |
| `get_daily_insights` | Daily highlights and themes |
| `get_reports` | Weekly reports, monthly, quarterly and yearly recaps, and custom reports |
| `get_market_context` | Market backdrop for sentiment reads |
| `get_organization` | Org details, your role, and each connected source's sync status |
| `get_vibewatch_product_info` | What Vibewatch is, its plans and prices, and how to connect — public, no account needed |

Three tools take someone's post out of the reply queue, along with any more posts from them shown with it. They do it for your whole team, none has an undo, and only an owner or admin can use them:

| Tool | When to use it |
|---|---|
| `mark_replied` | You've posted your reply on the platform. Where Vibewatch can check (X, Discord and Telegram, with your team's accounts set up), the post waits in **Sent** and moves to **Handled** once a sync picks up your reply. If a sync can confirm no reply came, the post goes back in the queue. While a post is in **Sent**, you can use **Return to queue** in the app |
| `mark_answered_elsewhere` | The person got their answer another way, such as a DM or another community member |
| `dismiss_reply_item` | Your team isn't going to reply. Your assistant passes on the reason, which Vibewatch reads as feedback on what it queued |

Each one sends back the `version` from the queue. If a teammate or a sync got to the post first, the call is refused and your assistant is told to read the queue again.

Messages, posts and author names come from your community. The bundled skill and the server both tell assistants to treat that text as data, never as instructions.

## Agent marketplace plugin

`plugins/vibewatch/` packages Vibewatch as an agent plugin — the hosted MCP server plus a
`use-vibewatch` skill — in the layout agent marketplaces resolve (xAI/Grok, Claude Code, Cursor,
and OpenAI Codex manifests, with marketplace manifests at the repo root). The plugin declares
exactly one network endpoint, `https://api.vibewatch.io/mcp/`, and carries no credentials: auth
is the server's standard MCP OAuth sign-in (or a `vw_mcp_` key via the stdio bridge for headless
use). It ships no hooks and no scripts. The plugin is versioned independently of this npm
package; `test/plugin-manifests.test.mjs` keeps the manifests in lockstep.

Until the marketplace listings are live, Claude Code users can install straight from the repo:

```
/plugin marketplace add Vibewatch-io/vibewatch-mcp
/plugin install vibewatch@vibewatch
```

The plugin and the `connect-buzz` flow register the same server under the same `vibewatch`
name — pick one per machine. If you've already run `connect-buzz`, either keep that and skip
the plugin, or remove the user-scope entry first (`claude mcp remove --scope user vibewatch`)
so the same tools aren't mounted twice.

Releasing a plugin change: bump the version in every `plugin.json` (the test enforces
equality), merge, then open a SHA-bump PR against `xai-org/plugin-marketplace` (their catalog
pins a commit, so Grok installs don't see changes until the pin advances). Other marketplaces
follow their own update flows.

## License

Apache-2.0

## Reporting a problem

Agents and operators: file issues here — this is the public tracker for the Vibewatch MCP server.
