# usage-meter for Claude Code

Context, 5-hour and weekly usage dials above the Claude Code prompt, with
burn-rate alerts. To install it and see what it shows, read the
[main README](../../README.md#claude-code-usage-meter).

## Files

| File | What it holds |
|---|---|
| `.claude-plugin/plugin.json` | the manifest: name, version, the type contract's path |
| `hooks/hooks.json` | the hooks module to load |
| `hooks/register.tsx` | the meter: usage readings, the dials, the toasts |
| `hooks/meter.ts` | the arithmetic: pace, run-out, colour bands, captions, alerts |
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
