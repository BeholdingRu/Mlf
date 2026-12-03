// Canonical protocol-1 validation shared by MLF and the generated Edge entrypoint.
// No React, Deno, Node, network or database dependencies.
export type BridgeIngredient = { name: string; weight_grams: number }
export type BridgeCommand = {
  schema_version: 1
  external_request_id: string
  date: string
  name: string
  kcal: number
  protein_g: number
  fat_g: number
  carbs_g: number
  weight_grams?: number
  ingredients?: BridgeIngredient[]
}

export const BRIDGE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMAND_FIELDS = ['schema_version', 'external_request_id', 'date', 'name', 'kcal', 'protein_g', 'fat_g', 'carbs_g', 'weight_grams', 'ingredients']

function invalid(): never { throw new Error('Invalid bridge command') }
function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const row = value as Record<string, unknown>
  if (Object.keys(row).some((key) => !fields.includes(key))) invalid()
  return row
}
function mealName(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0')) invalid()
  const name = value.trim(), chars = [...name]
  if (chars.length < 1 || chars.length > 120 || chars.some((char) => { const cp = char.codePointAt(0)!; return cp >= 0xd800 && cp <= 0xdfff })) invalid()
  return name
}
export function isBridgeDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

// Check the decimal lexeme exactly, before Number/NUMERIC can silently round it.
// Trailing zeros and exponents are accepted if the value is exactly representable.
function decimal(value: unknown, scale: number, max: bigint, raw?: string, positive = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid()
  const text = raw ?? String(value)
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)
  if (!match) invalid()
  let digits = (match[2] + (match[3] ?? '')).replace(/^0+/, '')
  if (!digits) { if (positive) invalid(); return 0 }
  const power = Number(match[4] ?? 0) - (match[3]?.length ?? 0) + scale
  if (!Number.isSafeInteger(power)) invalid()
  if (power < 0) {
    if (-power >= digits.length || !/^0*$/.test(digits.slice(power))) invalid()
    digits = digits.slice(0, power)
  } else {
    if (digits.length + power > 12) invalid()
    digits += '0'.repeat(power)
  }
  const scaled = BigInt((match[1] || '') + digits)
  if (scaled < 0n || scaled > max || (positive && scaled === 0n)) invalid()
  return Number(scaled) / 10 ** scale
}

export function validateExternalMealCommand(value: unknown, sources?: Map<string, string>): BridgeCommand {
  const row = object(value, COMMAND_FIELDS)
  const raw = (...path: (string | number)[]) => sources?.get(JSON.stringify(path))
  if (row.schema_version !== 1 || decimal(row.schema_version, 0, 1n, raw('schema_version')) !== 1) invalid()
  if (typeof row.external_request_id !== 'string' || !BRIDGE_UUID.test(row.external_request_id)) invalid()
  if (!isBridgeDate(row.date)) invalid()
  if (row.weight_grams === null || row.ingredients === null) invalid()
  const ingredients = row.ingredients === undefined ? [] : row.ingredients
  if (!Array.isArray(ingredients) || ingredients.length > 100) invalid()
  return {
    schema_version: 1,
    external_request_id: row.external_request_id.toLowerCase(),
    date: row.date,
    name: mealName(row.name),
    kcal: decimal(row.kcal, 2, 999999999999n, raw('kcal')),
    protein_g: decimal(row.protein_g, 2, 999999999999n, raw('protein_g')),
    fat_g: decimal(row.fat_g, 2, 999999999999n, raw('fat_g')),
    carbs_g: decimal(row.carbs_g, 2, 999999999999n, raw('carbs_g')),
    ...(row.weight_grams === undefined ? {} : { weight_grams: decimal(row.weight_grams, 1, 99999999n, raw('weight_grams'), true) }),
    ingredients: ingredients.map((item, index) => {
      const ingredient = object(item, ['name', 'weight_grams'])
      return { name: mealName(ingredient.name), weight_grams: decimal(ingredient.weight_grams, 1, 99999999n, raw('ingredients', index, 'weight_grams'), true) }
    }),
  }
}

// A bounded JSON parser additionally rejects duplicate keys and retains numeric
// tokens. JSON.parse alone loses excess decimal precision (e.g. 1.000...001).
export function parseBridgeCommandJSON(text: string): BridgeCommand {
  let offset = 0
  const sources = new Map<string, string>()
  const whitespace = () => { while (/[\t\n\r ]/.test(text[offset] ?? '\0')) offset++ }
  const string = (): string => {
    // JSON strings must reject unescaped U+0000..U+001F (RFC 8259).
    // eslint-disable-next-line no-control-regex
    const token = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/.exec(text.slice(offset))?.[0]
    if (!token) invalid()
    offset += token.length
    return JSON.parse(token) as string
  }
  const parse = (path: (string | number)[], depth: number): unknown => {
    if (depth > 16) invalid()
    whitespace()
    const start = text[offset]
    if (start === '"') return string()
    if (start === '{') {
      offset++; whitespace()
      const result: Record<string, unknown> = Object.create(null)
      if (text[offset] === '}') { offset++; return result }
      while (true) {
        whitespace()
        const key = string()
        if (Object.hasOwn(result, key)) invalid()
        whitespace()
        if (text[offset++] !== ':') invalid()
        result[key] = parse([...path, key], depth + 1)
        whitespace()
        const delimiter = text[offset++]
        if (delimiter === '}') return result
        if (delimiter !== ',') invalid()
      }
    }
    if (start === '[') {
      offset++; whitespace()
      const result: unknown[] = []
      if (text[offset] === ']') { offset++; return result }
      while (true) {
        result.push(parse([...path, result.length], depth + 1)); whitespace()
        const delimiter = text[offset++]
        if (delimiter === ']') return result
        if (delimiter !== ',') invalid()
      }
    }
    for (const [token, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(token, offset)) { offset += token.length; return value }
    }
    const token = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(offset))?.[0]
    if (!token) invalid()
    offset += token.length
    sources.set(JSON.stringify(path), token)
    return Number(token)
  }
  const value = parse([], 0)
  whitespace()
  if (offset !== text.length) invalid()
  return validateExternalMealCommand(value, sources)
}
