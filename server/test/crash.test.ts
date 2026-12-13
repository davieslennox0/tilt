import { expect, it } from 'vitest'
import Database from 'better-sqlite3'
import Fastify from 'fastify'
import { crashRoutes } from '../src/routes/crash.js'

it('stores crashes, returns the latest first, rejects junk and rate-limits', async () => {
  const app = Fastify()
  crashRoutes(app, new Database(':memory:'))
  const post = (payload: object) => app.inject({ method: 'POST', url: '/crash', payload })
  expect((await app.inject('/crash/latest')).json()).toEqual({ crashes: [] })
  expect((await post({ message: 'first', where: 'startup' })).statusCode).toBe(200)
  expect((await post({ message: 'second', stack: 'x'.repeat(9000) })).statusCode).toBe(200)
  expect((await post({ nope: 1 })).statusCode).toBe(400)
  const { crashes } = (await app.inject('/crash/latest')).json()
  expect(crashes).toHaveLength(1)
  expect(crashes[0].message).toBe('second')
  expect(crashes[0].stack).toHaveLength(8000)
  for (let i = 0; i < 7; i++) await post({ message: 'm' })
  expect((await post({ message: 'm' })).statusCode).toBe(429)
})
