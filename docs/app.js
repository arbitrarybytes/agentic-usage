// Agentic Usage landing page interactivity.
// Zero inline scripts, zero inline styles, zero dependencies.

(() => {
  const SVG_NS = 'http://www.w3.org/2000/svg'
  const THEME_KEY = 'agentic-usage-theme'

  const PRESETS = {
    claude: {
      source: 'example · ui band',
      terminalLabel: 'claude code · status line example',
      alertTone: 'amber',
      alertText: '5-hour at 82% — pace runs out in 42m (+3% last turn)',
      dials: [
        { id: 'context', label: 'Context', percent: 38, band: 'green', caption: '76k / 200k tokens' },
        { id: 'five-hour', label: '5-hour', percent: 82, pace: 63, band: 'amber', caption: 'out in 42m (+3%)', captionTone: 'amber' },
        { id: 'weekly', label: 'Weekly', percent: 24, pace: 31, band: 'green', caption: 'resets in 5d' },
      ],
      bars: [
        [
          { cls: '', text: 'Context ' },
          { cls: 'ansi-green', text: '████' },
          { cls: 'ansi-muted', text: '░░░░░░' },
          { cls: '', text: '  38%   5-hour  ' },
          { cls: 'ansi-amber', text: '██████' },
          { cls: 'ansi-muted', text: '┃' },
          { cls: 'ansi-amber', text: '██' },
          { cls: 'ansi-muted', text: '░░' },
          { cls: '', text: '  82%   Weekly  ' },
          { cls: 'ansi-green', text: '██' },
          { cls: 'ansi-muted', text: '░┃░░░░░░' },
          { cls: '', text: '  24%' },
        ],
        [
          { cls: 'ansi-muted', text: 'Opus 4.6 (example)        ' },
          { cls: 'ansi-amber', text: 'out in 42m (+3%)          ' },
          { cls: 'ansi-muted', text: 'resets in 5d' },
        ],
      ],
    },
    agy: {
      source: 'example · agy status line',
      terminalLabel: 'antigravity cli · status line example',
      alertTone: 'amber',
      alertText: '5-hour at 82% — Gemini bucket ahead of pace (+19 pts)',
      dials: [
        { id: 'context', label: 'Context', percent: 14, band: 'green', caption: 'before auto-compact' },
        { id: 'gemini-5h', label: '5-hour', percent: 82, pace: 63, band: 'amber', caption: 'out in 42m', captionTone: 'amber' },
        { id: 'gemini-weekly', label: 'Weekly', percent: 20, pace: 29, band: 'green', caption: 'resets in 5d' },
      ],
      bars: [
        [
          { cls: '', text: 'Context ' },
          { cls: 'ansi-green', text: '██' },
          { cls: 'ansi-muted', text: '░░░░░░░░' },
          { cls: '', text: '  14%   5-hour  ' },
          { cls: 'ansi-amber', text: '██████' },
          { cls: 'ansi-muted', text: '┃' },
          { cls: 'ansi-amber', text: '██' },
          { cls: 'ansi-muted', text: '░░' },
          { cls: '', text: '  82%   Weekly  ' },
          { cls: 'ansi-green', text: '██' },
          { cls: 'ansi-muted', text: '┃░░░░░░░' },
          { cls: '', text: '  20%' },
        ],
        [
          { cls: 'ansi-muted', text: 'Gemini 4 Argon (Medium)   ' },
          { cls: 'ansi-amber', text: 'out in 42m                ' },
          { cls: 'ansi-muted', text: 'resets in 5d' },
        ],
      ],
    },
    copilot: {
      source: 'example · experimental',
      terminalLabel: 'copilot cli · status line example',
      alertTone: 'red',
      alertText: 'Monthly premium requests at 92% — out in ~1d at current pace',
      dials: [
        { id: 'context', label: 'Context', percent: 54, band: 'green', caption: '69k / 128k tokens' },
        { id: 'session', label: 'Session', percent: 41, pace: 38, band: 'green', caption: 'within steady pace' },
        { id: 'monthly', label: 'Monthly', percent: 92, pace: 68, band: 'red', caption: 'out in 1d (cached)', captionTone: 'red' },
      ],
      bars: [
        [
          { cls: '', text: 'Context ' },
          { cls: 'ansi-green', text: '█████' },
          { cls: 'ansi-muted', text: '░░░░░' },
          { cls: '', text: '  54%   Monthly ' },
          { cls: 'ansi-red', text: '██████' },
          { cls: 'ansi-muted', text: '┃' },
          { cls: 'ansi-red', text: '███' },
          { cls: 'ansi-muted', text: '░' },
          { cls: '', text: '  92%' },
        ],
        [
          { cls: 'ansi-muted', text: 'Copilot CLI (experimental) ' },
          { cls: 'ansi-red', text: 'out in 1d · resets in 9d' },
        ],
      ],
    },
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag)
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v))
    }
    return el
  }

  // Matches the 10-segment semicircle arc math in antigravity/panel/ui/app.js
  function buildGaugeSvg(dial) {
    const cx = 70
    const cy = 72
    const r = 52
    const xy = (deg, radius = r) => {
      const a = (deg * Math.PI) / 180
      return [cx + radius * Math.cos(a), cy - radius * Math.sin(a)]
    }
    const filled = Math.min(10, Math.ceil((dial.percent || 0) / 10))
    const band = dial.band === 'red' || dial.band === 'amber' ? dial.band : 'green'

    const svg = svgEl('svg', {
      class: 'dial-svg',
      viewBox: '0 0 140 84',
      role: 'img',
      'aria-label': `${dial.label} ${dial.percent}%`,
    })

    const trackGroup = svgEl('g', { class: 'seg--track' })
    const activeGroup = svgEl('g', { class: `seg--${band}` })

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
          class: 'pace-tick',
          x1: x1.toFixed(2),
          y1: y1.toFixed(2),
          x2: x2.toFixed(2),
          y2: y2.toFixed(2),
        }),
      )
    }

    const text = svgEl('text', {
      class: `dial-value dial-value--${band}`,
      x: cx,
      y: cy - 2,
      'text-anchor': 'middle',
    })
    text.textContent = String(dial.percent ?? 0)
    const unit = svgEl('tspan', { class: 'dial-unit', dx: 2 })
    unit.textContent = '%'
    text.appendChild(unit)
    svg.appendChild(text)

    return svg
  }

  function renderPreset(key) {
    const preset = PRESETS[key]
    if (!preset) return

    const sourceEl = document.getElementById('preset-source')
    const alertEl = document.getElementById('preset-alert')
    const gaugesEl = document.getElementById('hero-gauges')
    const termLabelEl = document.getElementById('terminal-label')
    const termBarsEl = document.getElementById('terminal-bars')

    if (sourceEl) sourceEl.textContent = preset.source
    if (termLabelEl) termLabelEl.textContent = preset.terminalLabel

    if (alertEl) {
      alertEl.className = `alert-strip alert-strip--${preset.alertTone}`
      alertEl.textContent = preset.alertText
    }

    if (gaugesEl) {
      gaugesEl.textContent = ''
      for (const dial of preset.dials) {
        const card = document.createElement('article')
        card.className = 'dial-card'
        card.appendChild(buildGaugeSvg(dial))

        const label = document.createElement('div')
        label.className = 'dial-label'
        label.textContent = dial.label
        card.appendChild(label)

        const cap = document.createElement('div')
        cap.className = dial.captionTone
          ? `dial-caption dial-caption--${dial.captionTone}`
          : 'dial-caption'
        cap.textContent = dial.caption
        card.appendChild(cap)

        gaugesEl.appendChild(card)
      }
    }

    if (termBarsEl) {
      termBarsEl.textContent = ''
      preset.bars.forEach((segments, lineIdx) => {
        for (const seg of segments) {
          const span = document.createElement('span')
          if (seg.cls) span.className = seg.cls
          span.textContent = seg.text
          termBarsEl.appendChild(span)
        }
        if (lineIdx < preset.bars.length - 1) {
          termBarsEl.appendChild(document.createTextNode('\n'))
        }
      })
    }

    const panelEl = document.getElementById('preset-panel')
    if (panelEl) panelEl.setAttribute('aria-labelledby', `preset-tab-${key}`)

    document.querySelectorAll('.preset-btn').forEach(btn => {
      const active = btn.dataset.preset === key
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-selected', String(active))
    })
  }

  function initTheme() {
    const toggle = document.getElementById('theme-toggle')
    const saved = window.localStorage.getItem(THEME_KEY)
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.dataset.theme = saved
    }

    function isDarkNow() {
      const explicit = document.documentElement.dataset.theme
      if (explicit === 'dark') return true
      if (explicit === 'light') return false
      return window.matchMedia('(prefers-color-scheme: dark)').matches
    }

    if (!toggle) return
    toggle.setAttribute('aria-pressed', String(isDarkNow()))

    toggle.addEventListener('click', () => {
      const next = isDarkNow() ? 'light' : 'dark'
      document.documentElement.dataset.theme = next
      window.localStorage.setItem(THEME_KEY, next)
      toggle.setAttribute('aria-pressed', String(next === 'dark'))
    })
  }

  function initNav() {
    const toggle = document.getElementById('nav-toggle')
    const nav = document.getElementById('site-nav')
    if (!toggle || !nav) return

    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open')
      toggle.setAttribute('aria-expanded', String(open))
    })

    nav.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        nav.classList.remove('is-open')
        toggle.setAttribute('aria-expanded', 'false')
      })
    })
  }

  function activateTab(tabKey) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const active = btn.dataset.tab === tabKey
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-selected', String(active))
    })

    document.querySelectorAll('.tab-panel').forEach(panel => {
      const active = panel.id === `panel-${tabKey}`
      panel.classList.toggle('is-active', active)
      panel.hidden = !active
    })
  }

  function initTabs() {
    const buttons = Array.from(document.querySelectorAll('.tab-btn'))
    buttons.forEach((btn, index) => {
      btn.addEventListener('click', () => activateTab(btn.dataset.tab))
      btn.addEventListener('keydown', event => {
        let nextIndex = -1
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % buttons.length
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + buttons.length) % buttons.length
        else if (event.key === 'Home') nextIndex = 0
        else if (event.key === 'End') nextIndex = buttons.length - 1
        if (nextIndex >= 0) {
          event.preventDefault()
          const target = buttons[nextIndex]
          activateTab(target.dataset.tab)
          target.focus()
        }
      })
    })

    document.querySelectorAll('[data-tab-jump]').forEach(link => {
      link.addEventListener('click', () => {
        activateTab(link.dataset.tabJump)
      })
    })
  }

  function initPresets() {
    document.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => renderPreset(btn.dataset.preset))
    })
    renderPreset('claude')
  }

  function initCopyButtons() {
    document.querySelectorAll('.copy-btn').forEach(btn => {
      let timerId = 0
      btn.addEventListener('click', async () => {
        const block = btn.closest('.code-block')
        const codeEl = block ? block.querySelector('pre code') : null
        if (!codeEl) return
        const text = codeEl.textContent || ''
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text)
          } else {
            const area = document.createElement('textarea')
            area.value = text
            document.body.appendChild(area)
            area.select()
            document.execCommand('copy')
            document.body.removeChild(area)
          }
          btn.classList.add('is-copied')
          const label = btn.querySelector('.copy-label')
          if (label) label.textContent = 'Copied'
          if (timerId) window.clearTimeout(timerId)
          timerId = window.setTimeout(() => {
            btn.classList.remove('is-copied')
            if (label) label.textContent = 'Copy'
          }, 1800)
        } catch {
          const label = btn.querySelector('.copy-label')
          if (label) label.textContent = 'Failed'
        }
      })
    })
  }

  function initScreenshotPreview() {
    const darkImg = document.getElementById('preview-dark')
    const lightImg = document.getElementById('preview-light')
    const titleEl = document.getElementById('preview-filename')
    const buttons = document.querySelectorAll('[data-preview]')

    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.preview === 'light' ? 'light' : 'dark'
        if (darkImg) darkImg.hidden = mode !== 'dark'
        if (lightImg) lightImg.hidden = mode !== 'light'
        if (titleEl) titleEl.textContent = `docs/images/band-${mode}.png`
        buttons.forEach(b => {
          const active = b.dataset.preview === mode
          b.classList.toggle('is-active', active)
          b.setAttribute('aria-pressed', String(active))
        })
      })
    })
  }

  initTheme()
  initNav()
  initPresets()
  initTabs()
  initCopyButtons()
  initScreenshotPreview()
})()
