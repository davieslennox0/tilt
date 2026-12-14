import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { loadRegistry } from '../risk/xstock.js'
import { isPubkey, spendable } from '../solana/rpc.js'
import { deviceOf } from '../lib/device.js'
import { buildAllowlist } from '../copilot/cards.js'
import { planLegs, SOL_FEE_RESERVE_LAMPORTS } from '../execute/build.js'
import { WSOL_MINT } from '../solana/rpc.js'
import { sendPush, isExpoToken } from '../push/expo.js'
import { TwapStore, Twap } from '../store/twap.js'
import { ActivityLog } from '../store/activity.js'
import { sliceCount, sliceRaw, TWAP_MAX_SLICE_IMPACT } from '../twap/plan.js'
import { buildAction, BuildDeps } from './execute.js'

const Pubkey = z.string().refine(isPubkey, 'invalid pubkey')
const Create = z.object({
  owner: Pubkey,
  cardId: z.string().max(64).optional(),
  headline: z.string().max(120).default('TWAP exit'),
  pushToken: z.string().max(200).optional(),
  intervalMin: z.number().int().min(2).max(240).optional(),
  slices: z.number().int().min(2).max(12).optional(),
  action: z.object({
    sells: z.array(z.object({ mint: Pubkey, pct: z.number().gt(0).lte(100) })).min(1).max(5),
    buys: z.array(z.object({ mint: Pubkey, weight: z.number().gt(0).lte(1) })).min(1).max(5),
  }),
})
const OwnerOnly = z.object({ owner: Pubkey })
const Report = z.object({ owner: Pubkey, signatures: z.array(z.string().min(32).max(100)).min(1).max(10) })

/** Public view: bigint-safe strings, no push token. */
export const view = (t: Twap) => {
  const { pushToken: _p, pending: _q, device: _d, ...rest } = t
  return { ...rest, hasPush: !!t.pushToken, due: t.status === 'active' && Date.now() >= t.nextAt }
}

export function twapRoutes(
  app: FastifyInstance,
  deps: BuildDeps & { twaps: TwapStore; activity: ActivityLog; intervalMs: number; pushAccessToken?: string },
) {
  app.post('/twap/create', async (req, reply) => {
    const p = Create.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid_body', issues: p.error.issues.slice(0, 5) })
    const { owner, action } = p.data
    if (!deps.jup) return reply.code(503).send({ error: 'jupiter_unavailable' })
    const registry = await loadRegistry(deps.cg, deps.cache)
    const raw = await deps.rpc.holdings(owner)
    const allowed = new Set([...buildAllowlist(registry, raw).values()].map((a) => a.mint))
    if (action.buys.some((b) => !allowed.has(b.mint))) return reply.code(400).send({ error: 'buy_not_allowlisted' })

    // freeze the total to sell per mint from today's balance
    const balances = spendable(raw)
    const sells = action.sells
      .map((s) => {
        let bal = balances.get(s.mint) ?? 0n
        if (s.mint === WSOL_MINT) bal = bal > SOL_FEE_RESERVE_LAMPORTS ? bal - SOL_FEE_RESERVE_LAMPORTS : 0n
        return { mint: s.mint, totalRaw: ((bal * BigInt(Math.round(s.pct * 100))) / 10_000n).toString(), soldRaw: '0' }
      })
      .filter((s) => BigInt(s.totalRaw) > 0n)
    if (!sells.length) return reply.code(400).send({ error: 'nothing_to_sell' })

    // slice count from the worst full-size impact across sells (cached quotes are fine for planning)
    let worst = 0
    for (const s of sells) {
      const q = await deps.jup.quote(s.mint, BigInt(s.totalRaw)).catch(() => null)
      worst = Math.max(worst, q?.impact ?? 0.05)
    }
    const slices = p.data.slices ?? sliceCount(worst)
    const pushToken = p.data.pushToken && isExpoToken(p.data.pushToken) ? p.data.pushToken : null
    const t = deps.twaps.create({
      owner,
      device: deviceOf(req),
      cardId: p.data.cardId ?? null,
      headline: p.data.headline,
      sells,
      buys: action.buys,
      slices,
      intervalMs: p.data.intervalMin ? p.data.intervalMin * 60_000 : deps.intervalMs,
      nextAt: Date.now(), // first slice is due now
      pushToken,
    })
    deps.activity.add({ owner, device: t.device, kind: 'twap_created', cardId: t.cardId, detail: { twapId: t.id, headline: t.headline, slices, intervalMin: t.intervalMs / 60_000, fullImpactBps: Math.round(worst * 10_000) } })
    return { twap: view(t) }
  })

  app.get<{ Params: { pubkey: string } }>('/wallet/:pubkey/twaps', async (req, reply) => {
    if (!isPubkey(req.params.pubkey)) return reply.code(400).send({ error: 'invalid_pubkey' })
    return { twaps: deps.twaps.list(req.params.pubkey, deviceOf(req)).map(view) }
  })

  /** Build the next slice (re-quoted now). 425 if it isn't due yet. */
  app.post<{ Params: { id: string } }>('/twap/:id/build', async (req, reply) => {
    const p = OwnerOnly.safeParse(req.body)
    const t = deps.twaps.get(req.params.id)
    if (!p.success || !t || t.owner !== p.data.owner || t.device !== deviceOf(req)) return reply.code(404).send({ error: 'not_found' })
    if (t.status !== 'active') return reply.code(409).send({ error: `twap_${t.status}` })
    if (Date.now() < t.nextAt - 30_000) return reply.code(425).send({ error: 'not_due', nextAt: t.nextAt })
    const amounts = Object.fromEntries(t.sells.map((s) => [s.mint, sliceRaw(s, t.slices, t.done)]))
    const action = {
      sells: t.sells.filter((s) => amounts[s.mint] > 0n).map((s) => ({ mint: s.mint, pct: 100, raw: amounts[s.mint].toString() })),
      buys: t.buys,
    }
    if (!action.sells.length) {
      deps.twaps.setPending(t.id, {})
      deps.twaps.completeSlice(t.id)
      return reply.code(409).send({ error: 'twap_complete' })
    }
    // what will actually be sold this slice, clipped to live balances (for bookkeeping on report)
    const raw = await deps.rpc.holdings(t.owner)
    const { legs } = planLegs(action, spendable(raw))
    const sold: Record<string, bigint> = {}
    for (const l of legs) sold[l.inputMint] = (sold[l.inputMint] ?? 0n) + l.amount
    const r = await buildAction(deps, t.owner, action, TWAP_MAX_SLICE_IMPACT)
    if (!r.ok) return reply.code(r.status).send(r.body)
    deps.twaps.setPending(t.id, Object.fromEntries(Object.entries(sold).map(([m, v]) => [m, v.toString()])))
    return { owner: t.owner, cardId: t.cardId, twapId: t.id, slice: t.done + 1, slices: t.slices, legs: r.legs, errors: r.errors, expiresAt: r.expiresAt, serverNow: Date.now(), minContextSlot: r.minContextSlot }
  })

  app.post<{ Params: { id: string } }>('/twap/:id/report', async (req, reply) => {
    const p = Report.safeParse(req.body)
    const t = deps.twaps.get(req.params.id)
    if (!p.success || !t || t.owner !== p.data.owner || t.device !== deviceOf(req)) return reply.code(404).send({ error: 'not_found' })
    const st = await deps.rpc
      .call<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>('getSignatureStatuses', [p.data.signatures, { searchTransactionHistory: true }])
      .catch(() => null)
    const statuses = p.data.signatures.map((sig, i) => {
      const s = st?.value[i]
      return { sig, status: !s ? 'pending' : s.err ? 'failed' : (s.confirmationStatus ?? 'processed') }
    })
    // a slice whose every tx failed on-chain is not counted; it stays due
    const after = statuses.every((s) => s.status === 'failed') ? t : deps.twaps.completeSlice(t.id)
    deps.activity.add({
      owner: t.owner,
      device: t.device,
      kind: after?.status === 'done' ? 'twap_done' : 'twap_slice',
      cardId: t.cardId,
      detail: { twapId: t.id, headline: t.headline, slice: t.done + 1, slices: t.slices, statuses },
    })
    return { twap: after ? view(after) : null, statuses }
  })

  app.post<{ Params: { id: string } }>('/twap/:id/cancel', async (req, reply) => {
    const p = OwnerOnly.safeParse(req.body)
    const t = deps.twaps.get(req.params.id)
    if (!p.success || !t || t.owner !== p.data.owner || t.device !== deviceOf(req)) return reply.code(404).send({ error: 'not_found' })
    deps.twaps.cancel(t.id)
    deps.activity.add({ owner: t.owner, device: t.device, kind: 'twap_cancelled', cardId: t.cardId, detail: { twapId: t.id, headline: t.headline, done: t.done, slices: t.slices } })
    return { twap: view(deps.twaps.get(t.id)!) }
  })

  /** Every 30 s: push a reminder for due slices (at most 3 reminders, 15 min apart). */
  const tick = async () => {
    const now = Date.now()
    const msgs = []
    for (const t of deps.twaps.due(now)) {
      if (!t.pushToken || t.notifyCount >= 3) continue
      if (t.notifiedAt && now - t.notifiedAt < 15 * 60_000) continue
      deps.twaps.markNotified(t.id, now)
      msgs.push({
        to: t.pushToken,
        title: `TWAP slice ${t.done + 1}/${t.slices} ready`,
        body: `${t.headline}. Tap to sign; it's re-quoted when you open it.`,
        data: { type: 'twap', twapId: t.id },
      })
    }
    if (msgs.length) await sendPush(msgs, deps.pushAccessToken)
  }
  const timer = setInterval(() => void tick().catch((e) => app.log.warn(e, 'twap tick failed')), 30_000)
  const pruner = setInterval(() => deps.twaps.prune(), 6 * 3600_000)
  app.addHook('onClose', async () => {
    clearInterval(timer)
    clearInterval(pruner)
  })
  return { tick }
}
