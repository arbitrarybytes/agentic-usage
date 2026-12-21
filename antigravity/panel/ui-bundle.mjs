// Assembles the single self-contained HTML document required by MCP App CSP
// (`text/html;profile=mcp-app`) from separate HTML, CSS, and JS source files.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'ui')

export function buildAppHtml(uiDir = UI_DIR) {
  const html = readFileSync(join(uiDir, 'app.html'), 'utf8')
  const css = readFileSync(join(uiDir, 'app.css'), 'utf8')
  const js = readFileSync(join(uiDir, 'app.js'), 'utf8')

  return html
    .replace('<!-- STYLE -->', () => `<style>\n${css}\n</style>`)
    .replace('<!-- SCRIPT -->', () => `<script>\n${js}\n</script>`)
}
