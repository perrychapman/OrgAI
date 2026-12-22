// Explicit arm64 qualification. No mic, provider, or user audio. A virtual
// Mac can explicitly test CPU inference. Production always requests MTL0.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, lstat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { downloadAsset } from '../../../src/main/voice/download.ts'
import { convertForMetal } from '../../../src/main/voice/metalPrecision.ts'
import { profileIds } from './build.mjs'

assert.equal(process.arch, 'arm64')
assert.equal(process.platform, 'darwin')
const device = process.argv.includes('--cpu') ? 'CPU' : 'MTL0'
const root = resolve(process.env.ORGAI_METAL_MODELS || 'node_modules/.cache/orgai-metal/qualification')
const helper = resolve(process.env.ORGAI_METAL_HELPER || 'node_modules/.cache/orgai-metal/Contents/Helpers/orgai-studio-metal')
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
  if (process.argv.includes('--fp16')) {
    assert(!info, 'Only temporary files created by this check may be converted')
    await convertForMetal(file)
    const converted = createHash('sha256')
    for await (const bytes of createReadStream(file)) converted.update(bytes)
    console.log('Half-precision weight', pin.name, converted.digest('hex'))
  }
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
const child = spawn(helper, [root], { stdio: ['pipe', 'pipe', 'inherit'], timeout: 20 * 60000,
  env: { PATH: '/usr/bin:/bin', GGML_BACKEND: device, LC_ALL: 'C' } })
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
    if (cancel) { child.stdin.write(id + '\n'); return }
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
  console.log('Ready on', device, report.startupMs, 'ms')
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
