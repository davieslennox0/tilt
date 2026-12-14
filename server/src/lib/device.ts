import type { FastifyRequest } from 'fastify'
import { createHash } from 'node:crypto'

/**
 * The app sends a random id it made on first launch. Wallet addresses are public, so this is what stops a stranger
 * from listing, adding to or cancelling someone's plans and activity. Only a hash is stored. Version 3 sends none.
 */
export function deviceOf(req: FastifyRequest): string {
  const id = req.headers['x-tilt-device']
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) return ''
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}
