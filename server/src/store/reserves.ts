import Database from 'better-sqlite3'

/**
 * Reserve history for the liquidity-cliff detector. CoinGecko OHLCV carries
 * volume but not reserves, so every pool read is snapshotted here (at most one
 * row per pool per minute) and changes are measured against the nearest
 * snapshot at or before t − Δ. Rows older than 35 days are dropped.
 */
export class ReserveHistory {
  private insert: Database.Statement
  private before: Database.Statement
  private lastWrite = new Map<string, number>()

  constructor(private readonly db: Database.Database) {
    db.exec(
      `CREATE TABLE IF NOT EXISTS pool_reserves (pool TEXT NOT NULL, ts INTEGER NOT NULL, reserve REAL NOT NULL, PRIMARY KEY (pool, ts))`,
    )
    this.insert = db.prepare('INSERT OR REPLACE INTO pool_reserves (pool, ts, reserve) VALUES (?, ?, ?)')
    this.before = db.prepare(
      'SELECT ts, reserve FROM pool_reserves WHERE pool = ? AND ts <= ? ORDER BY ts DESC LIMIT 1',
    )
    db.prepare('DELETE FROM pool_reserves WHERE ts < ?').run(Math.floor(Date.now() / 1000) - 35 * 86400)
  }

  record(pool: string, reserveUsd: number, at = Date.now()) {
    if (!(reserveUsd > 0)) return
    const ts = Math.floor(at / 60_000) * 60
    if (this.lastWrite.get(pool) === ts) return
    this.lastWrite.set(pool, ts)
    this.insert.run(pool, ts, reserveUsd)
  }

  /**
   * Fractional change of the current reserve vs the snapshot ~`windowSec` ago.
   * Requires a snapshot within [t−window−tolerance, t−window]; tolerance = 25% of window (min 2 min).
   */
  change(pool: string, currentReserve: number, windowSec: number, at = Date.now()): number | null {
    const target = Math.floor(at / 1000) - windowSec
    const row = this.before.get(pool, target) as { ts: number; reserve: number } | undefined
    if (!row || target - row.ts > Math.max(120, windowSec / 4) || !(row.reserve > 0)) return null
    return currentReserve / row.reserve - 1
  }
}
