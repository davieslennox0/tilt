import type Database from 'better-sqlite3'

/** Wallets that asked for push alerts. One push token per wallet (last device wins). */
export class Watchers {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS watchers (owner TEXT PRIMARY KEY, push_token TEXT NOT NULL, updated_at INTEGER NOT NULL)`)
    db.exec(`CREATE TABLE IF NOT EXISTS alert_sent (key TEXT PRIMARY KEY, at INTEGER NOT NULL)`)
  }
  upsert(owner: string, token: string, now = Date.now()) {
    this.db
      .prepare('INSERT INTO watchers (owner, push_token, updated_at) VALUES (?, ?, ?) ON CONFLICT(owner) DO UPDATE SET push_token = excluded.push_token, updated_at = excluded.updated_at')
      .run(owner, token, now)
  }
  remove(owner: string) {
    this.db.prepare('DELETE FROM watchers WHERE owner = ?').run(owner)
  }
  all(limit: number): { owner: string; pushToken: string }[] {
    return (this.db.prepare('SELECT owner, push_token FROM watchers ORDER BY updated_at DESC LIMIT ?').all(limit) as { owner: string; push_token: string }[]).map((r) => ({
      owner: r.owner,
      pushToken: r.push_token,
    }))
  }
  /** true if `key` was not alerted within `cooldownMs` (and records it now). */
  claim(key: string, cooldownMs: number, now = Date.now()): boolean {
    const r = this.db.prepare('SELECT at FROM alert_sent WHERE key = ?').get(key) as { at: number } | undefined
    if (r && now - r.at < cooldownMs) return false
    this.db.prepare('INSERT INTO alert_sent (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at').run(key, now)
    this.db.prepare('DELETE FROM alert_sent WHERE at < ?').run(now - 7 * 86_400_000)
    return true
  }
}
