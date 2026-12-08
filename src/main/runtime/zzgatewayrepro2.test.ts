// Scratch reproduction (deleted before commit): the old gateway's fixed per-request cap, with its 10 minutes
// shrunk to 1.5 s by patching setTimeout, against a stream that keeps sending.
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { startClaudeToolGateway } from './zzoldgateway'

it('old cap', async () => {
  const real = globalThis.setTimeout
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => real(fn, ms === 600_000 ? 1500 : ms, ...rest)) as typeof setTimeout
  const server = createServer((_q, r) => {
    r.writeHead(200, { 'content-type': 'text/event-stream' })
    let n = 0
    const timer = setInterval(() => { if (++n > 8) { clearInterval(timer); r.end('event: message_stop\ndata: {"type":"message_stop"}\n\n') } else r.write('event: ping\ndata: {"type":"ping"}\n\n') }, 400)
    r.on('close', () => clearInterval(timer))
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const g = await startClaudeToolGateway(`http://127.0.0.1:${(server.address() as { port: number }).port}`, {})
  const out = await new Promise<string>(resolve => {
    const req = request(g.baseUrl + '/v1/messages', { method: 'POST' }, res => {
      let body = ''
      res.on('data', c => { body += c })
      res.on('end', () => resolve(`end; ${(body.match(/ping/g) ?? []).length} pings; stop=${body.includes('message_stop')}`))
      res.on('error', e => resolve(`RESPONSE ERROR ${(e as NodeJS.ErrnoException).code}; ${(body.match(/ping/g) ?? []).length} pings`))
    })
    req.on('error', e => resolve(`REQUEST ERROR ${(e as NodeJS.ErrnoException).code}`))
    req.end('{}')
  })
  globalThis.setTimeout = real
  g.close(); server.closeAllConnections(); server.close()
  expect(out).toBe('')
}, 30_000)
