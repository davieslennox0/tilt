import type Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import type { TwapSell } from '../twap/plan.js'

export type TwapStatus = 'active' | 'done' | 'cancelled'
export type Twap = {
  id: string
  owner: string
  /** hash of the app install that made the plan; the only one that may see or change it */
  device: string
  cardId: string | null
  headline: string
  sells: TwapSell[]
  buys: { mint: string; weight: number }[]
  slices: number
  done: number
  intervalMs: number
  nextAt: number
  status: TwapStatus
  pushToken: string | null
  notifiedAt: number | null
  notifyCount: number
  /** raw amounts of the slice built but not yet reported */
  pending: Record<string, string> | null
  createdAt: number
}

type Row = Record<string, unknown>

export class TwapStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS twaps (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, card_id TEXT, headline TEXT NOT NULL,
      sells TEXT NOT NULL, buys TEXT NOT NULL, slices INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0,
      interval_ms INTEGER NOT NULL, next_at INTEGER NOT NULL, status TEXT NOT NULL,
      push_token TEXT, notified_at INTEGER, notify_count INTEGER NOT NULL DEFAULT 0,
      pending TEXT, created_at INTEGER NOT NULL)`)
    db.exec('CREATE INDEX IF NOT EXISTS twaps_owner ON twaps(owner, created_at DESC)')
    if (!(db.pragma('table_info(twaps)') as { name: string }[]).some((c) => c.name === 'device'))
      db.exec("ALTER TABLE twaps ADD COLUMN device TEXT NOT NULL DEFAULT ''")
    db.exec('CREATE INDEX IF NOT EXISTS twaps_due ON twaps(status, next_at)')
  }

  private from(r: Row): Twap {
    return {
      id: r.id as string,
      owner: r.owner as string,
      device: r.device as string,
      cardId: (r.card_id as string) ?? null,
      headline: r.headline as string,
      sells: JSON.parse(r.sells as string),
      buys: JSON.parse(r.buys as string),
      slices: r.slices as number,
      done: r.done as number,
      intervalMs: r.interval_ms as number,
      nextAt: r.next_at as number,
      status: r.status as TwapStatus,
      pushToken: (r.push_token as string) ?? null,
      notifiedAt: (r.notified_at as number) ?? null,
      notifyCount: r.notify_count as number,
      pending: r.pending ? JSON.parse(r.pending as string) : null,
      createdAt: r.created_at as number,
    }
  }

  create(t: Omit<Twap, 'id' | 'done' | 'status' | 'notifiedAt' | 'notifyCount' | 'pending' | 'createdAt'>, now = Date.now()): Twap {
    const id = randomBytes(10).toString('hex')
    this.db
      .prepare(
        `INSERT INTO twaps (id, owner, device, card_id, headline, sells, buys, slices, interval_ms, next_at, status, push_token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(id, t.owner, t.device, t.cardId, t.headline, JSON.stringify(t.sells), JSON.stringify(t.buys), t.slices, t.intervalMs, t.nextAt, t.pushToken, now)
    return this.get(id)!
  }

  get(id: string): Twap | null {
    const r = this.db.prepare('SELECT * FROM twaps WHERE id = ?').get(id) as Row | undefined
    return r ? this.from(r) : null
  }

  list(owner: string, device = '', limit = 20): Twap[] {
    return (this.db.prepare('SELECT * FROM twaps WHERE owner = ? AND device = ? ORDER BY created_at DESC LIMIT ?').all(owner, device, limit) as Row[]).map((r) => this.from(r))
  }

  due(now = Date.now()): Twap[] {
    return (this.db.prepare(`SELECT * FROM twaps WHERE status = 'active' AND next_at <= ?`).all(now) as Row[]).map((r) => this.from(r))
  }

  setPending(id: string, pending: Record<string, string>) {
    this.db.prepare('UPDATE twaps SET pending = ? WHERE id = ?').run(JSON.stringify(pending), id)
  }

  /** Apply the pending slice: advance counters and schedule the next one. */
  completeSlice(id: string, now = Date.now()): Twap | null {
    const t = this.get(id)
    if (!t || t.status !== 'active' || !t.pending) return t
    const sells = t.sells.map((s) => ({ ...s, soldRaw: (BigInt(s.soldRaw) + BigInt(t.pending![s.mint] ?? '0')).toString() }))
    const done = t.done + 1
    const finished = done >= t.slices || sells.every((s) => BigInt(s.soldRaw) >= BigInt(s.totalRaw))
    this.db
      .prepare(`UPDATE twaps SET sells = ?, done = ?, next_at = ?, status = ?, pending = NULL, notified_at = NULL, notify_count = 0 WHERE id = ?`)
      .run(JSON.stringify(sells), done, now + t.intervalMs, finished ? 'done' : 'active', id)
    return this.get(id)
  }

  cancel(id: string) {
    this.db.prepare(`UPDATE twaps SET status = 'cancelled', pending = NULL WHERE id = ? AND status = 'active'`).run(id)
  }

  markNotified(id: string, now = Date.now()) {
    this.db.prepare('UPDATE twaps SET notified_at = ?, notify_count = notify_count + 1 WHERE id = ?').run(now, id)
  }

  /** Keep the table small: drop finished/cancelled plans after 30 days. */
  prune(now = Date.now()) {
    this.db.prepare(`DELETE FROM twaps WHERE status != 'active' AND created_at < ?`).run(now - 30 * 86_400_000)
  }
}
