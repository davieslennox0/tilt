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
  private lru = new LRUCache<string, Entry>({ max: 5000 })
  private inflight = new Map<string, Promise<unknown>>()
  private db: Database.Database | null
  private getStmt?: Database.Statement
  private putStmt?: Database.Statement
  hits = 0
  misses = 0

  constructor(dbPath: string | null) {
    if (dbPath) {
      if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
      this.db = new Database(dbPath)
      this.db.pragma('journal_mode = WAL')
      this.db.exec('CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER NOT NULL)')
      this.db.prepare('DELETE FROM cache WHERE exp < ?').run(Date.now())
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

  close() {
    this.db?.close()
  }
}
