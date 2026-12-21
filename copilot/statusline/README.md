# usage-meter status line for the GitHub Copilot CLI

The same dials as the Claude Code and Antigravity meters, drawn in the GitHub
Copilot CLI status line. Zero dependencies; requires Node 18+.

## Files

| File | What it holds |
|---|---|
| `statusline.mjs` | the command Copilot CLI runs: reads JSON on stdin, merges optional local quota cache, prints the status line |
| `meter.mjs` | Copilot's payload into dials: quota shapes, context, pace, run-out. Re-exports the shared bands, deltas and drawing from [`shared/meter.mjs`](../../shared/meter.mjs) |
| `state.mjs` | where the state file lives, and the optional quota cache; reading and writing state come from [`shared/state.mjs`](../../shared/state.mjs) |
| `meter.test.mjs` | tests, run with `node --test copilot/statusline/meter.test.mjs` |

## Setup

Add the `statusLine` command to `~/.copilot/config.json` (some CLI versions use
`~/.copilot/settings.json`):

```json
{
  "experimental": true,
  "statusLine": {
    "type": "command",
    "command": "node /absolute/path/to/agentic-usage/copilot/statusline/statusline.mjs",
    "padding": 0
  }
}
```

### Windows setup

Use forward slashes with no extra quotes in `%USERPROFILE%\.copilot\config.json`
(or `settings.json`):

```json
{
  "experimental": true,
  "statusLine": {
    "type": "command",
    "command": "node /absolute/path/to/agentic-usage/copilot/statusline/statusline.mjs",
    "padding": 0
  }
}
```

If your Copilot CLI build invokes the command through PowerShell or has trouble
passing arguments, wrap it in a `.cmd` file (for example,
`copilot-statusline.cmd`) containing:

```cmd
@echo off
node C:\absolute\path\to\agentic-usage\copilot\statusline\statusline.mjs
```

and point `command` at that `.cmd` file.

## Supported stdin fields

Every field is optional; missing fields are skipped.

| Field | Used for |
|---|---|
| `context_window` | Context dial via `used_percentage`, or computed from `current_context_tokens` / `last_call_input_tokens` divided by `context_window_size` / `displayed_context_limit` |
| `model` | Caption under Context (supports a string like `"claude-sonnet-4.5"` or `{ id, display_name }`) |
| `cost.total_premium_requests` | Session fallback in the Context caption (e.g. `1 req`, `4 reqs`) when no quota buckets are present |
| `quota` / `quota_snapshots` | Optional plan-limit buckets (`premium_interactions`, `chat`, `completions`, or custom names) supporting `remaining_fraction`, `percent_remaining`, or `remaining` + `entitlement`. Skips `unlimited: true` and `disabled: true`. |
| `quota_reset_date_utc` / `quota_reset_date` | Fallback reset timestamp when a bucket does not supply its own |
| `terminal_width` | Two rows where columns fit, one dial per row when narrow |

## Optional local quota cache

The status line itself makes **zero network calls**. When stdin has neither
`quota` nor `quota_snapshots`, it checks `~/.copilot/usage-quota.json` (override
with `AGENTIC_USAGE_COPILOT_QUOTA_FILE`).

You can populate that cache with the GitHub CLI:

```sh
gh api copilot_internal/user > ~/.copilot/usage-quota.json
```

In PowerShell:

```powershell
gh api copilot_internal/user | Set-Content -Encoding utf8 "$HOME/.copilot/usage-quota.json"
```

> **Note:** `copilot_internal/user` is an undocumented internal endpoint and may
> change or be unavailable depending on your plan and Copilot CLI version.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `AGENTIC_USAGE_COPILOT_STATE_FILE` | `~/.copilot/usage-state.json` | Where per-turn delta state is persisted (falls back to `os.tmpdir()`) |
| `AGENTIC_USAGE_COPILOT_QUOTA_FILE` | `~/.copilot/usage-quota.json` | Optional local quota snapshot JSON cache |
| `NO_COLOR` | unset | Disables ANSI colour output when present |
| `TERM` | – | `dumb` also disables ANSI colour output |

## VS Code GitHub Copilot

VS Code does not expose a public Extension API for live GitHub Copilot token or
quota counts, so this meter targets the Copilot CLI status line only.

## Develop

Pipe a payload in to preview the output:

```sh
echo '{"model":"claude-sonnet-4.5","context_window":{"used_percentage":24},"cost":{"total_premium_requests":4},"terminal_width":100}' \
  | node copilot/statusline/statusline.mjs
```

Run the tests, including the shared ones:

```sh
node --test shared/*.test.mjs antigravity/*/*.test.mjs copilot/*/*.test.mjs
```
