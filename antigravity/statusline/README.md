# usage-meter status line for the Antigravity CLI

The same dials as the Claude Code meter, drawn in the Antigravity CLI's
(`agy`) status line. To install it and see what it shows, read the
[main README](../../README.md#antigravity-cli-status-line).

## Files

| File | What it holds |
|---|---|
| `statusline.mjs` | the command agy runs: reads the payload on stdin, prints the status line |
| `meter.mjs` | agy's payload into dials: buckets, quota family, pace, run-out. Re-exports the shared bands, deltas and drawing from [`shared/meter.mjs`](../../shared/meter.mjs) |
| `state.mjs` | where the state file lives; reading and writing it come from [`shared/state.mjs`](../../shared/state.mjs) |
| `meter.test.mjs` | tests, run with `node --test antigravity/statusline/meter.test.mjs` |

## How agy runs it

agy runs the `statusLine` command from `~/.gemini/antigravity-cli/settings.json`
whenever its state changes, at most every 300 ms. It uses `sh -c`, or `cmd /c`
on Windows. It pipes the session's state to the command as JSON and shows what
the command prints. A run longer than 5 seconds is stopped, and 30 failures in
a row turn the status line off for the session, so the script never throws: on
input it can't read, it prints nothing.

## What it reads from the payload

| Field | Used for |
|---|---|
| `context_window.used_percentage` | the Context dial. agy measures it against its auto-compact point, so it can read higher than tokens ÷ window size |
| `model.id`, `model.display_name` | which quota buckets apply, and the caption under Context |
| `quota.<bucket>.remaining_fraction` | each limit's percent used |
| `quota.<bucket>.reset_in_seconds`, `reset_time` | the reset countdown and the pace tick |
| `quota.<bucket>.disabled` | buckets that don't apply right now are skipped |
| `terminal_width` | two rows where three columns fit, one dial to a row otherwise |

Bucket names come from captured payloads, not Google's docs:

- `gemini-5h` and `gemini-weekly` apply to Gemini models.
- `3p-5h` and `3p-weekly` apply to the others.

The payload doesn't give window lengths, so the meter reads them from the
name: `-5h` is 5 hours, `-weekly` is 7 days. A bucket with any other name is
drawn without a pace tick. Every field is optional: what's missing isn't drawn.

## Per-turn deltas

Because agy invokes the status line as a stateless command, `state.mjs` persists
the last observed quota percentages to `~/.gemini/antigravity-cli/usage-state.json`
(override with `AGENTIC_USAGE_STATE_FILE`, falls back to `os.tmpdir()`). When a
limit increases by at least `0.5` percentage points, its caption appends the
delta (for example, `out in 42m (+3%)`) for 5 minutes across redraws. Window
resets or drops clear the delta automatically.

- A saved bucket the status line hasn't seen for over an hour is not compared
  against: the usage since then wasn't one turn's. While agy is running, an
  unchanged bucket's `seenAt` is refreshed at most once a minute, so a long
  quiet stretch still measures the next turn.
- When a caption doesn't fit its column, `resets in` shortens to `resets` and
  then the caption is cut; the delta tag is kept whole.
- The file also records the model's quota family (`gemini` or `3p`), so the
  [panel](../panel/)'s fallback shows the same buckets.
- Writes use a temp file and a rename. If the rename fails, the temp file is
  deleted. All I/O errors are swallowed so the status line never fails.

## Windows setup

In `%USERPROFILE%\.gemini\antigravity-cli\settings.json`, write the path with
forward slashes and no extra quotes (agy invokes the command via `cmd /c`):

```json
{
  "statusLine": {
    "type": "command",
    "command": "node /absolute/path/to/agentic-usage/antigravity/statusline/statusline.mjs"
  }
}
```

## Develop

Pipe a payload in to see the output:

```sh
echo '{"context_window":{"used_percentage":14},"quota":{"gemini-5h":{"remaining_fraction":0.7,"reset_in_seconds":7200}},"terminal_width":100}' \
  | node antigravity/statusline/statusline.mjs
```

Run the tests before committing, including the shared ones:

```sh
node --test shared/*.test.mjs antigravity/*/*.test.mjs copilot/*/*.test.mjs
```

The colour bands and drawing live in `shared/meter.mjs`, used by this and the
Copilot status line. The pace and colour arithmetic is the same as in the
Claude Code plugin's `hooks/meter.ts`. A change to one should go to the other.
