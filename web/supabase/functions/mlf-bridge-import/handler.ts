import { createHash, timingSafeEqual } from 'node:crypto'
import { BRIDGE_UUID, parseBridgeCommandJSON, type BridgeCommand } from '../_shared/bridge-command.ts'

export const MAX_BRIDGE_BODY_BYTES = 64 * 1024
type Dependencies = {
  env: (name: string) => string | undefined
  fetch?: typeof fetch
  bodyTimeoutMs?: number
  rpcTimeoutMs?: number
}
type ServerConfig = { token: string; userId: string; rpcUrl: string; key: string; legacyKey: boolean }
class BridgeHTTPError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code }
}
function json(status: number, body: unknown): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  if (status === 405) headers.Allow = 'POST'
  if (status === 401) headers['WWW-Authenticate'] = 'Bearer'
  if (status === 503) headers['Retry-After'] = '5'
  return new Response(JSON.stringify(body), { status, headers })
}
function isModernServerKey(value: unknown): value is string {
  return typeof value === 'string' && /^sb_secret_[A-Za-z0-9_-]{20,}$/.test(value)
}
function modernServerKey(raw: string): string {
  const dictionary: unknown = JSON.parse(raw)
  if (!dictionary || typeof dictionary !== 'object' || Array.isArray(dictionary)) throw new BridgeHTTPError(503, 'server_not_configured')
  const entries = dictionary as Record<string, unknown>
  // An explicitly configured default must be valid; otherwise fail closed.
  const candidates = Object.hasOwn(entries, 'default') ? [entries.default] : Object.values(entries).filter(isModernServerKey)
  const key = candidates[0]
  if (candidates.length !== 1 || !isModernServerKey(key)) throw new BridgeHTTPError(503, 'server_not_configured')
  return key
}
function configuration(env: Dependencies['env']): ServerConfig {
  const token = env('MLF_BRIDGE_TOKEN') ?? '', userId = env('MLF_BRIDGE_USER_ID') ?? ''
  if (!/^[a-fA-F0-9]{64}$/.test(token) || !BRIDGE_UUID.test(userId)) throw new BridgeHTTPError(503, 'server_not_configured')
  const url = new URL(env('SUPABASE_URL') ?? '')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new BridgeHTTPError(503, 'server_not_configured')
  const secretDictionary = env('SUPABASE_SECRET_KEYS')
  const legacyKey = secretDictionary === undefined
  const key = legacyKey ? env('SUPABASE_SERVICE_ROLE_KEY') : modernServerKey(secretDictionary)
  if (typeof key !== 'string' || (legacyKey && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key))) throw new BridgeHTTPError(503, 'server_not_configured')
  return { token, userId: userId.toLowerCase(), rpcUrl: `${url.origin}/rest/v1/rpc/import_external_meal_from_bridge`, key, legacyKey }
}
function authorized(header: string | null, expected: string): boolean {
  const supplied = /^Bearer ([a-fA-F0-9]{64})$/i.exec(header ?? '')?.[1]
  if (!supplied) return false
  return timingSafeEqual(createHash('sha256').update(supplied).digest(), createHash('sha256').update(expected).digest())
}
function httpsRequest(request: Request, env: Dependencies['env']): boolean {
  const url = new URL(request.url), forwarded = request.headers.get('x-forwarded-proto')?.toLowerCase()
  if (forwarded !== undefined && forwarded !== 'https') return false
  if (url.protocol === 'https:') return true
  if (url.protocol !== 'http:' || forwarded !== 'https') return false
  // Supabase's user-worker HTTP bridge rebuilds req.url with scheme "http".
  // Only hosted deployments may trust the platform gateway's forwarded scheme;
  // a caller-supplied header alone must never enable this for a direct server.
  try {
    const project = new URL(env('SUPABASE_URL') ?? '')
    const deployment = (env('DENO_DEPLOYMENT_ID') ?? '').split('_')
    return project.protocol === 'https:' && /^[a-z0-9]+\.supabase\.co$/.test(project.hostname)
      && deployment.length === 3 && deployment[0] === project.hostname.split('.')[0]
      && BRIDGE_UUID.test(deployment[1]) && /^\d+$/.test(deployment[2])
      && BRIDGE_UUID.test(env('SB_EXECUTION_ID') ?? '')
  } catch { return false }
}
async function boundedBody(request: Request, timeoutMs: number): Promise<string> {
  const length = request.headers.get('content-length')
  if (length !== null && !/^\d+$/.test(length)) throw new BridgeHTTPError(400, 'invalid_request')
  if (length !== null && Number(length) > MAX_BRIDGE_BODY_BYTES) throw new BridgeHTTPError(413, 'body_too_large')
  if (!request.body) throw new BridgeHTTPError(400, 'invalid_command')
  const reader = request.body.getReader()
  let timer: ReturnType<typeof setTimeout> | undefined
  const read = async () => {
    let size = 0
    const chunks: Uint8Array[] = []
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_BRIDGE_BODY_BYTES) throw new BridgeHTTPError(413, 'body_too_large')
        chunks.push(value)
      }
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw new BridgeHTTPError(400, 'invalid_command') }
    } finally { reader.releaseLock() }
  }
  try {
    return await Promise.race([read(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new BridgeHTTPError(503, 'request_timeout')), timeoutMs)
    })])
  } catch (error) {
    // Cancel without awaiting a potentially hostile producer's cancel callback.
    void request.body.cancel().catch(() => undefined)
    void reader.cancel().catch(() => undefined)
    throw error
  } finally { clearTimeout(timer) }
}

async function importCommand(command: BridgeCommand, config: ServerConfig, dependencies: Dependencies): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { apikey: config.key, 'Content-Type': 'application/json' }
  if (config.legacyKey) headers.Authorization = `Bearer ${config.key}`
  let response: Response
  try {
    response = await (dependencies.fetch ?? fetch)(config.rpcUrl, {
      method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(dependencies.rpcTimeoutMs ?? 15_000),
      body: JSON.stringify({ p_user_id: config.userId, p_command: command }),
    })
  } catch { throw new BridgeHTTPError(503, 'service_unavailable') }
  let payload: Record<string, unknown>
  try { payload = await response.json() }
  catch { throw new BridgeHTTPError(503, 'service_unavailable') }
  if (!response.ok) {
    if (payload?.code === 'PT409') throw new BridgeHTTPError(409, 'request_id_conflict')
    if (payload?.code === 'PT400') throw new BridgeHTTPError(400, 'invalid_command')
    if (['PT503', '42501', '42883', 'PGRST202', '55P03', '57014', '40001', '40P01'].includes(String(payload?.code)) || response.status >= 502) throw new BridgeHTTPError(503, 'service_unavailable')
    throw new BridgeHTTPError(500, 'import_failed')
  }
  if (payload?.ok !== true || !['created', 'already_processed'].includes(String(payload.status))
    || payload.external_request_id !== command.external_request_id || payload.date !== command.date
    || typeof payload.meal_id !== 'string' || !BRIDGE_UUID.test(payload.meal_id)
    || typeof payload.meal_exists !== 'boolean' || (payload.status === 'created' && !payload.meal_exists)) throw new BridgeHTTPError(500, 'invalid_service_response')
  // Whitelist the acknowledgement. Never relay arbitrary database JSON/errors.
  return { ok: true, status: payload.status, external_request_id: payload.external_request_id, meal_id: payload.meal_id, date: payload.date, meal_exists: payload.meal_exists }
}

export function createBridgeHandler(dependencies: Dependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return json(405, { ok: false, error: { code: 'method_not_allowed' } })
    try {
      const url = new URL(request.url)
      if (!httpsRequest(request, dependencies.env)) throw new BridgeHTTPError(400, 'https_required')
      let config: ServerConfig
      try { config = configuration(dependencies.env) }
      catch { throw new BridgeHTTPError(503, 'server_not_configured') }
      if (!authorized(request.headers.get('authorization'), config.token)) throw new BridgeHTTPError(401, 'unauthorized')
      if (url.search) throw new BridgeHTTPError(400, 'query_not_allowed')
      if (!/^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i.test(request.headers.get('content-type')?.trim() ?? '')
        || !['', 'identity'].includes(request.headers.get('content-encoding')?.toLowerCase() ?? '')) throw new BridgeHTTPError(415, 'unsupported_media_type')
      const text = await boundedBody(request, dependencies.bodyTimeoutMs ?? 5_000)
      let command: BridgeCommand
      try { command = parseBridgeCommandJSON(text) }
      catch { throw new BridgeHTTPError(400, 'invalid_command') }
      const result = await importCommand(command, config, dependencies)
      return json(result.status === 'created' ? 201 : 200, result)
    } catch (error) {
      if (error instanceof BridgeHTTPError) return json(error.status, { ok: false, error: { code: error.code } })
      return json(500, { ok: false, error: { code: 'internal_error' } })
    }
  }
}

// Node imports for tests do not start a server. Supabase may import its entrypoint
// as a worker module, so serving must not depend on import.meta.main.
if (typeof Deno !== 'undefined') {
  Deno.serve(createBridgeHandler({ env: (name) => Deno.env.get(name) }))
}
