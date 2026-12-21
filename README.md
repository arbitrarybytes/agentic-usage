# agentic-usage

See how much of your AI coding agent's budget you have left without asking for it.
This repo collects usage meters for agentic coding tools. Each one sits in the
tool's own UI and warns you before a run burns through your limits.

| Tool | Meter | Status |
|---|---|---|
| Claude Code (VS Code extension, CLI) | [`usage-meter`](claude-code/usage-meter/) | Available |
| GitHub Copilot CLI | [status line](copilot/statusline/) | Available (experimental) |
| GitHub Copilot (VS Code) | – | Planned (API limited) |
| Google Antigravity CLI (`agy`) | [status line](antigravity/statusline/) | Available |
| Google Antigravity IDE | [panel](antigravity/panel/) | Prototype (`aux_pane`) |
| Devin | – | Planned |
| Other VS Code agents | – | Planned |

## Claude Code: usage-meter

A band above the prompt box with three dials:

![usage-meter in a light theme](docs/images/band-light.png)
![usage-meter in a dark theme](docs/images/band-dark.png)

- **Context**: how full the context window is, in tokens.
- **5-hour** and **Weekly**: how much of each plan limit you've used.
  - The grey tick marks how far through the window you are. Segments past the
    tick mean you're using the limit faster than the clock.
  - The caption says when the limit resets, or `out in …` (amber or red) if
    your current pace runs out before then.
- **Colours**: green below 70%, amber from 70% (or when you're 10 points ahead
  of pace), red from 90%.

It also shows a toast when:

- a limit crosses 80% or 90%
- you're burning a limit well ahead of pace
- a single turn uses 3% or more of the 5-hour limit
- a heavy model (Opus, Fable) is working over 40% or more of the context
- the context passes 85%
- a subagent starts on a heavy model

The 5-hour and Weekly dials need the limit figures Claude Code reports for
Claude subscription plans (Pro, Max). With an API key you see the Context dial
only.

### Set it up in VS Code

You need the [Claude Code extension for VS Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code)
and the `claude` CLI on your `PATH`, both on a recent release. The meter was
built on Claude Code 2.1.353.

1. In VS Code, open the integrated terminal (**Terminal → New Terminal**).
2. Install the meter for your user, so it loads in every project:

   ```sh
   claude plugin install usage-meter --marketplace arbitrarybytes/agentic-usage
   ```

   Answer `y` when it asks to add the `arbitrarybytes/agentic-usage`
   marketplace, then press Enter to pick the **user** scope.
3. Open the Claude Code panel and start a new session. The band appears above
   the prompt box once Claude Code reports its first usage figures, usually
   after your first message.

From a Claude Code session in a terminal, the same install is one line at the
prompt:

```text
/plugin install usage-meter --marketplace arbitrarybytes/agentic-usage
```

The VS Code panel and the desktop app draw the dials as graphics. A terminal
session draws the same figures as two rows of text bars.

### Run it from a clone instead

If you'd rather run the code straight from your copy of this repo, clone it
and point Claude Code at the plugin folder in `~/.claude/settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "/absolute/path/to/agentic-usage/claude-code/usage-meter"
  }
}
```

Use either the clone or the marketplace install, not both. With both, you get
two bands.

### Update or remove

```sh
claude plugin update usage-meter
claude plugin uninstall usage-meter
```

## Antigravity CLI: status line

The same three dials in the Antigravity CLI's status line, as two rows of text
bars:

```text
Context ██░░░░░░░░  14%   5-hour  ██████┃██░  82%   Weekly  ██┃░░░░░░░  20%
Gemini 4 Argon (Medium)   out in 42m                resets in 5d
```

<img width="1591" height="621" alt="usage-meter status line in the Antigravity CLI, with Context, 5-hour and Weekly bars" src="https://github.com/user-attachments/assets/cdd05060-c261-4cf5-acbf-827b79e7dc05" />


- **Context**: how full the context window is. agy measures it against its
  auto-compact point, so it fills sooner than the window size suggests.
- **5-hour** and **Weekly**: the quota for the model you're on. Gemini models
  draw on agy's Gemini buckets, other models on its third-party buckets.
- The tick, the `out in …` caption and the colours work as in the Claude Code
  meter. In a terminal narrower than about 75 columns, each dial gets its own row.
- **Per-turn deltas**: when a limit jumps by at least 0.5 points, its caption
  appends the change (for example, `out in 42m (+3%)`) for 5 minutes across
  redraws. A long caption is shortened before the delta is. State is kept in
  `~/.gemini/antigravity-cli/usage-state.json` (override with
  `AGENTIC_USAGE_STATE_FILE`). A figure saved more than an hour ago isn't
  compared against, so the first redraw after a break doesn't show the whole
  break's usage as one turn's.
- `NO_COLOR` or `TERM=dumb` turns off the ANSI colours.

There are no toasts: agy gives a status line no way to raise one, so the
warnings are in the captions and colours.

### Set it up

You need [Node.js](https://nodejs.org/) 18 or later on your `PATH`, and a
recent Antigravity CLI.

1. Clone this repository.
2. Add a `statusLine` to `~/.gemini/antigravity-cli/settings.json`
   (`%USERPROFILE%\.gemini\antigravity-cli\settings.json` on Windows), with
   the path to your clone:

   ```json
   {
     "statusLine": {
       "type": "command",
       "command": "node /absolute/path/to/agentic-usage/antigravity/statusline/statusline.mjs"
     }
   }
   ```

   On Windows, write the path with forward slashes and no quotes, such as
   `node C:/path/to/agentic-usage/antigravity/statusline/statusline.mjs`:
   agy runs it with `cmd /c`.
3. Start `agy`. The bars appear once agy reports its first figures.

To keep agy's own status bar as well, add `"stack_with_default": true` to the
`statusLine` object, and the meter shows below it. `/statusline off` and
`/statusline on` pause and resume it.

To update, `git pull` in your clone. To remove it, run `/statusline reset` or
delete the `statusLine` block.

## Google Antigravity IDE: panel

A zero-dependency MCP App prototype in [`antigravity/panel/`](antigravity/panel/)
that renders the Context, 5-hour, and Weekly dials as SVG gauges in the
Antigravity side pane (`aux_pane`) or global sidebar.

It tries `agy usage --json` first and falls back to the status line's state
file (`AGENTIC_USAGE_STATE_FILE` or
`~/.gemini/antigravity-cli/usage-state.json`). From the state file it shows
only figures the status line saw in the last hour, for limits whose window
hasn't reset since, from the quota family of the model you're on. With
nothing that current, it says there's no data rather than show old numbers.

Add it to your MCP config, keeping the repository layout intact so relative
imports to `../statusline/` resolve:

```json
{
  "mcpServers": {
    "usage-meter": {
      "command": "node",
      "args": ["/absolute/path/to/agentic-usage/antigravity/panel/server.mjs"]
    }
  }
}
```

On Windows, use forward slashes (for example,
`C:/path/to/agentic-usage/antigravity/panel/server.mjs`). See
[`antigravity/panel/README.md`](antigravity/panel/README.md) for details,
limitations, and tests.

## GitHub Copilot CLI: status line

A zero-dependency Node.js 18+ ESM status line in
[`copilot/statusline/`](copilot/statusline/) for the GitHub Copilot CLI:

```text
Context ██░░░░░░░░  18%   Premium ██████┃██░  82%   Chat    ██┃░░░░░░░  20%
Claude Sonnet 4.5         out in 42m (+3%)          resets in 14d
```

Because Copilot CLI does not always include quota limits directly in its
status-line payload, the meter uses a 3-tier offline strategy:

1. **Payload quota**: reads `quota` or `quota_snapshots` directly if present.
2. **Local quota cache**: reads optional `~/.copilot/usage-quota.json`
   (override with `AGENTIC_USAGE_COPILOT_QUOTA_FILE`).
3. **Session fallback**: when neither is available, shows session
   `cost.total_premium_requests` alongside Context and model info.

Per-turn deltas are tracked across redraws, as in the agy status line
(override state location with `AGENTIC_USAGE_COPILOT_STATE_FILE`). `NO_COLOR`
or `TERM=dumb` turns off the colours.

### Set it up

You need [Node.js](https://nodejs.org/) 18 or later on your `PATH`.

1. Clone this repository.
2. Configure `~/.copilot/config.json` with `"experimental": true` and the
   path to your clone:

   ```json
   {
     "experimental": true,
     "statusLine": {
       "type": "command",
       "command": "node /absolute/path/to/agentic-usage/copilot/statusline/statusline.mjs"
     }
   }
   ```

   On Windows, use forward slashes (for example,
   `node C:/path/to/agentic-usage/copilot/statusline/statusline.mjs`).

> **Note:** GitHub Copilot inside VS Code does not currently expose a public
> extension API for live context-window or quota-limit data, so a VS Code
> meter remains planned.

See [`copilot/statusline/README.md`](copilot/statusline/README.md) for
payload details, cache format, and tests.

## Contributing

Each tool gets its own top-level folder (`claude-code/`, `antigravity/`,
`copilot/`, `devin/`), and the documentation and landing page live in
[`docs/`](docs/). Code the agy and Copilot status lines share lives in
[`shared/`](shared/). [AGENTS.md](AGENTS.md) covers the layout and the rules
for adding a meter.

The Node meters have no dependencies. Run their tests with:

```sh
node --test shared/*.test.mjs antigravity/*/*.test.mjs copilot/*/*.test.mjs
```
