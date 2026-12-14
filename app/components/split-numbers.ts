/** A number with its sign, currency and unit. Digits inside a word (a token symbol, an address) don't count. */
const NUMBER = /(?<![\p{L}\d])([+\-−]?\$?\d(?:[\d,.:]*\d)?(?:e[+-]?\d+)?(?:%|[smhdkMB](?!\p{L}))?)(?![\p{L}\d])/u

/** Splits text into number and non-number runs; joined together they are the original text. */
export const splitNumbers = (text: string) =>
  text
    .split(NUMBER)
    .map((t, i) => ({ text: t, number: i % 2 === 1 }))
    .filter((x) => x.text !== '')
