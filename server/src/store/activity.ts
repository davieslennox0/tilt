import type Database from 'better-sqlite3'

export type ActivityItem = {
  id: number
  owner: string
  kind: string
  cardId: string | null
  detail: unknown
  at: number
}

/** Per-wallet activity feed (built / executed / twap events). Bounded: 500 rows per owner, 90 days. */
export class ActivityLog {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner TEXT NOT NULL, kind TEXT NOT NULL, card_id TEXT, detail TEXT NOT NULL, at INTEGER NOT NULL)`)
    db.exec('CREATE INDEX IF NOT EXISTS activity_owner_at ON activity(owner, at DESC)')
    if (!(db.pragma('table_info(activity)') as { name: string }[]).some((c) => c.name === 'device'))
      db.exec("ALTER TABLE activity ADD COLUMN device TEXT NOT NULL DEFAULT ''")
  }

  add(e: { owner: string; device?: string; kind: string; cardId: string | null; detail: unknown }, at = Date.now()) {
    this.db
      .prepare('INSERT INTO activity (owner, device, kind, card_id, detail, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(e.owner, e.device ?? '', e.kind, e.cardId, JSON.stringify(e.detail ?? null), at)
    this.db
      .prepare(
        `DELETE FROM activity WHERE owner = ? AND (at < ? OR id NOT IN (SELECT id FROM activity WHERE owner = ? ORDER BY at DESC LIMIT 500))`,
      )
      .run(e.owner, at - 90 * 86_400_000, e.owner)
  }

  /** What this device did, plus the server's own alerts about the wallet. */
  list(owner: string, device = '', limit = 100): ActivityItem[] {
    return (
      this.db
        .prepare(
          `SELECT id, owner, kind, card_id, detail, at FROM activity WHERE owner = ? AND (device = ? OR kind = 'alert') ORDER BY at DESC, id DESC LIMIT ?`,
        )
        .all(owner, device, limit) as {
        id: number
        owner: string
        kind: string
        card_id: string | null
        detail: string
        at: number
      }[]
    ).map((r) => ({
      id: r.id,
      owner: r.owner,
      kind: r.kind,
      cardId: r.card_id,
      detail: JSON.parse(r.detail),
      at: r.at,
    }))
  }
}
