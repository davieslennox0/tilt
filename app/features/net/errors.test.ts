import { expect, it } from 'vitest'
import { explain, OFFLINE, UNKNOWN } from './errors'

it('explains server codes, with or without detail', () => {
  expect(explain('insufficient_sol')).toMatch(/Not enough SOL/)
  expect(explain('no_leg_built: slippage_exceeded')).toMatch(/slippage limit/)
  expect(explain('no_leg_built: impact_312bps_use_twap')).toMatch(/TWAP/)
  expect(explain('simulation_failed: {"InstructionError":[3,{"Custom":1}]}')).toMatch(/test run/)
  expect(explain('jupiter_build_failed: 400 whatever')).toMatch(/Jupiter/)
})

it('keeps our own sentences and explains being offline', () => {
  expect(explain('Declined in your wallet. Nothing was sent.')).toBe('Declined in your wallet. Nothing was sent.')
  expect(explain('Network request failed')).toBe(OFFLINE)
})

it('never shows raw exceptions', () => {
  for (const raw of [
    'java.util.concurrent.CancellationException',
    "TypeError: Cannot read property 'x' of undefined",
    'some_new_code',
    '{"a":1}',
    '',
    undefined,
  ])
    expect(explain(raw)).toBe(UNKNOWN)
})
