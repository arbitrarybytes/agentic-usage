# agentic-usage for Claude Code

Context, 5-hour and weekly usage dials above the Claude Code prompt, with
burn-rate alerts. To install it and see what it shows, read the
[main README](../../README.md#claude-code-agentic-usage).

To install it from a Claude Code session, type:

```text
/plugin install agentic-usage --marketplace arbitrarybytes/agentic-usage
```

Before version 0.4.1, the name of this plugin was `usage-meter`. To move an old
install to the new name, run:

```sh
claude plugin marketplace remove agentic-usage
claude plugin install agentic-usage --marketplace arbitrarybytes/agentic-usage
```

This sets the layout to `default`.

## What the text means

Each dial shows the percentage used. The 5-hour, Weekly and Spend dials also
show text about the limit. The terminal and the radial dials use different
words for the same figures.

| Terminal | Radial dials | Meaning |
|---|---|---|
| `resets in 1h 50m` | `1h 50m to reset` | The time until the limit's window resets. It shows whenever Claude Code reports a reset time. |
| `runs out in ~42m` | `~42m to limit` | An estimate from the usage so far. The `~` marks it. If you continue to use the limit at the same rate, it runs out in about this time. It shows only for the 5-hour and Weekly limits, and only if that time comes before the reset. |
| `limit reached` | `Limit reached` | The limit is at 100% or more. |
| `window reset` | `Window reset` | The reset time passed and no new figure arrived yet. The dial shows 0%. |

The Context dial shows the tokens used of the window, for example
`130k / 1M`. The terminal does not show this text.

If a new measurement has no figure for a dial, the dial keeps the last figure.

## Layouts

The `layout` option sets how the band draws. The examples use example figures.

`default` draws one row with the context, 5-hour and Weekly dials. In the
terminal, each dial is a small bar:

```text
Ctx █░░░░ 13%   5h ███┃█ 82% resets in 1h 50m · runs out in ~42m   Week █┃░░░ 20% resets in 5d
```

`grouped` draws the 5-hour and Weekly dials, and below them one context line as
wide as both:

```text
5h ███┃█ 82% resets in 1h 50m · runs out in ~42m   Week █┃░░░ 20% resets in 5d
Ctx ██████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 13%
```

If the row of limits is wider than the terminal, `grouped` shortens the text to
`resets 1h 50m · out ~42m`. If a row still does not fit, it wraps.

### Radial dials

The desktop, VS Code and mobile surfaces draw radial dials. Each dial has ten
segments, with the percentage inside and the name below. The figures are beside
the dial. A tick marks the pace, to the nearest 5%. If the panel is too narrow,
the dials wrap to more rows.

In `grouped`, the context line has the name, the percentage, a bar and the
tokens. The bar is a dial made flat: the same ten segments and colours, in an
outlined rectangle.

These surfaces use pastel colours: green below 50%, yellow from 50% and red
from 80%. When the drawing changes, the used segments light up one after the
other. From 80%, the last segment pulses three times. If your system asks for
reduced motion, the dials do not move.

To change the layout:

1. Type `/config` in Claude Code.
2. Find the `Band layout` setting of Agentic Usage.
3. Select `default` or `grouped`.

## Files

| File | What it holds |
|---|---|
| `.claude-plugin/plugin.json` | the manifest: name, version, the type contract's path, the `layout` option |
| `hooks/hooks.json` | the hooks module to load |
| `hooks/register.tsx` | the meter: usage readings, the dials, the toasts |
| `hooks/meter.ts` | the arithmetic: pace, run-out, colour bands, captions, layout text, alerts |
| `hooks/gauge.ts` | the radial dial and the bar that the desktop, VS Code and mobile surfaces draw |
| `types/index.d.ts` | the shape of the state the meter keeps for the session |
| `tests/agentic-usage.test.tsx` | tests, run with `claude plugin test claude-code/agentic-usage` |
| `tsconfig.json` | type-checking, once Claude Code has loaded the plugin and written `.claude-plugin/types/` |

## Develop

Run Claude Code with the folder loaded:

```sh
claude --plugin-dir claude-code/agentic-usage
```

Claude Code reloads the plugin after each turn that edits it. Before
committing, run `claude plugin validate claude-code/agentic-usage` and
`claude plugin test claude-code/agentic-usage`.
