import type Database from 'better-sqlite3'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isLocal } from '../lib/rate-limit.js'

const MAX_ROWS = 200
const PER_IP_PER_MIN = 10

const text = (max: number) =>
  z
    .string()
    .transform((s) => s.slice(0, max))
    .default('')
const Crash = z.object({
  where: text(40),
  message: text(2000),
  stack: text(8000),
  componentStack: text(4000),
  appVersion: text(20),
  platform: text(20),
  osVersion: text(20),
  device: text(80),
})

/** App crash reports. Unauthenticated, so bounded: 200 rows, 32 KB bodies, 10/min per IP. IPs are not stored. */
export function crashRoutes(app: FastifyInstance, db: Database.Database) {
  db.exec('CREATE TABLE IF NOT EXISTS crashes (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, report TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO crashes (at, report) VALUES (?, ?)')
  const prune = db.prepare('DELETE FROM crashes WHERE id <= (SELECT MAX(id) FROM crashes) - ?')
  const latest = db.prepare('SELECT id, at, report FROM crashes ORDER BY id DESC LIMIT ?')

  let windowStart = 0
  const hits = new Map<string, number>()

  app.post('/crash', { bodyLimit: 32 * 1024 }, async (req, reply) => {
    const now = Date.now()
    if (now - windowStart > 60_000) {
      windowStart = now
      hits.clear()
    }
    const n = (hits.get(req.ip) ?? 0) + 1
    hits.set(req.ip, n)
    if (n > PER_IP_PER_MIN) return reply.code(429).send({ error: 'rate_limited' })
    const p = Crash.safeParse(req.body)
    if (!p.success || !p.data.message) return reply.code(400).send({ error: 'invalid_body' })
    insert.run(now, JSON.stringify(p.data))
    prune.run(MAX_ROWS)
    req.log.error({ crash: { where: p.data.where, message: p.data.message.slice(0, 300), device: p.data.device } }, 'app crash')
    return { ok: true }
  })

  app.get<{ Querystring: { limit?: string } }>('/crash/latest', async (req, reply) => {
    // reports describe people's phones: readable from the server itself only
    if (!isLocal(req.ip)) return reply.code(404).send({ error: 'not_found' })
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 1))
    const rows = latest.all(limit) as { id: number; at: number; report: string }[]
    return { crashes: rows.map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), ...JSON.parse(r.report) })) }
  })
}
