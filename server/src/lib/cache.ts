import { LRUCache } from 'lru-cache'
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

type Entry = { v: string; exp: number }

/**
 * Two-tier TTL cache: in-memory LRU in front of SQLite. SQLite keeps warm
 * entries across pm2 restarts so a redeploy doesn't burn CoinGecko credits.
 * Concurrent misses for the same key share one in-flight fetch.
 */
export class TieredCache {
  private lru: LRUCache<string, Entry>
  private pruneTimer: NodeJS.Timeout | null = null
  private readonly maxDbBytes: number
  private inflight = new Map<string, Promise<unknown>>()
  private db: Database.Database | null
  private getStmt?: Database.Statement
  private putStmt?: Database.Statement
  hits = 0
  misses = 0

  /**
   * @param memMaxBytes budget for the in-memory LRU (sum of serialized value lengths)
   * @param dbMaxBytes  budget for SQLite payload; pruned every minute
   */
  constructor(dbPath: string | null, opts: { memMaxBytes?: number; dbMaxBytes?: number } = {}) {
    this.lru = new LRUCache<string, Entry>({
      maxSize: opts.memMaxBytes ?? 16 * 1024 * 1024,
      sizeCalculation: (e, k) => e.v.length + k.length + 16,
    })
    this.maxDbBytes = opts.dbMaxBytes ?? 64 * 1024 * 1024
    if (dbPath) {
      if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
      this.db = new Database(dbPath)
      // auto_vacuum must be set before the first table exists; VACUUM converts an older file once.
      if (this.db.pragma('auto_vacuum', { simple: true }) !== 2) {
        this.db.pragma('auto_vacuum = INCREMENTAL')
        this.db.exec('VACUUM')
      }
      this.db.pragma('journal_mode = WAL')
      this.db.exec('CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER NOT NULL)')
      this.db.exec('CREATE INDEX IF NOT EXISTS cache_exp ON cache (exp)')
      this.prune()
      this.pruneTimer = setInterval(() => this.prune(), 60_000)
      this.pruneTimer.unref()
      this.getStmt = this.db.prepare('SELECT v, exp FROM cache WHERE k = ?')
      this.putStmt = this.db.prepare('INSERT OR REPLACE INTO cache (k, v, exp) VALUES (?, ?, ?)')
    } else {
      this.db = null
    }
  }

  get<T>(key: string): T | undefined {
    const now = Date.now()
    let e = this.lru.get(key)
    if (!e && this.getStmt) {
      e = this.getStmt.get(key) as Entry | undefined
      if (e) this.lru.set(key, e)
    }
    if (!e || e.exp < now) return undefined
    return JSON.parse(e.v) as T
  }

  set(key: string, value: unknown, ttlMs: number) {
    const e = { v: JSON.stringify(value), exp: Date.now() + ttlMs }
    this.lru.set(key, e)
    this.putStmt?.run(key, e.v, e.exp)
  }

  async wrap<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
    const hit = this.get<T>(key)
    if (hit !== undefined) {
      this.hits++
      return hit
    }
    const pending = this.inflight.get(key)
    if (pending) return pending as Promise<T>
    this.misses++
    const p = fetcher()
      .then((v) => {
        this.set(key, v, ttlMs)
        return v
      })
      .finally(() => this.inflight.delete(key))
    this.inflight.set(key, p)
    return p
  }

  /** Drop expired rows, then the soonest-expiring rows until the payload fits maxDbBytes. Returns bytes kept. */
  prune(): number {
    if (!this.db) return 0
    this.db.prepare('DELETE FROM cache WHERE exp < ?').run(Date.now())
    const bytes = () =>
      (this.db!.prepare('SELECT COALESCE(SUM(LENGTH(v) + LENGTH(k)), 0) AS b FROM cache').get() as { b: number }).b
    let b = bytes()
    while (b > this.maxDbBytes) {
      const n = (this.db.prepare('SELECT COUNT(*) AS n FROM cache').get() as { n: number }).n
      this.db
        .prepare('DELETE FROM cache WHERE k IN (SELECT k FROM cache ORDER BY exp ASC LIMIT ?)')
        .run(Math.max(1, Math.ceil(n / 5)))
      b = bytes()
    }
    this.db.pragma('incremental_vacuum')
    return b
  }

  close() {
    if (this.pruneTimer) clearInterval(this.pruneTimer)
    this.db?.close()
  }
}
