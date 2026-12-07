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
  private timer: NodeJS.Timeout | null = null

  constructor(
    readonly perMinute: number,
    readonly burst = Math.max(1, Math.ceil(perMinute / 10)),
    private readonly now: () => number = Date.now,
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

  /** Non-blocking: take a token if one is available. */
  tryTake(): boolean {
    this.refill()
    if (this.tokens >= 1) {
      this.tokens -= 1
      return true
    }
    return false
  }

  /** Resolves when a token has been taken. FIFO. */
  take(): Promise<void> {
    if (this.queue.length === 0 && this.tryTake()) return Promise.resolve()
    return new Promise((resolve) => {
      this.queue.push(resolve)
      this.schedule()
    })
  }

  get pending() {
    return this.queue.length
  }

  private schedule() {
    if (this.timer) return
    this.refill()
    const waitMs = this.tokens >= 1 ? 0 : Math.ceil((1 - this.tokens) / this.ratePerMs)
    this.timer = setTimeout(() => {
      this.timer = null
      while (this.queue.length && this.tryTake()) this.queue.shift()!()
      if (this.queue.length) this.schedule()
    }, waitMs)
  }
}
