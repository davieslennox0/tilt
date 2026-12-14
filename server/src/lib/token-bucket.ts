/**
 * Token bucket rate limiter. `perMinute` tokens refill continuously; `burst`
 * caps how many can be spent at once so we never dump a full minute's quota
 * in one second (CoinGecko also throttles short bursts).
 */
export class TokenBucket {
  private tokens: number
  private last: number
  private readonly ratePerMs: number
  private queue: Array<() => void> = []
  private urgent: Array<() => void> = []
  private timer: NodeJS.Timeout | null = null

  constructor(
    readonly perMinute: number,
    readonly burst = Math.max(1, Math.ceil(perMinute / 10)),
    private readonly now: () => number = Date.now,
    /** tokens only urgent callers may spend */
    private readonly reserve = 0,
  ) {
    this.tokens = burst
    this.last = now()
    this.ratePerMs = perMinute / 60_000
  }

  private refill() {
    const t = this.now()
    this.tokens = Math.min(this.burst, this.tokens + (t - this.last) * this.ratePerMs)
    this.last = t
  }

  private needed(urgent: boolean) {
    return urgent ? 1 : 1 + this.reserve
  }

  /** Non-blocking: take a token if one is available. */
  tryTake(urgent = false): boolean {
    this.refill()
    if (this.tokens >= this.needed(urgent)) {
      this.tokens -= 1
      return true
    }
    return false
  }

  /** Resolves when a token has been taken. FIFO, with urgent callers ahead of everyone else. */
  take(urgent = false): Promise<void> {
    if (!this.urgent.length && (urgent || !this.queue.length) && this.tryTake(urgent)) return Promise.resolve()
    return new Promise((resolve) => {
      ;(urgent ? this.urgent : this.queue).push(resolve)
      if (urgent && this.timer) {
        // the pending timer may be waiting for the larger, non-urgent amount
        clearTimeout(this.timer)
        this.timer = null
      }
      this.schedule()
    })
  }

  get pending() {
    return this.queue.length + this.urgent.length
  }

  private schedule() {
    if (this.timer) return
    this.refill()
    const need = this.needed(this.urgent.length > 0)
    const waitMs = this.tokens >= need ? 0 : Math.ceil((need - this.tokens) / this.ratePerMs)
    this.timer = setTimeout(() => {
      this.timer = null
      while (this.urgent.length && this.tryTake(true)) this.urgent.shift()!()
      while (!this.urgent.length && this.queue.length && this.tryTake()) this.queue.shift()!()
      if (this.pending) this.schedule()
    }, waitMs)
  }
}
