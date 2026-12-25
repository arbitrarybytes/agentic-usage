# Usage Meter Panel (MCP App prototype for Antigravity)

A zero-dependency Antigravity plugin that renders the Context, 5-hour, and
Weekly usage dials as graphical SVG gauges inside the Antigravity **side pane**
(`aux_pane`) or global sidebar view.

## Files

| File | What it holds |
|---|---|
| `plugin.json` | Antigravity plugin manifest |
| `mcp_config.json` | stdio MCP server configuration (`${PLUGIN_ROOT}/server.mjs`) |
| `server.mjs` | Zero-dependency MCP stdio server exposing `open_usage_meter`, `get_usage_snapshot`, `refresh_usage`, and `ui://usage-meter/app.html` |
| `snapshot.mjs` | Reads `agy usage --json` (when available) or falls back to the shared statusline state file |
| `ui-bundle.mjs` | Bundles separate `ui/app.html`, `ui/app.css`, and `ui/app.js` files into one self-contained MCP App HTML document at serve time |
| `ui/app.html`, `ui/app.css`, `ui/app.js` | Separate source files (no inline CSS/JS in the repo) implementing the SVG arc gauges and `postMessage` MCP App client |
| `panel.test.mjs` | Tests, run with `node --test antigravity/panel/panel.test.mjs` |

## Captions

Each gauge shows the same text as the [status line](../statusline/README.md#what-the-text-means).
`resets in …` is the time until the window resets. `runs out in ~…`
is an estimate from your usage so far. The panel does not cut the text.

## Setup

Because `snapshot.mjs` reuses `../statusline/meter.mjs` and
`../statusline/state.mjs`, keep the repository layout intact when loading the
plugin (for example, by symlinking or pointing your MCP config at your clone):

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

On Windows, use forward slashes in paths (for example,
`C:/path/to/agentic-usage/antigravity/panel/server.mjs`).

If you install this folder directly under `~/.gemini/config/plugins/usage-meter-panel`,
symlink the directory from the clone so the relative imports to `../statusline/`
continue to resolve.

## How the panel runs `agy`

The server searches only the absolute folders in `PATH` for `agy`. It does not
search its working folder. It runs `agy usage --json` from your home folder.
The time limit is 15 seconds. On Windows, a timeout stops `agy` and all the
processes that it started.

## Standalone UI preview

Open `antigravity/panel/ui/app.html` after bundling, or test the server over
stdio:

```sh
node --test antigravity/panel/panel.test.mjs
```

When the UI runs outside an MCP host it automatically renders example figures
in `preview` mode.

## Limitations

- Lives in the side pane / sidebar tab (`aux_pane` / `global`), not embedded
  directly above the prompt box.
- No host toast notifications; warnings appear in an in-pane alert banner and
  dial colours/captions.
- Live data depends on `agy usage --json` availability or the statusline state
  file (`AGENTIC_USAGE_STATE_FILE` or `~/.gemini/antigravity-cli/usage-state.json`).
  From the state file, the panel shows only buckets the status line saw in the
  last hour, whose window hasn't reset since, and that belong to the session's
  quota family. Otherwise it reports no data rather than old figures.
- A read from `agy usage --json` is saved to the same state file, so the panel
  and the status line measure per-turn deltas from the same baseline.
