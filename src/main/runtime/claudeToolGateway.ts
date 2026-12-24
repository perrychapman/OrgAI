import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { Agent as HttpAgent, createServer, request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

const PREFIX = 'orgai_fn_'
/** The Messages API's own request size limit; a long session with images in its history gets near it. */
const BODY_LIMIT = 32 * 1024 * 1024
const RESPONSE_LIMIT = 16 * 1024 * 1024
const FRAME_LIMIT = 1024 * 1024
type Json = Record<string, unknown>
const record = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** Where a gateway request failed. Fixed values only: never upstream text, URLs, headers or bodies. */
export type GatewayFailurePhase = 'request' | 'upstream-connect' | 'upstream-status' | 'stream'
export type GatewayFailureReason =
  | 'request-invalid' | 'request-too-large'
  | 'upstream-unreachable' | 'upstream-timeout' | 'upstream-redirect' | 'upstream-http-error'
  | 'response-invalid' | 'response-too-large' | 'unknown-tool-alias'
  | 'upstream-dropped' | 'event-invalid' | 'event-too-large' | 'event-incomplete'
  /** A 2xx stream carried an in-stream error event (Claude `error`, Responses `error` / `response.failed`); still relayed. */
  | 'upstream-error-event'
  | 'internal'
/** Which route a request used (from the gateway's own route allowlist, never the raw path). */
export type GatewayRouteKind = 'messages' | 'count_tokens' | 'responses' | 'compact'
/** A Node network error code from a fixed allowlist; every TLS / certificate code is `tls`, any other code `other`. */
export type GatewayErrorCode = 'ECONNRESET' | 'ETIMEDOUT' | 'ECONNREFUSED' | 'ENOTFOUND' | 'EPIPE' | 'EAI_AGAIN'
  | 'EHOSTUNREACH' | 'ENETUNREACH' | 'ECONNABORTED' | 'tls' | 'other'
export interface GatewayFailure {
  phase: GatewayFailurePhase
  reason: GatewayFailureReason
  status?: number
  /** Milliseconds from the request reaching the gateway to the failure. */
  elapsedMs: number
  /** The underlying Node error's code, classified; absent when the failure was not a Node error. */
  code?: GatewayErrorCode
  route: GatewayRouteKind
  /**
   * The error code or type, and only when it is on the route's fixed allowlist
   * (`RELAYED_ERROR_TYPES` for Claude, `REPORTED_RESPONSES_ERROR_CODES` for Codex); absent otherwise. Always the
   * allowlist constant's own string, never upstream text.
   */
  upstreamCode?: string
  /** A known Responses field, never a user-supplied name, value or arbitrary path. */
  upstreamParam?: string
  /** A coarse message hint only, never a signal to switch models, bill or change retry behaviour. */
  upstreamHint?: string
}

export type GatewayErrorInfo = Pick<GatewayFailure, 'upstreamCode' | 'upstreamParam' | 'upstreamHint'>
export const RESPONSE_HINTS = new Set(['budget', 'authentication', 'permissions', 'unsupported request', 'model availability', 'rate limit'])
export const RESPONSE_PARAMS: ReadonlySet<string> = new Set([
  'model', 'input', 'instructions', 'tools', 'tool_choice', 'parallel_tool_calls', 'web_search',
  'reasoning', 'reasoning.effort', 'reasoning.summary', 'include', 'reasoning.encrypted_content',
  'stream', 'stream_options', 'store', 'prompt_cache_key', 'prompt_cache_retention', 'client_metadata',
  'metadata', 'service_tier', 'temperature', 'max_output_tokens', 'previous_response_id', 'text', 'text.verbosity'
])

/** The allowlist's own string equal to `value`, else undefined: upstream text never passes through. */
export function allowlisted(list: ReadonlySet<string>, value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  for (const entry of list) if (entry === value) return entry
  return undefined
}

const NETWORK_CODES: ReadonlySet<string> = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EPIPE', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED'])
const TLS_CODES: ReadonlySet<string> = new Set([
  'EPROTO', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN', 'HOSTNAME_MISMATCH', 'ERR_TLS_CERT_ALTNAME_INVALID'
])

/** The fixed-value code of a Node error: an allowlisted network code, `tls`, `other`, or undefined when it has none. */
export function gatewayErrorCode(error: unknown): GatewayErrorCode | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code
  if (typeof code !== 'string' || !code) return undefined
  if (NETWORK_CODES.has(code)) return code as GatewayErrorCode
  if (TLS_CODES.has(code) || /^(?:CERT_|ERR_TLS_|ERR_SSL_)/.test(code)) return 'tls'
  return 'other'
}

/** Route kind of an allowlisted route suffix (path only; the query is ignored). */
function routeKind(suffix: string): GatewayRouteKind {
  const path = suffix.split('?')[0] ?? ''
  if (path.endsWith('/count_tokens')) return 'count_tokens'
  if (path.endsWith('/compact')) return 'compact'
  return path.startsWith('responses') ? 'responses' : 'messages'
}

/**
 * Upstream error types relayed to the SDK as they are (Anthropic's error vocabulary): the CLI chooses its retry and
 * its error code by them. Any other value becomes `api_error`. The upstream's message text is never relayed.
 */
export const RELAYED_ERROR_TYPES: ReadonlySet<string> = new Set([
  'overloaded_error', 'rate_limit_error', 'authentication_error', 'permission_error', 'invalid_request_error',
  'not_found_error', 'request_too_large', 'timeout_error', 'api_error'
])
/** The allowlisted `error.type` of an upstream error object, else `api_error`. */
export function relayedErrorType(value: unknown): string {
  return allowlisted(RELAYED_ERROR_TYPES, record(value) && record(value.error) ? value.error.type : undefined) ?? 'api_error'
}
/** Bytes of a non-2xx upstream body read to classify the error; a longer body is not parsed. */
const ERROR_BODY_LIMIT = 64 * 1024

/** A classified gateway failure; its message is fixed text. */
export class GatewayFault extends Error {
  constructor(readonly reason: GatewayFailureReason, message = 'Provider gateway request failed.', readonly code?: GatewayErrorCode) { super(message) }
}

/** What the agent gets for a failure before any response header was sent: status, error type and fixed text per cause. */
export function preHeaderAnswer(reason: GatewayFailureReason): { status: number; type: string; message: string } {
  switch (reason) {
    case 'upstream-timeout': return { status: 504, type: 'timeout_error', message: 'OrgAI provider gateway: the proxy did not answer in time.' }
    case 'upstream-unreachable': return { status: 502, type: 'api_error', message: 'OrgAI provider gateway: the proxy could not be reached or closed the connection.' }
    case 'request-too-large': return { status: 413, type: 'request_too_large', message: 'OrgAI provider gateway: the request is larger than the 32 MB limit.' }
    case 'request-invalid': return { status: 400, type: 'invalid_request_error', message: 'OrgAI provider gateway: the request is not valid JSON or has invalid tools.' }
    default: return { status: 502, type: 'api_error', message: `OrgAI provider gateway: the proxy's response could not be relayed (${reason}).` }
  }
}
/** The SDK side went away: nothing to report and nobody to answer. */
class ClientGone extends Error {}

/** Timings; the defaults are for real use, tests shrink them. */
export interface GatewayLimits {
  /** No upstream bytes for this long (before or between response chunks) ends the request. Matches the CLI's default 10-minute API timeout. */
  upstreamIdleMs: number
  /** Backstop: no request lasts longer than this in total, even one that keeps streaming. */
  upstreamTotalMs: number
  /** An idle pooled upstream socket is closed after this, below the 5 s keep-alive of common proxy servers (uvicorn, Node). */
  upstreamFreeSocketMs: number
  /**
   * A reset of a reused pooled socket is retried only when it arrives within this long of the request being written:
   * a stale socket fails at once, while a later reset may come from a proxy that already received and forwarded it.
   */
  staleSocketRetryWindowMs: number
  headersTimeoutMs: number
  requestTimeoutMs: number
  connectionsCheckingIntervalMs: number
}
/** Total ceiling per request (backstop on top of the idle limit). */
export const UPSTREAM_TOTAL_MS = 60 * 60 * 1000
/** Window after writing a request on a reused socket in which a reset counts as a stale pooled socket. */
export const STALE_SOCKET_RETRY_WINDOW_MS = 1000
/** Client connections the gateway serves at once; the CLI needs a handful. */
export const GATEWAY_MAX_CONNECTIONS = 256
const DEFAULT_LIMITS: GatewayLimits = {
  upstreamIdleMs: 10 * 60 * 1000, upstreamTotalMs: UPSTREAM_TOTAL_MS, upstreamFreeSocketMs: 4000,
  staleSocketRetryWindowMs: STALE_SOCKET_RETRY_WINDOW_MS, headersTimeoutMs: 15000, requestTimeoutMs: 60000, connectionsCheckingIntervalMs: 30000
}

export interface ProviderGatewayOptions {
  /** Called once per failed request with fixed values only. */
  onFailure?: (info: GatewayFailure) => void
  limits?: Partial<GatewayLimits>
}

const PHASE_WORDS: Record<GatewayFailurePhase, string> = {
  request: 'reading the agent\'s request',
  'upstream-connect': 'reaching the proxy',
  'upstream-status': 'the proxy\'s reply',
  stream: 'relaying the proxy\'s response'
}

/** One fixed warn line per gateway failure, at most `perMinute` a minute; the rest are counted and summed up once. */
export function gatewayFailureLogger(log: (line: string) => void, opts: { perMinute?: number; now?: () => number } = {}): (info: GatewayFailure) => void {
  const perMinute = opts.perMinute ?? 3
  const now = opts.now ?? Date.now
  let windowStart = -Infinity
  let logged = 0
  let suppressed = 0
  return info => {
    const t = now()
    if (t - windowStart >= 60_000) {
      if (suppressed) log(`Proxy gateway: ${suppressed} more failure${suppressed === 1 ? '' : 's'} in the minute before were not logged.`)
      windowStart = t
      logged = 0
      suppressed = 0
    }
    if (logged >= perMinute) { suppressed++; return }
    logged++
    // Fixed values only: never the upstream address, headers, bodies or error text.
    // upstreamCode comes from an allowlist; the shape check is a second guard so no other text can reach the line.
    const upstream = typeof info.upstreamCode === 'string' && /^[a-zA-Z_]{1,64}$/.test(info.upstreamCode) ? info.upstreamCode : undefined
    const param = allowlisted(RESPONSE_PARAMS, info.upstreamParam)
    const hint = allowlisted(RESPONSE_HINTS, info.upstreamHint)
    const detail = [info.reason, info.status !== undefined ? `HTTP ${info.status}` : undefined, info.code, upstream,
      param && `field ${param}`, hint && `hint: ${hint}`].filter(Boolean).join(', ')
    const elapsed = Number.isFinite(info.elapsedMs) ? Math.max(0, Math.round(info.elapsedMs)) : 0
    log(`Proxy gateway failure in ${PHASE_WORDS[info.phase]} (${detail}) on ${info.route} after ${elapsed} ms. The agent sees this request fail with a provider error.`)
  }
}

/** Reserved namespace prevents a later tool from impersonating an earlier alias, including across MCP restarts. */
export class ProviderToolNames {
  private forward = new Map<string, string>()
  private reverse = new Map<string, string>()
  constructor(private digest: (s: string) => string = s => createHash('sha256').update(s).digest('hex')) {}

  encode(name: string): string {
    if (name.length <= 64 && !name.startsWith(PREFIX)) return name
    const existing = this.forward.get(name)
    if (existing) return existing
    if (name.length > 1024 || this.forward.size >= 10000) throw new Error('Provider tool registry limit exceeded.')
    for (let salt = 0; salt < 1000; salt++) {
      const alias = PREFIX + this.digest(JSON.stringify([name, salt])).slice(0, 64 - PREFIX.length)
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(alias)) throw new Error('Invalid provider tool alias.')
      if (this.reverse.has(alias)) continue
      this.forward.set(name, alias)
      this.reverse.set(alias, name)
      return alias
    }
    throw new Error('Provider tool alias collision.')
  }

  request(body: Json): { body: Json; names: Map<string, string> } {
    const names = new Map<string, string>()
    const definitions = Array.isArray(body.tools) ? body.tools : []
    if (definitions.length > 10000) throw new Error('Provider tool definition limit exceeded.')
    const tools = definitions.map(value => {
      if (!record(value) || typeof value.name !== 'string') return value
      const alias = this.encode(value.name)
      if (names.has(alias)) throw new Error('Duplicate provider tool name.')
      names.set(alias, value.name)
      return { ...value, name: alias }
    })
    const content = (value: unknown): unknown => Array.isArray(value) ? value.map(part => {
      if (!record(part) || part.type !== 'tool_use' || typeof part.name !== 'string') return part
      return { ...part, name: this.encode(part.name) }
    }) : value
    const messages = Array.isArray(body.messages) ? body.messages.map(message => record(message)
      ? { ...message, content: content(message.content) } : message) : body.messages
    const choice = record(body.tool_choice) && body.tool_choice.type === 'tool' && typeof body.tool_choice.name === 'string'
      ? { ...body.tool_choice, name: this.encode(body.tool_choice.name) } : body.tool_choice
    return { body: { ...body, ...(body.tools !== undefined ? { tools } : {}), ...(messages !== undefined ? { messages } : {}), ...(choice !== undefined ? { tool_choice: choice } : {}) }, names }
  }
}

/**
 * Only structured custom tool names are decoded; arguments, text and native server tools are opaque.
 * A name this request did not advertise passes through unchanged, as on a direct connection (the SDK answers an
 * unknown tool itself), unless it is in the reserved alias namespace: an alias resolves only through this request's
 * map, so a stale or invented alias is never turned into some other identity.
 */
export function canonicalToolResponse(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (!record(value)) return value
  if (isClaudeFailure(value)) return { type: 'error', error: { type: relayedErrorType(value), message: 'Provider request failed.' } }
  if (value.type === 'tool_use') {
    if (typeof value.name !== 'string') throw new GatewayFault('response-invalid', 'Unknown provider tool name.')
    const name = names.get(value.name)
    if (name !== undefined) return { ...value, name }
    if (value.name.startsWith(PREFIX)) throw new GatewayFault('unknown-tool-alias', 'Unknown provider tool name.')
    return value
  }
  const out = { ...value }
  if (Array.isArray(value.content)) out.content = value.content.map(part => canonicalToolResponse(part, names))
  if (record(value.content_block)) out.content_block = canonicalToolResponse(value.content_block, names)
  if (record(value.message)) out.message = canonicalToolResponse(value.message, names)
  return out
}

async function boundedBody(source: AsyncIterable<Uint8Array>, limit: number, reason: GatewayFailureReason): Promise<string> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of source) {
    bytes += chunk.byteLength
    if (bytes > limit) throw new GatewayFault(reason, 'Provider gateway body limit exceeded.')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function write(response: ServerResponse, text: string): Promise<void> {
  if (response.destroyed) throw new ClientGone('Provider gateway client disconnected.')
  if (!response.write(text)) {
    const abort = new AbortController()
    const close = (): void => abort.abort()
    response.once('close', close)
    try { await once(response, 'drain', { signal: abort.signal }) }
    catch { throw new ClientGone('Provider gateway client disconnected.') }
    finally { response.off('close', close) }
  }
}

/**
 * Streaming is frame-bounded and awaits downstream backpressure before reading another upstream chunk. Comment
 * and ping frames pass through. A final event that lacks only its closing blank line is relayed; one cut inside
 * its data is `event-incomplete`.
 */
export async function relayToolEvents(source: AsyncIterable<Uint8Array>, response: ServerResponse, names: ReadonlyMap<string, string> | ((value: unknown) => unknown)): Promise<void> {
  const decoder = new TextDecoder()
  let pending = ''
  const frame = (text: string): string => {
    const lines = text.split('\n')
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
    const event = lines.findLast(line => line.startsWith('event:'))?.slice(6).trim()
    const errorFrame = event === 'error' || event === 'response.failed'
    const empty = !data || data === '[DONE]'
    if (empty && !errorFrame) return text + '\n\n'
    let parsed: unknown
    try { parsed = empty ? {} : JSON.parse(data) } catch { throw new GatewayFault('event-invalid', 'Invalid provider event.') }
    // A gateway can put the error discriminator in the SSE event line alone. Never pass through
    // an error frame's upstream id, comments, retry hint or arbitrary event names.
    if (errorFrame && (!record(parsed) || parsed.type !== event)) {
      parsed = { ...(record(parsed) ? parsed : {}), type: event }
    }
    const decoded = typeof names === 'function' ? names(parsed) : canonicalToolResponse(parsed, names)
    if (record(decoded) && (decoded.type === 'error' || decoded.type === 'response.failed')) {
      return `event: ${decoded.type}\ndata: ${JSON.stringify(decoded)}\n\n`
    }
    return lines.filter(line => !line.startsWith('data:')).concat(`data: ${JSON.stringify(decoded)}`).join('\n') + '\n\n'
  }
  for await (const chunk of source) {
    pending += decoder.decode(chunk, { stream: true })
    // CRLF is normalized only when the complete frame is available, so split CR/LF chunks remain valid.
    let match: RegExpExecArray | null
    while ((match = /\r?\n\r?\n/.exec(pending))) {
      if (Buffer.byteLength(pending.slice(0, match.index)) > FRAME_LIMIT) throw new GatewayFault('event-too-large', 'Provider gateway event limit exceeded.')
      await write(response, frame(pending.slice(0, match.index).replaceAll('\r\n', '\n')))
      pending = pending.slice(match.index + match[0].length)
    }
    if (Buffer.byteLength(pending) > FRAME_LIMIT) throw new GatewayFault('event-too-large', 'Provider gateway event limit exceeded.')
  }
  pending += decoder.decode()
  const last = pending.replace(/(?:\r?\n)+$/, '')
  if (!last.trim()) return
  let text: string
  try { text = frame(last.replaceAll('\r\n', '\n')) } catch (error) {
    throw error instanceof GatewayFault && error.reason === 'event-invalid' ? new GatewayFault('event-incomplete', 'Incomplete provider event.') : error
  }
  await write(response, text)
}

/** Body of an upstream response with any content coding removed (we ask for identity; a proxy may still compress). */
function decodedBody(result: IncomingMessage): AsyncIterable<Uint8Array> {
  const coding = String(result.headers['content-encoding'] ?? '').trim().toLowerCase()
  if (!coding || coding === 'identity') return result
  const inflate = coding === 'gzip' || coding === 'x-gzip' ? createGunzip() : coding === 'deflate' ? createInflate() : coding === 'br' ? createBrotliDecompress() : undefined
  if (!inflate) { result.destroy(); throw new GatewayFault('response-invalid', 'Unsupported provider content coding.') }
  return pipeline(result, inflate, () => {})
}

/** Upstream chunks; an upstream failure is classified once here, so downstream failures are never mistaken for it. */
async function* guardedSource(source: AsyncIterable<Uint8Array>, touch: () => void, reason: () => GatewayFailureReason): AsyncGenerator<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]()
  try {
    while (true) {
      let next: IteratorResult<Uint8Array>
      try { next = await iterator.next() } catch (error) { throw new GatewayFault(reason(), 'Provider stream failed.', gatewayErrorCode(error)) }
      if (next.done) return
      touch()
      yield next.value
    }
  } finally {
    await iterator.return?.()
  }
}

interface UpstreamAgents { http: HttpAgent; https: HttpsAgent }
/** The serialized upstream body; cleared once it is written so a long stream does not keep it in memory. */
interface OutgoingBody { bytes?: Buffer }
type AttemptError = NodeJS.ErrnoException & { reusedSocket?: boolean; elapsedMs?: number }

/**
 * One POST through node:http(s), not fetch: fetch's dispatcher has 300 s headers and body timeouts that would cut a
 * slow first byte or a long silent gap a direct connection allows. Redirects are never followed (the caller refuses 3xx).
 *
 * A pooled socket the proxy closed while it sat idle fails at once, before any reply: that is retried once, on a
 * one-shot connection (`agent: false`, same TLS defaults) so the retry cannot land on another stale pooled socket.
 * The proxy may still have received the first attempt (it can forward a request and then reset), so the retry is
 * limited to a reset within `retryWindowMs` of the write on a reused socket; a fresh socket, a later reset, a reset
 * after the response headers, and an aborted request are never retried.
 */
async function upstreamCall(target: URL, headers: OutgoingHttpHeaders, outgoing: OutgoingBody, signal: AbortSignal, agents: UpstreamAgents, retryWindowMs: number): Promise<IncomingMessage> {
  const length = outgoing.bytes?.byteLength ?? 0
  const attempt = (pooled: boolean): Promise<IncomingMessage> => new Promise((resolve, reject) => {
    const https = target.protocol === 'https:'
    const request = (https ? httpsRequest : httpRequest)(target, {
      method: 'POST', headers: { ...headers, 'content-length': length }, agent: pooled ? (https ? agents.https : agents.http) : false, signal
    })
    const sentAt = Date.now()
    request.once('response', resolve)
    request.once('error', error => reject(Object.assign(error, { reusedSocket: request.reusedSocket, elapsedMs: Date.now() - sentAt })))
    request.end(outgoing.bytes ?? Buffer.alloc(0))
  })
  try {
    return await attempt(true)
  } catch (raw) {
    const error = raw as AttemptError
    const stale = error.reusedSocket === true && (error.code === 'ECONNRESET' || error.code === 'EPIPE') && (error.elapsedMs ?? Infinity) <= retryWindowMs
    if (stale && !signal.aborted) return await attempt(false)
    throw error
  } finally {
    outgoing.bytes = undefined
  }
}

/**
 * Reads, parses, maps and serializes one agent request. The raw text, parsed body and mapped body are locals here,
 * so only the serialized bytes and the protocol's decoder outlive the call.
 */
async function readAgentRequest(request: IncomingMessage, protocol: ProviderGatewayProtocol): Promise<{ outgoing: OutgoingBody; decode(value: unknown): unknown; onRejected?: (info: GatewayFailure) => void }> {
  let text: string
  try { text = await boundedBody(request, BODY_LIMIT, 'request-too-large') } catch (error) {
    if (error instanceof GatewayFault) throw error
    throw new ClientGone('Provider gateway client disconnected.')
  }
  let body: unknown
  try { body = JSON.parse(text) } catch { throw new GatewayFault('request-invalid') }
  if (!record(body)) throw new GatewayFault('request-invalid')
  let mapped: ReturnType<ProviderGatewayProtocol['request']>
  try { mapped = protocol.request(body) } catch { throw new GatewayFault('request-invalid') }
  return { outgoing: { bytes: Buffer.from(JSON.stringify(mapped.body), 'utf8') }, decode: mapped.decode, onRejected: mapped.onRejected }
}

export interface ClaudeToolGateway {
  baseUrl: string
  close(): void
}

type GatewayHttpError = { type: string; message: string; code?: string }

export interface ProviderGatewayProtocol {
  route: RegExp
  request(body: Json): { body: Json; decode(value: unknown): unknown; onRejected?: (info: GatewayFailure) => void }
  /** A provider-specific HTTP error with fixed fields. The gateway omits upstream headers for this reply. */
  httpError?(status: number, value: unknown): GatewayHttpError | undefined
  /**
   * Final SSE frame for a stream that fails after its first event, so the client reads an API error rather than a
   * dropped connection. Fixed text only. Without it the connection is destroyed (the client sees a reset).
   */
  streamError?(reason: GatewayFailureReason): string
  /**
   * True for the upstream event that completes the answer (Claude: `message_stop`). A failure after it was relayed
   * ends the stream cleanly, without `streamError`, and is still reported.
   */
  completes?(value: unknown): boolean
  /**
   * Classifies an upstream SSE event (before decoding): undefined for an ordinary event; for an in-stream error event
   * the allowlisted code it carries, if any. The gateway reports `upstream-error-event` once per request and still
   * relays the decoded event.
   */
  errorEvent?(value: unknown): GatewayErrorInfo | undefined
  /** Optional diagnostic for a bounded non-2xx body. Does not affect status or retry headers. */
  httpErrorInfo?(value: unknown): GatewayErrorInfo | undefined
}

/** Anthropic's in-stream error event shape (as sent by the Messages API for a mid-stream failure). */
export const claudeStreamError = (reason: GatewayFailureReason): string =>
  `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'api_error', message: `OrgAI provider gateway: the provider stream failed (${reason}).` } })}\n\n`

function isClaudeFailure(value: Json): boolean {
  return value.type === 'error' || value.type === 'response.failed' ||
    (value.type === undefined && (value.error != null || value.error_code != null))
}

/** An Anthropic in-stream `error` event, with its `error.type` when that is in `RELAYED_ERROR_TYPES`. */
export function claudeErrorEvent(value: unknown): { upstreamCode?: string } | undefined {
  if (!record(value) || !isClaudeFailure(value)) return undefined
  const upstreamCode = allowlisted(RELAYED_ERROR_TYPES, record(value.error) ? value.error.type : undefined)
  return upstreamCode !== undefined ? { upstreamCode } : {}
}

/** Proxy connections only: the SDK and all hook/permission/native-MCP paths continue to see canonical identities. */
export async function startClaudeToolGateway(upstreamBase: string, credentials: { token?: string; apiKey?: string }, options: ProviderGatewayOptions = {}): Promise<ClaudeToolGateway> {
  const registry = new ProviderToolNames()
  return startProviderToolGateway(upstreamBase, credentials, {
    route: /^v1\/messages(?:\/count_tokens)?(?:\?[^#]*)?$/,
    request(input) {
      // The decoder closes over the names map only, never the request body.
      const { body, names } = registry.request(input)
      return { body, decode: value => canonicalToolResponse(value, names) }
    },
    streamError: claudeStreamError,
    completes: value => record(value) && value.type === 'message_stop',
    errorEvent: claudeErrorEvent
  }, options)
}

/** Shared adapter transport; protocol mappers touch structured identities only. */
export async function startProviderToolGateway(upstreamBase: string, credentials: { token?: string; apiKey?: string }, protocol: ProviderGatewayProtocol, options: ProviderGatewayOptions = {}): Promise<ClaudeToolGateway> {
  const upstream = new URL(upstreamBase)
  if (!['https:', 'http:'].includes(upstream.protocol) || upstream.username || upstream.password || upstream.search || upstream.hash) throw new Error('Invalid provider gateway upstream URL.')
  const limits = { ...DEFAULT_LIMITS, ...options.limits }
  const notify = (info: GatewayFailure): void => { try { options.onFailure?.(info) } catch { /* diagnostics never break the relay */ } }
  // Idle pooled sockets close before a typical proxy's 5 s keep-alive; an active request is never cut by this timeout.
  const agents: UpstreamAgents = {
    http: new HttpAgent({ keepAlive: true, timeout: limits.upstreamFreeSocketMs }),
    https: new HttpsAgent({ keepAlive: true, timeout: limits.upstreamFreeSocketMs })
  }
  const secret = randomBytes(32).toString('hex')
  const active = new Set<AbortController>()
  const server = createServer({ connectionsCheckingInterval: limits.connectionsCheckingIntervalMs }, async (request, response) => {
    const path = request.url ?? ''
    const prefix = `/${secret}/`
    // A caller without the secret path or with an unknown route gets its answer and the connection is closed: the
    // no-idle-close behaviour below is only for authenticated use.
    if (!path.startsWith(prefix)) { response.writeHead(403, { connection: 'close' }).end(); return }
    const suffix = path.slice(prefix.length)
    if (request.method !== 'POST' || !protocol.route.test(suffix)) { response.writeHead(404, { connection: 'close' }).end(); return }
    const startedAt = Date.now()
    const route = routeKind(suffix)
    // At most one report per request: an error event followed by a dropped stream is reported once, as the event.
    let reported = false
    let onRejected: ((info: GatewayFailure) => void) | undefined
    const report = (info: Pick<GatewayFailure, 'phase' | 'reason' | 'status' | 'code'> & GatewayErrorInfo): void => {
      if (reported) return
      reported = true
      const failure: GatewayFailure = {
        phase: info.phase, reason: info.reason, ...(info.status !== undefined ? { status: info.status } : {}),
        elapsedMs: Date.now() - startedAt, ...(info.code !== undefined ? { code: info.code } : {}), route,
        ...(info.upstreamCode !== undefined ? { upstreamCode: info.upstreamCode } : {}),
        ...(info.upstreamParam !== undefined ? { upstreamParam: info.upstreamParam } : {}),
        ...(info.upstreamHint !== undefined ? { upstreamHint: info.upstreamHint } : {})
      }
      notify(failure)
      try { onRejected?.(failure) } catch { /* a local policy observer cannot break the response */ }
    }
    const abort = new AbortController()
    let timedOut = false
    let clientGone = false
    let completed = false
    let phase: GatewayFailurePhase = 'request'
    const expire = (): void => { timedOut = true; abort.abort() }
    // Idle: refreshed by every upstream chunk, so a long generation that keeps streaming is not cut by it.
    const idle = setTimeout(expire, limits.upstreamIdleMs)
    idle.unref()
    // Total: a generous backstop on top of the idle limit.
    const total = setTimeout(expire, limits.upstreamTotalMs)
    total.unref()
    active.add(abort)
    const cancel = (): void => { if (!response.writableFinished) clientGone = true; abort.abort() }
    response.once('close', cancel)
    try {
      const prepared = await readAgentRequest(request, protocol)
      onRejected = prepared.onRejected
      const outgoing = prepared.outgoing
      const decode = (value: unknown): unknown => {
        const out = prepared.decode(value)
        if (protocol.completes?.(value)) completed = true
        // Reported, not cut: the decoded event (allowlisted code, fixed text) still reaches the agent.
        const failed = protocol.errorEvent?.(value)
        if (failed) report({ phase: 'stream', reason: 'upstream-error-event', ...failed })
        return out
      }
      const headers: Record<string, string> = { 'content-type': 'application/json', 'accept-encoding': 'identity' }
      for (const name of ['anthropic-version', 'anthropic-beta', 'accept']) {
        const value = request.headers[name]
        if (typeof value === 'string') headers[name] = value
      }
      if (credentials.token) headers.authorization = `Bearer ${credentials.token}`
      if (credentials.apiKey) headers['x-api-key'] = credentials.apiKey
      phase = 'upstream-connect'
      idle.refresh()
      let result: IncomingMessage
      try {
        // upstreamCall drops `outgoing.bytes` once the request is written (or has failed).
        result = await upstreamCall(new URL(upstreamBase.replace(/\/$/, '') + '/' + suffix), headers, outgoing, abort.signal, agents, limits.staleSocketRetryWindowMs)
      } catch (error) { throw new GatewayFault(timedOut ? 'upstream-timeout' : 'upstream-unreachable', undefined, gatewayErrorCode(error)) }
      idle.refresh()
      phase = 'upstream-status'
      const status = result.statusCode ?? 502
      if (status >= 300 && status < 400) { result.destroy(); throw new GatewayFault('upstream-redirect') }
      const ok = status >= 200 && status < 300
      const contentType = result.headers['content-type']
      const type = typeof contentType === 'string' ? contentType.split(';', 1)[0]!.trim().toLowerCase() : 'application/json'
      const streaming = type === 'text/event-stream'
      let providerError: GatewayHttpError | undefined
      let errorInfo: GatewayErrorInfo | undefined
      let errorType = 'api_error'
      if (!ok) {
        try {
          const body: unknown = JSON.parse(await boundedBody(decodedBody(result), ERROR_BODY_LIMIT, 'response-too-large'))
          providerError = protocol.httpError?.(status, body)
          errorInfo = protocol.httpErrorInfo?.(body)
          if (!providerError) errorType = relayedErrorType(body)
        } catch { /* keep the fixed fallback for unreadable or oversized bodies */ }
        result.destroy()
        if (clientGone) { response.destroy(); return }
      }
      response.statusCode = status
      response.setHeader('content-type', ok && streaming ? 'text/event-stream' : 'application/json')
      if (!providerError) {
        const retry = result.headers['retry-after']
        if (typeof retry === 'string' && (/^\d{1,10}$/.test(retry) || new Date(retry).toUTCString() === retry && retry !== 'Invalid Date')) {
          response.setHeader('retry-after', retry)
        }
      }
      if (!ok) {
        report({ phase, reason: 'upstream-http-error', status, ...errorInfo })
        const error = providerError ?? { type: errorType, message: `Provider request failed (HTTP ${status}).` }
        response.end(JSON.stringify({ type: 'error', error }))
        return
      }
      phase = 'stream'
      const source = guardedSource(decodedBody(result), () => idle.refresh(), () => timedOut ? 'upstream-timeout' : 'upstream-dropped')
      if (streaming) await relayToolEvents(source, response, decode)
      else {
        const text = await boundedBody(source, RESPONSE_LIMIT, 'response-too-large')
        let out = text
        // Non-stream responses must decode as JSON, including application/problem+json and mislabeled errors.
        if (text) {
          let parsed: unknown
          try { parsed = JSON.parse(text) } catch { throw new GatewayFault('response-invalid') }
          out = JSON.stringify(decode(type === 'application/problem+json' ? { ...(record(parsed) && parsed), type: 'error' } : parsed))
        }
        await write(response, out)
      }
      response.end()
    } catch (error) {
      if (clientGone || error instanceof ClientGone) { response.destroy(); return }
      const reason: GatewayFailureReason = error instanceof GatewayFault ? error.reason
        : timedOut ? 'upstream-timeout' : phase === 'stream' ? 'response-invalid' : 'internal'
      // An own-timeout abort carries no network cause worth naming.
      const code = error instanceof GatewayFault && !timedOut ? error.code : undefined
      report({ phase, reason, code })
      // Never reflect credentials, request content or upstream addresses in SDK-visible errors: fixed text only.
      if (!response.headersSent) {
        const answer = preHeaderAnswer(reason)
        response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: answer.type, message: answer.message } }))
      } else if (completed && !response.destroyed && !response.writableEnded) {
        // The answer was relayed whole (message_stop went out): an error frame after it would only confuse the client.
        response.end()
      } else if (protocol.streamError && !response.destroyed && !response.writableEnded) {
        // Every relayed frame was written whole, so one more frame keeps the stream well formed.
        response.end(protocol.streamError(reason))
      } else response.destroy()
    } finally {
      clearTimeout(idle)
      clearTimeout(total)
      response.off('close', cancel)
      abort.abort()
      active.delete(abort)
    }
  })
  server.headersTimeout = limits.headersTimeoutMs
  server.requestTimeout = limits.requestTimeoutMs
  // Never close an idle client connection (Node's default closes it after 5 s, racing the CLI's next request on its
  // pooled socket, which the CLI reports as ECONNRESET). No Keep-Alive hint is sent, so clients keep their own pool
  // timeout; close() ends every connection with the session.
  server.keepAliveTimeout = 0
  server.maxHeadersCount = 100
  server.maxConnections = GATEWAY_MAX_CONNECTIONS
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); agents.http.destroy(); agents.https.destroy(); throw new Error('Provider gateway failed to listen.') }
  return { baseUrl: `http://127.0.0.1:${address.port}/${secret}`, close() {
    for (const abort of active) abort.abort()
    server.closeAllConnections()
    server.close()
    agents.http.destroy()
    agents.https.destroy()
  } }
}
