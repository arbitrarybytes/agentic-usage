// Zero-dependency MCP App client for the Antigravity Usage Meter side pane.
// Speaks JSON-RPC 2.0 over `window.parent.postMessage` (SEP-1865 / ext-apps).

(() => {
  const BAND_HEX = { green: '#2E9E6A', amber: '#D99A2B', red: '#E0544B' }
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const REFRESH_MS = 30_000

  const gridEl = document.getElementById('dials-grid')
  const emptyEl = document.getElementById('empty-state')
  const alertEl = document.getElementById('alert-banner')
  const badgeEl = document.getElementById('source-badge')
  const updatedEl = document.getElementById('updated-at')
  const refreshBtn = document.getElementById('refresh-btn')

  let nextId = 1
  const pending = new Map()
  const isHosted = window.parent && window.parent !== window

  function applyHostStyles(ctx) {
    if (!ctx || typeof ctx !== 'object') return
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      document.documentElement.dataset.theme = ctx.theme
    }
    const vars = ctx.styles && ctx.styles.variables
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) {
        if (k.startsWith('--') && typeof v === 'string') {
          document.documentElement.style.setProperty(k, v)
        }
      }
    }
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v))
    }
    return el
  }

  function buildGaugeSvg(dial) {
    const cx = 70
    const cy = 72
    const r = 52
    const xy = (deg, radius = r) => {
      const a = (deg * Math.PI) / 180
      return [cx + radius * Math.cos(a), cy - radius * Math.sin(a)]
    }
    const filled = Math.min(10, Math.ceil((dial.percent || 0) / 10))
    const color = BAND_HEX[dial.band] || BAND_HEX.green

    const svg = svgEl('svg', {
      class: 'dial-svg',
      viewBox: '0 0 140 84',
      role: 'img',
      'aria-label': `${dial.label} ${dial.percent}%`,
    })

    const trackGroup = svgEl('g', {
      fill: 'none',
      'stroke-width': 14,
      stroke: 'rgba(138, 138, 138, 0.30)',
    })
    const activeGroup = svgEl('g', {
      fill: 'none',
      'stroke-width': 14,
      stroke: color,
    })

    for (let i = 0; i < 10; i++) {
      const from = 180 - i * 18 - 2.2
      const to = 180 - (i + 1) * 18 + 2.2
      const [x1, y1] = xy(from)
      const [x2, y2] = xy(to)
      const path = svgEl('path', {
        d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      })
      if (i < filled) activeGroup.appendChild(path)
      else trackGroup.appendChild(path)
    }

    svg.appendChild(trackGroup)
    svg.appendChild(activeGroup)

    if (typeof dial.pace === 'number' && Number.isFinite(dial.pace)) {
      const deg = 180 - Math.min(100, Math.max(0, dial.pace)) * 1.8
      const [x1, y1] = xy(deg, r - 13)
      const [x2, y2] = xy(deg, r + 12)
      svg.appendChild(
        svgEl('line', {
          x1: x1.toFixed(2),
          y1: y1.toFixed(2),
          x2: x2.toFixed(2),
          y2: y2.toFixed(2),
          stroke: '#6B7280',
          'stroke-width': 4,
          'stroke-linecap': 'round',
        }),
      )
    }

    const text = svgEl('text', {
      x: cx,
      y: cy - 2,
      'text-anchor': 'middle',
      fill: color,
      'font-family': 'system-ui, -apple-system, sans-serif',
      'font-weight': 700,
      'font-size': 30,
    })
    text.textContent = String(dial.percent ?? 0)
    const unit = svgEl('tspan', { 'font-size': 15, dx: 2 })
    unit.textContent = '%'
    text.appendChild(unit)
    svg.appendChild(text)

    return svg
  }

  function renderSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return

    badgeEl.textContent = snapshot.source || 'none'
    if (snapshot.updatedAt) {
      const dt = new Date(snapshot.updatedAt)
      updatedEl.textContent = Number.isNaN(dt.getTime())
        ? snapshot.updatedAt
        : `Updated ${dt.toLocaleTimeString()}`
    }

    const dials = Array.isArray(snapshot.dials) ? snapshot.dials : []
    gridEl.textContent = ''

    if (!snapshot.available || dials.length === 0) {
      emptyEl.hidden = false
      emptyEl.textContent =
        snapshot.reason || 'No usage data yet. Run a turn in agy or refresh once quota data is available.'
      alertEl.hidden = true
      return
    }

    emptyEl.hidden = true

    const warnings = dials.filter(d => d.isWarning || d.band === 'red')
    if (warnings.length > 0) {
      const severe = warnings.some(d => d.band === 'red')
      alertEl.hidden = false
      alertEl.className = severe ? 'alert-banner band-red' : 'alert-banner'
      alertEl.textContent = warnings
        .map(d => `${d.label} at ${d.percent}%${d.caption ? ` — ${d.caption}` : ''}`)
        .join('; ')
    } else {
      alertEl.hidden = true
    }

    for (const dial of dials) {
      const card = document.createElement('article')
      card.className = 'dial-card'
      card.appendChild(buildGaugeSvg(dial))

      const label = document.createElement('div')
      label.className = 'dial-label'
      label.textContent = dial.label || dial.id
      card.appendChild(label)

      const cap = document.createElement('div')
      cap.className = dial.isWarning
        ? `dial-caption warning band-${dial.band || 'amber'}`
        : 'dial-caption'
      cap.textContent = dial.caption || ''
      card.appendChild(cap)

      gridEl.appendChild(card)
    }
  }

  function sendRequest(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!isHosted) {
        reject(new Error('No MCP host available'))
        return
      }
      const id = nextId++
      pending.set(id, { resolve, reject })
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*')
    })
  }

  function sendNotification(method, params = {}) {
    if (!isHosted) return
    window.parent.postMessage({ jsonrpc: '2.0', method, params }, '*')
  }

  async function refresh(toolName = 'get_usage_snapshot') {
    if (!isHosted) return
    refreshBtn.disabled = true
    try {
      const result = await sendRequest('tools/call', { name: toolName, arguments: {} })
      if (result && result.structuredContent) {
        renderSnapshot(result.structuredContent)
      }
    } catch {
      badgeEl.textContent = 'error'
    } finally {
      refreshBtn.disabled = false
    }
  }

  window.addEventListener('message', event => {
    const msg = event.data
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return

    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message || 'RPC error'))
      else resolve(msg.result)
      return
    }

    if (msg.method === 'ui/notifications/tool-result' && msg.params) {
      if (msg.params.structuredContent) renderSnapshot(msg.params.structuredContent)
    } else if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
      applyHostStyles(msg.params)
    }
  })

  refreshBtn.addEventListener('click', () => {
    void refresh('refresh_usage')
  })

  async function init() {
    if (!isHosted) {
      renderSnapshot({
        available: true,
        source: 'preview',
        updatedAt: new Date().toISOString(),
        dials: [
          { id: 'context', label: 'Context', percent: 14, band: 'green', caption: 'Preview mode', isWarning: false },
          { id: 'gemini-5h', label: '5-hour', percent: 82, pace: 63, band: 'amber', caption: 'resets in 1h 50m · runs out in ~42m (+3%)', isWarning: true },
          { id: 'gemini-weekly', label: 'Weekly', percent: 20, pace: 29, band: 'green', caption: 'resets in 5d', isWarning: false },
        ],
      })
      return
    }

    try {
      const initResult = await sendRequest('ui/initialize', {
        protocolVersion: '2025-11-21',
        appInfo: { name: 'usage-meter-panel', version: '0.1.0' },
        appCapabilities: {},
      })
      if (initResult && initResult.hostContext) applyHostStyles(initResult.hostContext)
      sendNotification('ui/notifications/initialized', {})
      await refresh('get_usage_snapshot')
    } catch {
      badgeEl.textContent = 'offline'
      emptyEl.hidden = false
      emptyEl.textContent = 'Could not connect to MCP host.'
    }

    window.setInterval(() => {
      void refresh('get_usage_snapshot')
    }, REFRESH_MS)
  }

  void init()
})()
