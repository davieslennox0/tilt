export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const WSOL_MINT = 'So11111111111111111111111111111111111111112'

export type RawHolding = {
  mint: string
  program: 'native' | 'spl' | 'token2022'
  /** raw base units, as a string to keep precision */
  raw: string
  decimals: number
  uiAmount: number
  accounts: number
  /** SOL only: lamports outside wSOL accounts, which is what a swap can spend */
  nativeRaw?: string
  /** tokens only: the fullest account that isn't frozen. A swap spends from one account, so this is what it can sell */
  from?: { account: string; raw: string }
}

type ParsedTokenAccount = {
  pubkey?: string
  account: {
    data: {
      parsed: { info: { mint: string; state?: string; tokenAmount: { amount: string; decimals: number; uiAmountString: string } } }
    }
  }
}

const PUBKEY_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const isPubkey = (s: string) => PUBKEY_RE.test(s)

/** One request often needs the same balances twice (plan, then build); they are read once. */
const HOLDINGS_REUSE_MS = 3_000

export class SolanaRpc {
  private id = 0
  private recent = new Map<string, { at: number; p: Promise<RawHolding[]> }>()
  constructor(
    private readonly url: string,
    private readonly f: typeof fetch = fetch,
  ) {}

  async call<T>(method: string, params: unknown[], attempt = 0): Promise<T> {
    let res: Response
    try {
      res = await this.f(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
        signal: AbortSignal.timeout(20_000),
      })
    } catch (e) {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt))
        return this.call<T>(method, params, attempt + 1)
      }
      throw e
    }
    // a shared RPC throttles in short bursts, so keep asking for about 7 s before giving up
    if ((res.status === 429 || res.status >= 500) && attempt < (res.status === 429 ? 4 : 2)) {
      await new Promise((r) => setTimeout(r, 450 * 2 ** attempt + Math.random() * 200))
      return this.call<T>(method, params, attempt + 1)
    }
    if (!res.ok) throw new Error(`RPC ${method} HTTP ${res.status}`)
    const j = (await res.json()) as { result?: T; error?: { message: string } }
    if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`)
    return j.result as T
  }

  /** Native SOL + all SPL and Token-2022 balances, merged per mint, zero balances dropped. */
  holdings(owner: string): Promise<RawHolding[]> {
    const now = Date.now()
    for (const [k, v] of this.recent) if (now - v.at > HOLDINGS_REUSE_MS) this.recent.delete(k)
    const known = this.recent.get(owner)
    if (known) return known.p
    const p = this.readHoldings(owner)
    this.recent.set(owner, { at: now, p })
    p.catch(() => this.recent.delete(owner))
    return p
  }

  private async readHoldings(owner: string): Promise<RawHolding[]> {
    const byProgram = (programId: string) =>
      this.call<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [
        owner,
        { programId },
        { encoding: 'jsonParsed', commitment: 'confirmed' },
      ])
    const [lamports, spl, t22] = await Promise.all([
      this.call<{ value: number }>('getBalance', [owner, { commitment: 'confirmed' }]),
      byProgram(TOKEN_PROGRAM),
      byProgram(TOKEN_2022_PROGRAM),
    ])
    return mergeHoldings(lamports.value, [
      ...spl.value.map((a) => ({ a, program: 'spl' as const })),
      ...t22.value.map((a) => ({ a, program: 'token2022' as const })),
    ])
  }
}

/** What a swap can sell, per mint: one account's balance. Wrapped SOL is left out: Jupiter wraps native SOL itself. */
export const spendable = (raw: RawHolding[]) =>
  new Map(raw.map((h) => [h.mint, BigInt(h.mint === WSOL_MINT ? (h.nativeRaw ?? '0') : (h.from?.raw ?? '0'))]))

export function mergeHoldings(
  lamports: number,
  accounts: { a: ParsedTokenAccount; program: 'spl' | 'token2022' }[],
): RawHolding[] {
  const map = new Map<string, RawHolding>()
  if (lamports > 0) {
    map.set(WSOL_MINT, {
      mint: WSOL_MINT,
      program: 'native',
      raw: String(lamports),
      decimals: 9,
      uiAmount: lamports / 1e9,
      accounts: 0,
      nativeRaw: String(lamports),
    })
  }
  for (const { a, program } of accounts) {
    const { mint, tokenAmount, state } = a.account.data.parsed.info
    if (tokenAmount.amount === '0') continue
    const from = state === 'frozen' ? undefined : { account: a.pubkey ?? '', raw: tokenAmount.amount }
    const prev = map.get(mint)
    if (prev) {
      // wSOL token accounts fold into the native SOL position.
      prev.raw = (BigInt(prev.raw) + BigInt(tokenAmount.amount)).toString()
      prev.uiAmount = Number(prev.raw) / 10 ** prev.decimals
      prev.accounts++
      if (from && BigInt(from.raw) > BigInt(prev.from?.raw ?? '0')) prev.from = from
    } else {
      map.set(mint, {
        mint,
        program,
        raw: tokenAmount.amount,
        decimals: tokenAmount.decimals,
        uiAmount: Number(tokenAmount.uiAmountString),
        accounts: 1,
        ...(from ? { from } : {}),
      })
    }
  }
  // NFTs (0 decimals, amount 1) are not portfolio risk; drop them.
  return [...map.values()].filter((h) => !(h.decimals === 0 && h.raw === '1'))
}
