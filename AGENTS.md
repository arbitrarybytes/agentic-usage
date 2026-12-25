# AGENTS.md

Usage meters for agentic coding tools. One folder per tool, one subfolder per
meter.

## Layout

```
.claude-plugin/marketplace.json   Claude Code marketplace: lists every Claude Code plugin here
claude-code/<plugin>/             a Claude Code plugin (hooks module, manifest, type contract)
antigravity/statusline/           the Antigravity CLI (agy) status line: a Node script, no dependencies
antigravity/panel/                the Antigravity App aux_pane MCP App prototype: Node stdio server + UI, no dependencies
copilot/statusline/               the GitHub Copilot CLI status line: a Node script, no dependencies
shared/                           code the terminal meters share: bands, durations, deltas, drawing, state file I/O
devin/, vscode/                   future meters, one folder per tool
docs/                             the landing page (index.html, app.js, styles.css): GitHub Pages serves it from main /docs
docs/images/                      screenshots and renders the README and landing page show
```

- A new Claude Code plugin needs an entry in `.claude-plugin/marketplace.json`
  whose `source` is its folder, and its `name` must match the `name` in the
  plugin's `.claude-plugin/plugin.json`.
- A meter for another tool lives in that tool's folder with its own README
  section. Don't share code between tools unless at least two of them use it;
  then it goes in a `shared/` folder. The agy and Copilot status lines share
  `shared/meter.mjs` and `shared/state.mjs`; each tool's `meter.mjs` only turns
  its payload into dials, and re-exports what its callers need.
- Run the Node tests with
  `node --test shared/*.test.mjs antigravity/*/*.test.mjs copilot/*/*.test.mjs`.

## Shared behaviour across meters

Every meter should show the same three things, so people switching tools read
them the same way:

- context used, as a percentage of the window
- each plan limit used, as a percentage, with the time it resets
- a warning when the current pace would run out before the reset

Colour bands: green below 70%, amber from 70% or 10 points ahead of pace, red
from 90%. The radial dials of the Claude Code plugin (VS Code, desktop, mobile)
use their own pastel scale: green below 50%, yellow from 50%, red from 80%.

One term for one thing in every meter's text:

- `resets in …` is the time until the limit's window resets. It shows whenever
  the reset time is known.
- `runs out in ~…` is the estimate from the usage so far. It is
  added beside the reset time, never in place of it.
- `limit reached` is 100%.
- The radial dials put the figure first: `4h 47m to reset`, `~42m to limit`.

The status lines have four layouts: `compact` (the default, one row with small
bars), `full` (large bars with captions), `text` (one row without bars) and
`grouped` (the limits on one row, and above them a context bar as wide as that
row).

The Claude Code plugin has two: `default` (one row of dials) and `grouped` (the
5-hour and Weekly dials, and below them one context line as wide as both). It
draws radial dials where the surface draws graphics, and small bars in the
terminal.

Never remove an entry from `renames` in `.claude-plugin/marketplace.json`: it
moves old installs to a plugin's new name.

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
