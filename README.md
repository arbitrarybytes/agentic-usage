# agentic-usage

See how much of your AI coding agent's budget you have left without asking for it.
This repo collects usage meters for agentic coding tools. Each one sits in the
tool's own UI and warns you before a run burns through your limits.

| Tool | Meter | Status |
|---|---|---|
| Claude Code (VS Code extension, CLI) | [`usage-meter`](claude-code/usage-meter/) | Available |
| Devin | – | Planned |
| Google Antigravity | – | Planned |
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

## Contributing

Each tool gets its own top-level folder (`claude-code/`, then `devin/`,
`antigravity/`, …). [AGENTS.md](AGENTS.md) covers the layout and the rules for
adding a meter.
