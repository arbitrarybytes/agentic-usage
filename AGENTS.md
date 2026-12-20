# AGENTS.md

Usage meters for agentic coding tools. One folder per tool, one subfolder per
meter.

## Layout

```
.claude-plugin/marketplace.json   Claude Code marketplace: lists every Claude Code plugin here
claude-code/<plugin>/             a Claude Code plugin (hooks module, manifest, type contract)
antigravity/statusline/           the Antigravity CLI (agy) status line: a Node script, no dependencies
devin/, vscode/                   future meters, one folder per tool
docs/images/                      screenshots and renders the README shows
```

- A new Claude Code plugin needs an entry in `.claude-plugin/marketplace.json`
  whose `source` is its folder, and its `name` must match the `name` in the
  plugin's `.claude-plugin/plugin.json`.
- A meter for another tool lives in that tool's folder with its own README
  section. Don't share code between tools unless at least two of them use it;
  then it goes in a `shared/` folder.

## Shared behaviour across meters

Every meter should show the same three things, so people switching tools read
them the same way:

- context used, as a percentage of the window
- each plan limit used, as a percentage, with the time it resets
- a warning when the current pace would run out before the reset

Colour bands: green below 70%, amber from 70% or 10 points ahead of pace, red
from 90%.

## Claude Code plugins

- Check a plugin with `claude plugin validate claude-code/<plugin>`.
- Type-check it with `tsc -p claude-code/<plugin>` once Claude Code has loaded
  it, because loading writes the API types into `.claude-plugin/types/`.
- Never commit `.claude-plugin/types/`: Claude Code generates it, and it lists
  the MCP tools connected on the author's machine.
- Values kept in `$.state` are declared in the plugin's `types/index.d.ts`.
  Change the shape tag when a value's shape changes.

## Before committing

- No personal data: no real names, emails, home-directory paths, usernames,
  hostnames or tokens in code, docs or images. Examples use placeholders such
  as `/absolute/path/to/agentic-usage`.
- Screenshots show example figures, never a real account's.
- Commits use the GitHub noreply address.
