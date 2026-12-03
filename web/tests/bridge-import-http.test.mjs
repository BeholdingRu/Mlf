import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createBridgeHandler, MAX_BRIDGE_BODY_BYTES } from '../supabase/functions/mlf-bridge-import/index.ts'
import { parseBridgeCommandJSON, validateExternalMealCommand } from '../supabase/functions/_shared/bridge-command.ts'
import { validateExternalMealInput } from '../src/lib/external-meals.ts'

const userId = 'a6000000-0000-4000-8000-000000000001'
const requestId = 'a6000000-0000-4000-8000-000000000002'
const mealId = 'a6000000-0000-4000-8000-000000000003'
const command = { schema_version: 1, external_request_id: requestId, date: '2026-12-04', name: 'Тестовое блюдо', kcal: 795, protein_g: 48.6, fat_g: 18, carbs_g: 107.4, weight_grams: 619, ingredients: [{ name: 'Тестовый ингредиент', weight_grams: 619 }] }
function fixture(overrides = {}, result = {}) {
  // Generated test-only credentials, never real account secrets or snapshots.
  const token = randomBytes(32).toString('hex')
  const key = 'sb_secret_' + randomBytes(24).toString('base64url')
  const env = { MLF_BRIDGE_TOKEN: token, MLF_BRIDGE_USER_ID: userId, SUPABASE_URL: 'https://test.invalid', SUPABASE_SECRET_KEYS: JSON.stringify({ default: key }), ...overrides }
  const calls = []
  const fetcher = async (url, init) => {
    calls.push({ url, init })
    if (result.throw) throw new Error('infrastructure credential ' + token)
    return new Response(JSON.stringify(result.body ?? { ok: true, status: 'created', external_request_id: requestId, meal_id: mealId, date: command.date, meal_exists: true }), { status: result.status ?? 200 })
  }
  return { token, key, env, calls, handler: createBridgeHandler({ env: (name) => env[name], fetch: fetcher, bodyTimeoutMs: 20 }) }
}
const request = (token, body = command, headers = {}, options = {}) => new Request('https://edge.invalid/functions/v1/mlf-bridge-import', {
  method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body), ...options,
})

test('HTTP full/optional commands and zero nutrition use server owner and fixed RPC only', async () => {
  const f = fixture()
  let response = await f.handler(request(f.token))
  assert.equal(response.status, 201)
  assert.deepEqual(await response.json(), { ok: true, status: 'created', external_request_id: requestId, meal_id: mealId, date: command.date, meal_exists: true })
  assert.equal(f.calls[0].url, 'https://test.invalid/rest/v1/rpc/import_external_meal_from_bridge')
  assert.equal(f.calls[0].init.headers.apikey, f.key)
  assert.equal(f.calls[0].init.headers.Authorization, undefined)
  assert.equal(JSON.parse(f.calls[0].init.body).p_user_id, userId)
  const optional = { ...command, kcal: 0, weight_grams: undefined, ingredients: undefined }
  response = await f.handler(request(f.token, optional))
  assert.equal(response.status, 201)
  assert.equal(JSON.parse(f.calls[1].init.body).p_command.weight_grams, undefined)
  assert.deepEqual(JSON.parse(f.calls[1].init.body).p_command.ingredients, [])
})

test('missing/wrong credentials including matching prefix never reach SQL', async () => {
  const f = fixture()
  for (const header of ['', 'Bearer wrong', `Bearer ${f.token.slice(0, 63)}${f.token.endsWith('0') ? '1' : '0'}`, `Basic ${f.token}`, `Bearer ${f.token}, Bearer ${f.token}`]) {
    const response = await f.handler(request(f.token, command, { authorization: header }))
    assert.equal(response.status, 401)
    assert.equal((await response.json()).error.code, 'unauthorized')
  }
  assert.equal(f.calls.length, 0)
})

test('missing/invalid server configuration fails closed, including malformed injected keys', async () => {
  for (const patch of [{ MLF_BRIDGE_TOKEN: undefined }, { MLF_BRIDGE_TOKEN: 'short' }, { MLF_BRIDGE_USER_ID: undefined }, { MLF_BRIDGE_USER_ID: 'not-uuid' }, { SUPABASE_URL: undefined }, { SUPABASE_URL: 'http://test.invalid' }, { SUPABASE_URL: 'https://test.invalid/?key=forbidden' }, { SUPABASE_SECRET_KEYS: undefined }, { SUPABASE_SECRET_KEYS: '{' }, { SUPABASE_SECRET_KEYS: '{}' }, { SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_publishable_not_an_admin_key' }) }]) {
    const f = fixture(patch)
    assert.equal((await f.handler(request(f.token))).status, 503)
    assert.equal(f.calls.length, 0)
  }
})

test('one valid modern server key is selected by value regardless of its name', async () => {
  for (const name of ['bridge-production', 'custom_key', 'ключ-интеграции', '__proto__']) {
    const f = fixture()
    f.env.SUPABASE_SECRET_KEYS = JSON.stringify({ ignored: 'sb_publishable_invalid', [name]: f.key })
    const response = await f.handler(request(f.token))
    assert.equal(response.status, 201)
    assert.equal(f.calls.length, 1)
    assert.ok(f.calls[0].init.headers.apikey === f.key, 'The single valid modern key must be used')
    assert.equal(f.calls[0].init.headers.Authorization, undefined)
  }
})

test('valid default modern key takes priority over other valid named keys', async () => {
  const f = fixture()
  const otherKey = 'sb_secret_' + randomBytes(24).toString('base64url')
  f.env.SUPABASE_SECRET_KEYS = JSON.stringify({ other: otherKey, default: f.key })
  assert.equal((await f.handler(request(f.token))).status, 201)
  assert.equal(f.calls.length, 1)
  assert.ok(f.calls[0].init.headers.apikey === f.key, 'The valid default must take priority')
  assert.equal(f.calls[0].init.headers.Authorization, undefined)
})

test('multiple modern keys without default fail closed instead of selecting or using legacy', async () => {
  for (const duplicateValue of [false, true]) {
    const f = fixture()
    f.env.SUPABASE_SECRET_KEYS = JSON.stringify({ first: f.key, second: duplicateValue ? f.key : 'sb_secret_' + randomBytes(24).toString('base64url') })
    f.env.SUPABASE_SERVICE_ROLE_KEY = ['header', 'payload', 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.')
    const response = await f.handler(request(f.token))
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { ok: false, error: { code: 'server_not_configured' } })
    assert.equal(f.calls.length, 0)
  }
})

test('malformed/non-object modern dictionaries, invalid default and no valid key never use legacy', async () => {
  const f = fixture()
  f.env.SUPABASE_SERVICE_ROLE_KEY = ['header', 'payload', 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.')
  const dictionaries = [
    '', '{', 'null', 'true', '0', JSON.stringify('not a dictionary'), JSON.stringify([f.key]), '{}',
    JSON.stringify({ named: 'sb_publishable_invalid' }),
    JSON.stringify({ named: 'sb_secret_short' }),
    JSON.stringify({ named: { secret: f.key } }),
    JSON.stringify({ named: null }),
    JSON.stringify({ default: 'invalid', named: f.key }),
    JSON.stringify({ default: null, named: f.key }),
  ]
  for (const dictionary of dictionaries) {
    f.env.SUPABASE_SECRET_KEYS = dictionary
    const response = await f.handler(request(f.token))
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { ok: false, error: { code: 'server_not_configured' } })
  }
  assert.equal(f.calls.length, 0)
})

test('legacy injected service role is server-only and never replaced with bridge Authorization', async () => {
  const legacy = ['header', 'payload', 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.')
  const f = fixture({ SUPABASE_SECRET_KEYS: undefined, SUPABASE_SERVICE_ROLE_KEY: legacy })
  assert.equal((await f.handler(request(f.token))).status, 201)
  assert.equal(f.calls[0].init.headers.Authorization, `Bearer ${legacy}`)
  assert.notEqual(f.calls[0].init.headers.Authorization, `Bearer ${f.token}`)
})

test('GET/OPTIONS unsupported; HTTP/query/type/encoding rejected without a database call', async () => {
  const f = fixture()
  for (const method of ['GET', 'OPTIONS', 'PUT', 'DELETE']) {
    const response = await f.handler(new Request('https://edge.invalid', { method }))
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  }
  assert.equal((await f.handler(new Request('http://edge.invalid', { method: 'POST', headers: { authorization: `Bearer ${f.token}`, 'x-forwarded-proto': 'https' } }))).status, 400)
  assert.equal((await f.handler(request(f.token, command, { 'x-forwarded-proto': 'http' }))).status, 400)
  assert.equal((await f.handler(new Request(`https://edge.invalid/?token=${f.token}`, { method: 'POST', headers: { authorization: `Bearer ${f.token}` } }))).status, 400)
  for (const headers of [{ 'content-type': 'text/plain' }, { 'content-type': 'application/json; charset=utf-16' }, { 'content-encoding': 'gzip' }]) assert.equal((await f.handler(request(f.token, command, headers))).status, 415)
  assert.equal(f.calls.length, 0)
})

test('hosted Supabase internal HTTP accepts only its HTTPS gateway and matching platform environment', async () => {
  const projectRef = 'abcdefghijklmnopqrst'
  const hosted = { SUPABASE_URL: `https://${projectRef}.supabase.co`, DENO_DEPLOYMENT_ID: `${projectRef}_${mealId}_1`, SB_EXECUTION_ID: requestId }
  const incoming = (f, scheme = 'https') => new Request('http://edge-runtime.internal/mlf-bridge-import', {
    method: 'POST', headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json', 'x-forwarded-proto': scheme }, body: JSON.stringify(command),
  })
  const good = fixture(hosted)
  assert.equal((await good.handler(incoming(good))).status, 201)
  assert.equal(good.calls.length, 1)
  for (const patch of [{ DENO_DEPLOYMENT_ID: undefined }, { DENO_DEPLOYMENT_ID: `anotherproject_${mealId}_1` }, { DENO_DEPLOYMENT_ID: `${projectRef}_invalid_1` }, { SB_EXECUTION_ID: undefined }, { SB_EXECUTION_ID: 'invalid' }, { SUPABASE_URL: 'https://test.invalid' }]) {
    const f = fixture({ ...hosted, ...patch })
    assert.equal((await f.handler(incoming(f))).status, 400)
    assert.equal(f.calls.length, 0)
  }
  assert.equal((await good.handler(incoming(good, 'http'))).status, 400)
  assert.equal((await good.handler(incoming(good, 'https,http'))).status, 400)
  const noForwarded = incoming(good)
  noForwarded.headers.delete('x-forwarded-proto')
  assert.equal((await good.handler(noForwarded)).status, 400)
})

test('invalid UUID/date/nutrition/ingredients, identity injection and unknown fields are 400', async () => {
  const f = fixture()
  for (const patch of [{ user_id: userId }, { owner_id: userId }, { role: 'service_role' }, { table: 'daily_food_logs' }, { source: 'manual' }, { external_request_id: 'bad' }, { date: '2026-02-29' }, { date: '0000-01-01' }, { kcal: -1 }, { fat_g: -1 }, { protein_g: '48.6' }, { carbs_g: null }, { kcal: 1e10 }, { weight_grams: 1.01 }, { weight_grams: null }, { ingredients: null }, { ingredients: [{ name: 'x', weight_grams: 0 }] }, { ingredients: [{ name: 'x', weight_grams: 1, user_id: userId }] }, { ingredients: Array(101).fill({ name: 'x', weight_grams: 1 }) }, { name: '\0' }, { name: '\ud800' }]) assert.equal((await f.handler(request(f.token, { ...command, ...patch }))).status, 400)
  assert.equal(f.calls.length, 0)
})

test('strict raw JSON rejects duplicates, excess precision, invalid UTF-8 and hidden under/overflow', async () => {
  const f = fixture(), base = JSON.stringify(command)
  for (const raw of [base.replace('795', '795.000000000000001'), base.replace('795', '1e-10000'), base.replace('795', '1e10000'), base.replace('795', 'NaN'), base.replace('795', 'Infinity'), base.replace('795', '00795'), base.slice(0, -1) + ',"name":"second"}', base + ' true', '{', '[]', 'null', base.replace('795', '1.001')]) assert.equal((await f.handler(request(f.token, raw))).status, 400)
  const badUTF8 = new Uint8Array([0xc3, 0x28])
  assert.equal((await f.handler(new Request('https://edge.invalid', { method: 'POST', headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json' }, body: badUTF8 }))).status, 400)
  assert.equal(f.calls.length, 0)
  assert.equal(parseBridgeCommandJSON(base.replace('795', '7.9500e2')).kcal, 795)
})

test('size limit counts streamed bytes without Content-Length and cancels oversized/stalled streams', async () => {
  const f = fixture()
  assert.equal((await f.handler(request(f.token, command, { 'content-length': String(MAX_BRIDGE_BODY_BYTES + 1) }))).status, 413)
  assert.equal((await f.handler(request(f.token, command, { 'content-length': 'invalid' }))).status, 400)
  for (const length of [undefined, '1']) {
    let cancelled = false
    const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(MAX_BRIDGE_BODY_BYTES)); controller.enqueue(new Uint8Array(1)) }, cancel() { cancelled = true } })
    const req = new Request('https://edge.invalid', { method: 'POST', duplex: 'half', body, headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json', ...(length ? { 'content-length': length } : {}) } })
    assert.equal((await f.handler(req)).status, 413)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(cancelled, true)
  }
  let cancelled = false
  const body = new ReadableStream({ cancel() { cancelled = true } })
  const req = new Request('https://edge.invalid', { method: 'POST', duplex: 'half', body, headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json' } })
  assert.equal((await f.handler(req)).status, 503)
  assert.equal(cancelled, true)
  assert.equal(f.calls.length, 0)
  const raw = JSON.stringify(command)
  const exactLimit = raw + ' '.repeat(MAX_BRIDGE_BODY_BYTES - new TextEncoder().encode(raw).byteLength)
  assert.equal((await f.handler(request(f.token, exactLimit))).status, 201)
})

test('acknowledgements distinguish historical processing after deletion; conflicts/failures are sanitized', async () => {
  for (const mealExists of [true, false]) {
    const f = fixture({}, { body: { ok: true, status: 'already_processed', external_request_id: requestId, meal_id: mealId, date: command.date, meal_exists: mealExists, secret: 'must not escape' } })
    const response = await f.handler(request(f.token))
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.meal_exists, mealExists)
    assert.equal(body.secret, undefined)
  }
  for (const [code, status] of [['PT409', 409], ['PT400', 400], ['PT503', 503], ['42501', 503], ['PGRST202', 503], ['55P03', 503], ['XX000', 500]]) {
    const f = fixture({}, { status: 500, body: { code, message: 'SQL internal names', details: 'private infrastructure', hint: 'key' } })
    const response = await f.handler(request(f.token))
    assert.equal(response.status, status)
    assert.doesNotMatch(await response.text(), /SQL|infrastructure|details|hint/)
  }
  const f = fixture({}, { throw: true })
  const response = await f.handler(request(f.token))
  assert.equal(response.status, 503)
  assert.ok(!(await response.text()).includes(f.token))
})

test('success, rejection and upstream errors never log tokens, payloads or credentials', async (t) => {
  const logged = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, method, (...args) => logged.push(args))
  const good = fixture(), failed = fixture({}, { throw: true }), ambiguous = fixture()
  const secondKey = 'sb_secret_' + randomBytes(24).toString('base64url')
  good.env.SUPABASE_SECRET_KEYS = JSON.stringify({ named: good.key })
  ambiguous.env.SUPABASE_SECRET_KEYS = JSON.stringify({ first: ambiguous.key, second: secondKey })
  const responses = [
    await good.handler(request(good.token)),
    await good.handler(request(good.token, { ...command, user_id: userId })),
    await good.handler(request(good.token, command, { authorization: 'Bearer invalid' })),
    await failed.handler(request(failed.token)),
    await ambiguous.handler(request(ambiguous.token)),
  ]
  assert.deepEqual(responses.map((response) => response.status), [201, 400, 401, 503, 503])
  assert.equal(logged.length, 0)
  for (const response of responses) {
    const body = await response.text()
    for (const credential of [good.token, good.key, failed.token, failed.key, ambiguous.token, ambiguous.key, secondKey]) assert.equal(body.includes(credential), false)
  }
})

test('client/server share protocol validation and stage-4 ranges without independent rounding', () => {
  const result = validateExternalMealCommand(command)
  const plan = validateExternalMealInput({ ...command, planned_on: command.date })
  for (const key of ['name', 'kcal', 'protein_g', 'fat_g', 'carbs_g', 'weight_grams', 'ingredients']) assert.deepEqual(result[key], plan[key])
})
