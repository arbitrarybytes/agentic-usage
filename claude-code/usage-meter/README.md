# usage-meter for Claude Code

Context, 5-hour and weekly usage dials above the Claude Code prompt, with
burn-rate alerts. To install it and see what it shows, read the
[main README](../../README.md#claude-code-usage-meter).

## What the text means

Each dial shows the percentage used. The 5-hour, Weekly and Spend dials also
show text about the limit.

| Text | Meaning |
|---|---|
| `resets in 1h 50m` | The time until the limit's window resets. It shows whenever Claude Code reports a reset time. |
| `runs out in ~42m` | An estimate from the usage so far. The `~` marks it. If you continue to use the limit at the same rate, it runs out in about this time. It shows only for the 5-hour and Weekly limits, and only if that time comes before the reset. |
| `limit reached` | The limit is at 100% or more. |
| `window reset` | The reset time passed and no new figure arrived yet. The dial shows 0%. |

The Context dial shows the tokens used of the window, for example
`130k of 1M`. Only the `full` layout shows this text.

If a new measurement has no figure for a dial, the dial keeps the last figure.

## Layouts

The `layout` option sets how the band draws. The examples use example figures.

`compact` is the default. In the terminal, it draws one row with small bars:

```text
Ctx █░░░░ 13%   5h ███┃█ 82% resets in 1h 50m · runs out in ~42m   Week █┃░░░ 20% resets in 5d
```

On the desktop, VS Code and mobile surfaces, `compact` draws one row of small
radial dials. Each dial shows the percentage inside it, and a tick marks the
pace. The limit's text is under its name. If the panel is too narrow, the dials
wrap to more rows.

`grouped` draws two rows. The limit dials are on the second row, as in
`compact`. The context bar is on the first row, and it is as wide as the second
row:

```text
Ctx ██████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 13%
5h ███┃█ 82% resets in 1h 50m · runs out in ~42m   Week █┃░░░ 20% resets in 5d
```

If the second row is wider than the terminal, `grouped` shortens the text to
`resets 1h 50m · out ~42m`. If the row still does not fit, it wraps, and the
context row is as wide as the band.

On the desktop, VS Code and mobile surfaces, the context bar fills the width of
the limit dials. These surfaces do not shorten the text.

`full` draws two rows in the terminal. The other surfaces show large gauges.

```text
Context ██░░░░░░░░  13%   5-hour  ██████┃██░  82%               Weekly  ██┃░░░░░░░  20%
130k of 1M                resets in 1h 50m · runs out in ~42m   resets in 5d
```

`text` draws one row without bars:

```text
Ctx 13% · 5h 82%, resets in 1h 50m, runs out in ~42m · Week 20%, resets in 5d
```

In a narrow terminal, the dials wrap to more rows.

To change the layout:

1. Type `/config` in Claude Code.
2. Find the `Band layout` setting of usage-meter.
3. Select `compact`, `grouped`, `full` or `text`.

## Files

| File | What it holds |
|---|---|
| `.claude-plugin/plugin.json` | the manifest: name, version, the type contract's path, the `layout` option |
| `hooks/hooks.json` | the hooks module to load |
| `hooks/register.tsx` | the meter: usage readings, the dials, the toasts |
| `hooks/meter.ts` | the arithmetic: pace, run-out, colour bands, captions, layout text, alerts |
| `hooks/gauge.ts` | the radial dials that the desktop, VS Code and mobile surfaces draw |
| `types/index.d.ts` | the shape of the state the meter keeps for the session |
| `tests/usage-meter.test.tsx` | tests, run with `claude plugin test claude-code/usage-meter` |
| `tsconfig.json` | type-checking, once Claude Code has loaded the plugin and written `.claude-plugin/types/` |

## Develop

Run Claude Code with the folder loaded:

```sh
claude --plugin-dir claude-code/usage-meter
```

Claude Code reloads the plugin after each turn that edits it. Before
committing, run `claude plugin validate claude-code/usage-meter` and
`claude plugin test claude-code/usage-meter`.
