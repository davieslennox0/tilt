import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import bs58 from 'bs58'
import type { ApiInstruction, BuildResponse } from '../jupiter/client.js'
import { DRIFT_THRESHOLD } from '../risk/xstock.js'
import { type RawHolding, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from '../solana/rpc.js'

/** Quotes older than this are never built. Blockhash expiry is set to match (~50 slots ≈ 20 s). */
export const MAX_QUOTE_AGE_MS = 20_000
export const BLOCKHASH_SLOTS_TO_EXPIRY = 50
/** Instant legs above this impact are refused: use TWAP. */
export const MAX_INSTANT_IMPACT = 0.03
/** Left in the wallet for fees and token-account rent when selling SOL. */
export const SOL_FEE_RESERVE_LAMPORTS = 20_000_000n
export const MAX_LEGS = 6
/** Jupiter's suggested priority fee is often close to zero, and a swap that doesn't land in ~20 s is void. */
export const MIN_CU_PRICE = 100_000n
export const MAX_PRIORITY_LAMPORTS = 2_000_000n
export const MAX_CU = 1_400_000

/**
 * Spec: slippage = clamp(impact_bps × 1.5, 30, 300). An xStock trading more than 0.5% away from CoinGecko's
 * price gets that gap added on top, still capped at 300.
 */
export function slippageBps(impact: number, drift: number | null = null): number {
  const base = Math.max(30, Math.round(impact * 10_000 * 1.5))
  return Math.min(300, base + driftBps(drift))
}
export const driftBps = (drift: number | null) =>
  drift != null && Math.abs(drift) > DRIFT_THRESHOLD ? Math.round(Math.abs(drift) * 10_000) : 0

/** The build prices the route again. Refuse it if that price, or the minimum it enforces, is worse than the cap allows. */
export function breaksCap(
  quotedOut: string,
  b: Pick<BuildResponse, 'outAmount' | 'otherAmountThreshold'>,
  slip: number,
): 'price_moved' | 'slippage_cap' | null {
  const floor = (x: string) => (BigInt(x) * BigInt(10_000 - slip)) / 10_000n
  if (BigInt(b.outAmount) < floor(quotedOut)) return 'price_moved'
  // one unit of rounding is fine
  if (BigInt(b.otherAmountThreshold) + 1n < floor(b.outAmount)) return 'slippage_cap'
  return null
}

/** Why the trial run failed, as a code the app can explain. */
export function simFailure(err: unknown, logs: string[] | null = []): string {
  const e = typeof err === 'string' ? err : JSON.stringify(err)
  const log = (logs ?? []).join('\n')
  if (/InsufficientFundsFor(Fee|Rent)|InvalidAccountForFee|AccountNotFound/.test(e) || /insufficient lamports/i.test(log))
    return 'insufficient_sol'
  if (/"Custom":6001\b/.test(e) || /slippage/i.test(log)) return 'slippage_exceeded'
  if (/insufficient funds/i.test(log)) return 'insufficient_balance'
  return `simulation_failed: ${e.slice(0, 120)}`
}

/** `raw` (absolute base units, used by TWAP slices) overrides `pct` when present. */
export type Action = {
  sells: { mint: string; pct: number; raw?: string }[]
  buys: { mint: string; weight: number }[]
}
export type Leg = { inputMint: string; outputMint: string; amount: bigint }

/**
 * Split every sell across every buy by weight, sized from the *current* on-chain balance.
 * Direct sell→buy routes keep each leg independent, so all of them can be signed in one batch.
 */
export function planLegs(
  action: Action,
  balances: Map<string, bigint>,
): { legs: Leg[]; skipped: { mint: string; reason: string }[] } {
  const legs: Leg[] = []
  const skipped: { mint: string; reason: string }[] = []
  const tw = action.buys.reduce((s, b) => s + b.weight, 0)
  for (const s of action.sells) {
    let bal = balances.get(s.mint) ?? 0n
    if (s.mint === WSOL_MINT) bal = bal > SOL_FEE_RESERVE_LAMPORTS ? bal - SOL_FEE_RESERVE_LAMPORTS : 0n
    if (bal <= 0n) {
      skipped.push({ mint: s.mint, reason: 'no_balance' })
      continue
    }
    const sellRaw =
      s.raw != null
        ? BigInt(s.raw) < bal
          ? BigInt(s.raw)
          : bal
        : (bal * BigInt(Math.round(Math.min(100, s.pct) * 100))) / 10_000n
    let left = sellRaw
    action.buys.forEach((b, k) => {
      if (b.mint === s.mint) return
      const last = k === action.buys.length - 1
      const amt = last ? left : (sellRaw * BigInt(Math.round((b.weight / tw) * 1e6))) / 1_000_000n
      left -= amt
      if (amt > 0n) legs.push({ inputMint: s.mint, outputMint: b.mint, amount: amt })
    })
  }
  for (const l of legs.slice(MAX_LEGS)) skipped.push({ mint: l.inputMint, reason: 'too_many_legs' })
  return { legs: legs.slice(0, MAX_LEGS), skipped }
}

const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
/** The wallet's default account for a token. */
export const defaultAccount = (owner: string, mint: string, program: string) =>
  PublicKey.findProgramAddressSync(
    [new PublicKey(owner).toBuffer(), new PublicKey(program).toBuffer(), new PublicKey(mint).toBuffer()],
    ATA_PROGRAM,
  )[0].toBase58()

/**
 * Jupiter always sells from the wallet's default token account. Some tokens sit in another account of the same
 * wallet, where that swap fails, so point it at the account that holds them.
 */
export function sellFrom<B extends Pick<BuildResponse, 'swapInstruction' | 'setupInstructions'>>(b: B, owner: string, h?: RawHolding): B {
  if (!h?.from?.account || h.mint === WSOL_MINT) return b
  const { account } = h.from
  const std = defaultAccount(owner, h.mint, h.program === 'token2022' ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM)
  if (account === std) return b
  return {
    ...b,
    // no need to open the default account either
    setupInstructions: b.setupInstructions.filter((i) => !i.accounts.some((a) => a.pubkey === std)),
    swapInstruction: {
      ...b.swapInstruction,
      accounts: b.swapInstruction.accounts.map((a) => (a.pubkey === std ? { ...a, pubkey: account } : a)),
    },
  }
}

const toIx = (i: ApiInstruction) =>
  new TransactionInstruction({
    programId: new PublicKey(i.programId),
    keys: i.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(i.data, 'base64'),
  })

/** Jupiter's compute-unit price (micro-lamports) raised to the floor, with the whole fee capped at 0.002 SOL. */
export function cuPrice(suggested: bigint, cuLimit: number): bigint {
  const cap = (MAX_PRIORITY_LAMPORTS * 1_000_000n) / BigInt(cuLimit)
  const p = suggested > MIN_CU_PRICE ? suggested : MIN_CU_PRICE
  return p < cap ? p : cap
}

/** SetComputeUnitPrice is instruction 3, followed by a u64. */
const suggestedPrice = (b: BuildResponse) => {
  const d = b.computeBudgetInstructions.map((i) => Buffer.from(i.data, 'base64')).find((x) => x[0] === 3 && x.length === 9)
  return d ? d.readBigUInt64LE(1) : 0n
}

/** Assemble an unsigned v0 transaction from a /build response with the given compute-unit limit. */
export function assemble(b: BuildResponse, payer: string, cuLimit: number): VersionedTransaction {
  const alts = Object.entries(b.addressesByLookupTableAddress ?? {}).map(
    ([key, addrs]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: {
          deactivationSlot: BigInt('18446744073709551615'),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          authority: undefined,
          addresses: addrs.map((a) => new PublicKey(a)),
        },
      }),
  )
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cuPrice(suggestedPrice(b), cuLimit) }),
    ...b.setupInstructions.map(toIx),
    toIx(b.swapInstruction),
    ...(b.cleanupInstruction ? [toIx(b.cleanupInstruction)] : []),
    ...b.otherInstructions.map(toIx),
  ]
  const msg = new TransactionMessage({
    payerKey: new PublicKey(payer),
    recentBlockhash: bs58.encode(Uint8Array.from(b.blockhashWithMetadata.blockhash)),
    instructions: ixs,
  }).compileToV0Message(alts)
  return new VersionedTransaction(msg)
}

export const toBase64 = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString('base64')
