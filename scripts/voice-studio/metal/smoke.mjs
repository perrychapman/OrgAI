// Explicit arm64 qualification. No mic, provider, account or user audio.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, lstat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { downloadAsset } from '../../../src/main/voice/download.ts'
import { profileIds } from './build.mjs'

assert.equal(process.arch, 'arm64')
assert.equal(process.platform, 'darwin')
const root = resolve(process.env.ORGAI_METAL_MODELS || 'node_modules/.cache/orgai-metal/qualification')
const helper = resolve(process.env.ORGAI_METAL_HELPER || 'node_modules/.cache/orgai-metal/Contents/Helpers/orgai-studio-metal')
const device = execFileSync(helper, ['--device'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }).trim()
assert(device === 'CPU' || device === 'MTL0')
if (process.argv.includes('--require-metal')) assert.equal(device, 'MTL0')
console.log('Native device selected by the app helper', device)
const dest = resolve(process.env.ORGAI_METAL_REPORT || 'node_modules/.cache/orgai-metal/report')
const pins = JSON.parse(await readFile(new URL('../../../src/main/voice/metalModel.json', import.meta.url), 'utf8'))
if (process.argv.includes('--download')) await mkdir(root, { recursive: true })
assert((await lstat(root)).isDirectory())
for (const pin of pins.files) {
  const file = join(root, pin.name)
  const info = await lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e })
  if (!info) {
    if (!process.argv.includes('--download')) throw Error('Missing ' + pin.name)
    const url = 'https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/' + pins.revision + '/' + pin.name
    console.log('Downloading pinned', pin.name)
    await downloadAsset({ ...pin, url, contents: { filename: pin.name } }, file, AbortSignal.timeout(1800000), () => {})
  }
  const stat = await lstat(file)
  assert(stat.isFile() && stat.size === pin.bytes)
  const sha = createHash('sha256')
  for await (const bytes of createReadStream(file)) sha.update(bytes)
  assert.equal(sha.digest('hex'), pin.sha256)
}

function wave(pcm) {
  const wav = Buffer.alloc(44 + pcm.length * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36)
  wav.writeUInt32LE(pcm.length * 2, 40)
  let peak = 0, sum = 0
  for (const [i, n] of pcm.entries()) {
    assert(Number.isFinite(n) && Math.abs(n) <= 4)
    peak = Math.max(peak, Math.abs(n))
    sum += n * n
    wav.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, n))), 44 + i * 2)
  }
  const rms = Math.sqrt(sum / pcm.length)
  assert(peak > .01 && rms > .001 && rms < .8)
  return { wav, peak, rms }
}

await mkdir(dest, { recursive: true })
const start = performance.now()
// A VM without Apple GPU instructions can still verify the original
// profiles offline. This is deliberately unavailable to the desktop.
const env = { PATH: '/usr/bin:/bin', LC_ALL: 'C' }
if (device === 'CPU') {
  const refused = spawnSync(helper, [root], { timeout: 5000, env })
  assert.equal(refused.status, 4, 'App should never start slow Studio synthesis on virtual CPUs')
  env.ORGAI_STUDIO_CPU_CHECK = '1'
  console.log('Offline profile check only. This host cannot measure Metal performance.')
}
const child = spawn(helper, [root], { stdio: ['pipe', 'pipe', 'inherit'], timeout: (device === 'CPU' ? 105 : 20) * 60000, env })
const done = once(child, 'close')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
async function read() {
  const line = await lines.next()
  if (line.done) throw Error('Worker exited on ' + device + ' with ' + (await done).join(' '))
  assert(line.value.length <= 65536)
  return JSON.parse(line.value)
}
const report = { device, samples: [] }
let sequence = 0
async function speak(speaker, text, cancel = false) {
  const id = ++sequence
  const t = performance.now()
  child.stdin.write([id, speaker, 'expressive', text].join('\t') + '\n')
  const blocks = []
  let firstMs
  for (;;) {
    const [kind, key, encoded] = await read()
    if (key < id) continue
    assert.equal(key, id)
    if (kind === 'done') break
    assert.equal(kind, 'pcm', 'Unexpected ' + kind + ' for ' + speaker)
    const block = Buffer.from(encoded, 'base64')
    assert(block.length && block.length % 4 === 0 && block.length <= 11520 * 4)
    if (cancel) {
      child.stdin.write(id + '\n')
      report.cancelMs = Math.round(performance.now() - t)
      console.log('Sent cancellation on first packet after', report.cancelMs, 'ms')
      return
    }
    firstMs ??= Math.round(performance.now() - t)
    blocks.push(block)
  }
  const pcm = new Float32Array(Uint8Array.from(Buffer.concat(blocks)).buffer)
  const { wav, peak, rms } = wave(pcm)
  const seconds = pcm.length / 24000
  assert(blocks.length > 1 && seconds > .75 && seconds < 30)
  const row = { speaker, text, firstMs, seconds, elapsedMs: Math.round(performance.now() - t), blocks: blocks.length, peak, rms }
  report.samples.push(row)
  await writeFile(join(dest, speaker + '-' + id + '.wav'), wav)
  await writeFile(join(dest, 'results.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(row))
}
try {
  assert.deepEqual(await read(), ['ready', 0, null])
  report.startupMs = Math.round(performance.now() - start)
  console.log('Ready on', device, report.startupMs, 'ms', device === 'CPU' ? '(model load only)' : '(including warm-up)')
  await speak(404, 'There are several files to check. I can start with the tests and let you know how it goes.', true)
  for (const id of profileIds) await speak(id, 'I checked the build. Would you like the details?')
  await speak(409, 'Doctor A J Smith checked the A P I. It took four hundred and twenty milliseconds. Want the details?')
  await speak(409, 'The team has finished the first two checks. There is one more thing I need to look at before we move on.')
  child.stdin.end()
  assert.equal((await done)[0], 0)
  console.log('Passed six speakers, technical speech, long reply and cancellation on', device)
} finally {
  if (child.exitCode === null) child.kill()
}
