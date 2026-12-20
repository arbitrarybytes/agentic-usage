# usage-meter status line for the Antigravity CLI

The same dials as the Claude Code meter, drawn in the Antigravity CLI's
(`agy`) status line. To install it and see what it shows, read the
[main README](../../README.md#antigravity-cli-status-line).

## Files

| File | What it holds |
|---|---|
| `statusline.mjs` | the command agy runs: reads the payload on stdin, prints the status line |
| `meter.mjs` | the arithmetic and layout: pace, run-out, colour bands, captions, bars |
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

## Develop

Pipe a payload in to see the output:

```sh
echo '{"context_window":{"used_percentage":14},"quota":{"gemini-5h":{"remaining_fraction":0.7,"reset_in_seconds":7200}},"terminal_width":100}' \
  | node antigravity/statusline/statusline.mjs
```

Run the tests before committing:

```sh
node --test antigravity/statusline/meter.test.mjs
```

The pace and colour arithmetic is the same as in the Claude Code plugin's
`hooks/meter.ts`. A change to one should go to the other.
