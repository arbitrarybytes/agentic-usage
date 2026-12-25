/** One plan limit as the last response reported it. */
export type Limit = {
  /** `five_hour`, `seven_day`, or a gateway's `spend_limit`. */
  kind: string
  /** 0 to 100, at most one decimal; past 100 on an exceeded spend limit. */
  percentUsed: number
  /** ISO 8601 time the window resets. */
  resetsAt?: string
}

/** What the band draws from: the session's last measurement. */
export type Reading = {
  context: { tokens?: number; window: number; percent?: number }
  limits: Limit[]
}

declare module 'claude-code' {
  interface PluginState {
    'agentic-usage': {
      /** The last measurement; null before the first. */
      reading: Shaped<Reading | null>
      /** The time the band's countdowns read, moved once a minute. */
      now: number
      /** Keys of the toasts already shown, so a reload doesn't repeat them. */
      alerted: Shaped<string[]>
    }
  }
}
