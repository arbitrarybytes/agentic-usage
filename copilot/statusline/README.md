# usage-meter status line for the GitHub Copilot CLI

The same dials as the Claude Code and Antigravity meters, drawn in the GitHub
Copilot CLI status line. Zero dependencies; requires Node 18+.

## What the text means

| Text | Meaning |
|---|---|
| `resets in 1h 50m` | The time until the limit's window resets. It does not depend on your usage. It shows whenever the reset time is known. |
| `runs out in ~42m` | An estimate from your usage so far. It shows only if the limit would run out before the reset. |
| `limit reached` | The limit is at 100%. |

## Layouts

The examples use example figures.

`compact` is the default. It draws one row with small bars:

```text
Ctx █░░░░ 18%   Prem ███┃█ 82% resets in 10d · runs out in ~4d 9h   Chat █░┃░░ 20% resets in 14d
```

`text` draws one row without bars:

```text
Ctx 18% · Prem 82%, resets in 10d, runs out in ~4d 9h · Chat 20%, resets in 14d
```

`full` draws two rows: large bars, then captions:

```text
Context ██░░░░░░░░  18%   Premium ██████┃██░  82%                           Chat    ██░░░┃░░░░  20%
Claude Sonnet 4.5         resets in 10d · runs out in ~4d 9h   resets in 14d
```

`grouped` draws the limits as `compact` does. Above them it draws one context
bar. The context row is as wide as the widest row of the limits. The bar has at
least 5 cells and no pace tick:

```text
Ctx █████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 18%
Prem ███┃█ 82% resets in 10d · runs out in ~4d 9h   Chat █░┃░░ 20% resets in 14d
```

With no limit figures, `grouped` draws the context dial as `compact` does.

When a row does not fit the terminal, the meter first shortens the text:
`resets 1h 50m` and `out ~42m`. If the text still does
not fit, the dials wrap to more rows.
In the `full` layout, a narrow terminal gets one dial to a row.

The one-row layouts use the short labels `Ctx`, `Prem`, `Chat` and `Compl`.
Other buckets keep their full label. Only the `full` layout shows the model
name.

To choose a layout, add `--layout=compact`, `--layout=text`,
`--layout=full` or `--layout=grouped` to the status line command:

```json
"command": "node /absolute/path/to/agentic-usage/copilot/statusline/statusline.mjs --layout=full"
```

You can also set the `AGENTIC_USAGE_LAYOUT` environment variable to the layout
name before you start Copilot CLI. The `--layout` argument wins over the variable. An
unknown name gives `compact`.

If you use a `.cmd` wrapper file (see [Windows setup](#windows-setup)), add the
argument to the `node` line in that file.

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
| `model` | Caption under Context in the `full` layout (supports a string like `"claude-sonnet-4.5"` or `{ id, display_name }`) |
| `cost.total_premium_requests` | Session fallback on the Context dial (e.g. `1 req`, `4 reqs`) when no quota buckets are present. All layouts show it |
| `quota` / `quota_snapshots` | Optional plan-limit buckets (`premium_interactions`, `chat`, `completions`, or custom names) supporting `remaining_fraction`, `percent_remaining`, or `remaining` + `entitlement`. Skips `unlimited: true` and `disabled: true`. |
| `quota_reset_date_utc` / `quota_reset_date` | Fallback reset timestamp when a bucket does not supply its own |
| `terminal_width` | The width the layout must fit; 80 if missing |

## Optional local quota cache

The status line itself makes **zero network calls**. When stdin has neither
`quota` nor `quota_snapshots`, it checks `~/.copilot/usage-quota.json` (override
with `AGENTIC_USAGE_COPILOT_QUOTA_FILE`).

The status line ignores old figures in the cache:

- It ignores a cache file that was last written more than 24 hours ago. Run the
  command again to refresh the file.
- It ignores the whole cache when the top-level `quota_reset_date_utc` or
  `quota_reset_date` is in the past.
- It ignores a bucket when the reset date of that bucket (`reset_time`,
  `quota_reset_date_utc` or `quota_reset_date`) is in the past.

A bucket without `window_seconds` gets a window of one calendar month, which
ends at its reset date. A bucket that gives `reset_in_seconds` gets a window of
30 days.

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
| `AGENTIC_USAGE_LAYOUT` | `compact` | The layout: `compact`, `text`, `full` or `grouped`. The `--layout` argument wins |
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
