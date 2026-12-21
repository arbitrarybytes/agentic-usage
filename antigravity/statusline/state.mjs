// Where the Antigravity status line keeps its state between runs, so it can
// show per-turn usage deltas. Reading and writing are shared with the other
// meters, in shared/state.mjs.

import { resolveStateFile as resolveFrom } from '../../shared/state.mjs'

export { readState, writeState } from '../../shared/state.mjs'

/**
 * The state file: `AGENTIC_USAGE_STATE_FILE` when set, else
 * `~/.gemini/antigravity-cli/usage-state.json`, else a file in the temp folder.
 */
export function resolveStateFile(env = process.env) {
  return resolveFrom(env, {
    envVar: 'AGENTIC_USAGE_STATE_FILE',
    homeParts: ['.gemini', 'antigravity-cli', 'usage-state.json'],
    tmpName: 'agentic-usage-state.json',
  })
}
