import type { z } from 'zod'

/**
 * Minimal Cerebras chat-completions client (OpenAI-compatible wire format) with
 * strict JSON-schema output. The schema must be strict-mode compatible: every object
 * has additionalProperties:false and all properties required; no minItems/maxItems,
 * pattern, format, oneOf/allOf. Range checks happen afterwards in zod.
 */
export class Cerebras {
  stats = { ok: 0, fail: 0, invalid: 0 }
  constructor(
    private readonly o: { apiKey: string; model: string; base?: string; fetchImpl?: typeof fetch; timeoutMs?: number },
  ) {}

  get model() {
    return this.o.model
  }

  async json<T>(args: {
    system: string
    user: string
    name: string
    schema: Record<string, unknown>
    validate: z.ZodType<T>
    maxTokens?: number
  }): Promise<T> {
    const body = {
      model: this.o.model,
      max_completion_tokens: args.maxTokens ?? 4000,
      messages: [
        { role: 'system', content: args.system },
        { role: 'user', content: args.user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: args.name, strict: true, schema: args.schema } },
    }
    let lastErr: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response
      try {
        res = await (this.o.fetchImpl ?? fetch)(`${this.o.base ?? 'https://api.cerebras.ai/v1'}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.o.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.o.timeoutMs ?? 25_000),
        })
      } catch (e) {
        lastErr = e
        await sleep(400 * 2 ** attempt)
        continue
      }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Cerebras HTTP ${res.status}`)
        await sleep(Number(res.headers.get('retry-after')) * 1000 || 800 * 2 ** attempt)
        continue
      }
      if (!res.ok) {
        this.stats.fail++
        throw new Error(`Cerebras HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
      }
      const j = (await res.json()) as { choices?: { finish_reason?: string; message?: { content?: string } }[] }
      const choice = j.choices?.[0]
      if (choice?.finish_reason === 'length') {
        lastErr = new Error('Cerebras output truncated (max tokens)')
        continue
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(choice?.message?.content ?? '')
      } catch {
        this.stats.invalid++
        lastErr = new Error('Cerebras returned invalid JSON')
        continue
      }
      const v = args.validate.safeParse(parsed)
      if (!v.success) {
        this.stats.invalid++
        lastErr = new Error(`Cerebras output failed validation: ${v.error.issues[0]?.message}`)
        continue
      }
      this.stats.ok++
      return v.data
    }
    this.stats.fail++
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
