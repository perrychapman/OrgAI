import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { studioDirectoriesPresent, studioSession, studioText } from './studioClient'

const input = { text: 'Dr. A. J. Smith says the API needs latency < 200 ms.', speaker: 400, delivery: 'expressive' as const, speed: 1 }
const samples = Buffer.from(Float32Array.from([.125, -.25, .5]).buffer).toString('base64')
const signal = new AbortController().signal

function setup() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const kill = vi.fn()
  const commands: { id: number; text?: string; cancel?: boolean }[] = []
  stdin.on('data', data => commands.push(JSON.parse(data.toString())))
  const proc = Object.assign(new EventEmitter(), { stdin, stdout, kill })
  const start = vi.fn(() => proc as unknown as ReturnType<Parameters<typeof studioSession>[1]>)
  const client = studioSession(async () => true, start)
  function send(kind: string, id: number, payload: string | null = null) {
    const line = JSON.stringify([kind, id, payload]) + '\n'
    stdout.write(line.slice(0, 4))
    stdout.write(line.slice(4))
  }
  async function warm() {
    const heating = client.warm()
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    send('ready', 0)
    await heating
  }
  return { client, proc, commands, send, start, kill, warm }
}

afterEach(() => vi.useRealTimers())

it('checks the Studio parent itself before following the path to the Python packages', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orgai-studio-root-'))
  const home = join(folder, 'ordinary')
  const pack = join(home, 'Studio-v2')
  try {
    await mkdir(join(pack, 'packages'), { recursive: true })
    await mkdir(join(pack, 'model', 'speech_tokenizer'), { recursive: true })
    expect(await studioDirectoriesPresent(pack)).toBe(true)
    const alias = join(folder, 'OrgAI-Voice')
    await symlink(home, alias, process.platform === 'win32' ? 'junction' : 'dir')
    expect(await studioDirectoriesPresent(join(alias, 'Studio-v2'))).toBe(false)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('buffers split frames, expands speech, and emits intact 24 kHz audio to the active request', async () => {
  const { client, send, start, commands, warm, kill } = setup()
  await warm()
  const emit = vi.fn()
  const running = client.stream(input, signal, emit)
  await vi.waitFor(() => expect(commands.length).toBe(1))
  expect(commands[0].text).toBe('doctor A J Smith says the A P I needs latency less than 200 milliseconds.')
  send('pcm', 1, samples)
  send('pcm', 1, samples)
  send('done', 1)
  await running
  await client.warm()
  expect(start).toHaveBeenCalledOnce()
  expect(emit).toHaveBeenCalledTimes(2)
  expect(emit).toHaveBeenCalledWith({ samples: Float32Array.from([.125, -.25, .5]), sampleRate: 24000 })
  client.dispose()
  expect(kill).toHaveBeenCalledOnce()
  await expect(client.warm()).rejects.toThrow()
})

it('cancels on a barge-in without restarting the GPU or leaking late audio into the next turn', async () => {
  const { client, commands, send, warm, kill } = setup()
  await warm()
  const abort = new AbortController()
  const emit = vi.fn()
  const first = client.stream(input, abort.signal, emit)
  await vi.waitFor(() => expect(commands).toHaveLength(1))
  abort.abort()
  await expect(first).rejects.toThrow()
  expect(commands.at(-1)).toEqual({ id: 1, cancel: true })
  const next = client.stream(input, signal, emit)
  await vi.waitFor(() => expect(commands).toHaveLength(3))
  send('pcm', 1, samples)
  send('done', 1)
  send('pcm', 2, samples)
  send('done', 2)
  await next
  expect(emit).toHaveBeenCalledOnce()
  expect(kill).not.toHaveBeenCalled()
  client.dispose()
})

it('releases an interrupted caller during load and sends no request after readiness', async () => {
  const { client, commands, send, start } = setup()
  const cancel = new AbortController()
  const waiting = client.stream(input, cancel.signal, vi.fn())
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
  cancel.abort()
  await expect(waiting).rejects.toThrow()
  send('ready', 0)
  await client.warm()
  expect(commands).toEqual([])
  client.dispose()
})

it.each(['invalid', 'empty', 'overlong', 'nonfinite', 'closed'])('fails closed on %s process output', async kind => {
  const { client, commands, send, proc, warm, kill } = setup()
  await warm()
  const emit = vi.fn()
  const pending = client.stream(input, signal, emit)
  await vi.waitFor(() => expect(commands.length).toBe(1))
  if (kind === 'invalid') proc.stdout.write('{}\n')
  if (kind === 'empty') send('done', 1)
  if (kind === 'overlong') proc.stdout.write('a'.repeat(65_537))
  if (kind === 'nonfinite') send('pcm', 1, Buffer.from(Float32Array.of(NaN).buffer).toString('base64'))
  if (kind === 'closed') proc.emit('close')
  await expect(pending).rejects.toThrow(/Studio/)
  expect(emit).not.toHaveBeenCalled()
  expect(kill).toHaveBeenCalledOnce()
})

it('keeps a long reply alive only while its own audio keeps arriving', async () => {
  const { client, warm, kill, send } = setup()
  await warm()
  vi.useFakeTimers()
  const emit = vi.fn()
  const stalled = expect(client.stream(input, signal, emit)).rejects.toThrow(/Studio/)
  await vi.advanceTimersByTimeAsync(80_000)
  send('pcm', 1, samples)
  await vi.advanceTimersByTimeAsync(80_000)
  expect(emit).toHaveBeenCalledOnce()
  expect(kill).not.toHaveBeenCalled()
  send('pcm', 0, samples)
  await vi.advanceTimersByTimeAsync(10_001)
  await stalled
  expect(kill).toHaveBeenCalledOnce()
})

it('reclaims the idle worker and rejects a hung startup', async () => {
  const { client, warm, kill } = setup()
  await warm()
  vi.useFakeTimers()
  await client.warm()
  await vi.advanceTimersByTimeAsync(240001)
  expect(kill).toHaveBeenCalledOnce()
  const stalled = expect(client.warm()).rejects.toThrow(/Studio/)
  await vi.advanceTimersByTimeAsync(120001)
  await stalled
  expect(kill).toHaveBeenCalledTimes(2)
})

it('connects a short acknowledgement to the next thought without changing names or numbered labels', () => {
  expect(studioText("Got it. Let’s check the other file.")).toBe("Got it, let's check the other file.")
  expect(studioText("No. I haven’t sent it.")).toBe("No, I haven't sent it.")
  expect(studioText('Right. That would be good.')).toBe('Right, that would be good.')
  expect(studioText('No. 5 is due first.')).toBe('number 5 is due first.')
  expect(studioText('Okay. Dr. A. J. Smith called.')).toBe('Okay. doctor A J Smith called.')
})

it('handles a rejected voice match without playing any of it or discarding the loaded engine', async () => {
  const { client, commands, send, warm, kill } = setup()
  await warm()
  const emit = vi.fn()
  const first = client.stream(input, signal, emit)
  await vi.waitFor(() => expect(commands.length).toBe(1))
  send('unstable', 1)
  await expect(first).rejects.toThrow(/consistent/)
  expect(emit).not.toHaveBeenCalled()
  expect(kill).not.toHaveBeenCalled()
  const second = client.stream(input, signal, emit)
  await vi.waitFor(() => expect(commands.length).toBe(2))
  send('pcm', 2, samples)
  send('done', 2)
  await second
  expect(emit).toHaveBeenCalledOnce()
  client.dispose()
})
