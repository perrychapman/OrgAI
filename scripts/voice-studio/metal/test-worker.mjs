// Build the actual worker against a deterministic test double for the native
// API. This checks framing and cancellation separately from Metal synthesis.
import { strict as assert } from 'node:assert'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateHeader, profileIds } from './build.mjs'
const dir = dirname(fileURLToPath(import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'orgai-metal-test-'))
const wsl = process.platform === 'win32' && process.argv.includes('--wsl')
const convert = s => wsl ? execFileSync('wsl.exe', ['--exec', 'wslpath', '-a', s], { encoding: 'utf8', windowsHide: true }).trim() : s
const args = (bin, ...rest) => wsl ? ['wsl.exe', ['--exec', bin, ...rest]] : [bin, rest]
const run = (bin, ...rest) => execFileSync(...args(bin, ...rest), { encoding: 'utf8', windowsHide: true, timeout: 60000 })
let child
try {
  const source = convert(dir)
  const folder = convert(temp)
  const bin = folder + '/test-metal'
  const header = generateHeader()
  // Keep the real profiles and transpose. Only weight file sizes are stubbed.
  writeFileSync(join(temp, 'profiles.h'), header.replace(/, \d+LL, /g, ', 1LL, '))
  for (const pin of JSON.parse(readFileSync(join(dir, '../../../src/main/voice/metalModel.json'))).files) {
    writeFileSync(join(temp, pin.name), 'x')
  }
  run('c++', '-O2', '-std=c++17', '-pthread', '-Wall', '-Wextra', '-Werror', '-I', source + '/fixture', '-I', folder,
    source + '/worker.cpp', '-o', bin)
  assert.equal(run(bin, '--probe').trim(), 'OrgAI Studio Metal ABI 5')
  child = spawn(...args(bin, folder), { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], timeout: 15000 })
  const done = once(child, 'close')
  const reader = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next = async () => {
    const line = await reader.next()
    assert(!line.done, 'Worker exited early')
    return JSON.parse(line.value)
  }
  const request = (id, speaker, text) => child.stdin.write([id, speaker, 'expressive', text].join('\t') + '\n')
  assert.deepEqual(await next(), ['ready', 0, null])
  for (const [i, speaker] of profileIds.entries()) {
    const id = i + 1
    request(id, speaker, 'Test a voice with UTF-8 — it’s ready.')
    const frames = Number(header.match(new RegExp('codes' + speaker + ', (\\d+)\\}'))[1])
    for (const count of [11520, 11520, 3840]) {
      const [type, key, payload] = await next()
      assert.equal(type, 'pcm')
      assert.equal(key, id)
      const block = Buffer.from(payload, 'base64')
      assert.equal(block.length, 4 * count)
      assert(Math.abs(block.readFloatLE() - frames / 1000) < 1e-6)
    }
    assert.deepEqual(await next(), ['done', id, null])
  }
  request(10, 408, 'unstable')
  assert.deepEqual(await next(), ['unstable', 10, null])
  request(11, 409, 'retry')
  const recovered = await next()
  assert.equal(recovered[0], 'pcm')
  assert(Buffer.from(recovered[2], 'base64').readFloatLE() > 0)
  while ((await next())[0] === 'pcm') {}
  request(12, 404, 'slow')
  assert.equal((await next())[0], 'pcm')
  child.stdin.write('12\n')
  request(13, 409, 'newest')
  const replacement = await next()
  assert.equal(replacement[1], 13)
  assert.equal(replacement[0], 'pcm')
  while ((await next())[0] === 'pcm') {}
  request(14, 400, 'invalid')
  assert.deepEqual(await next(), ['failed', 14, null])
  child.stdin.end()
  assert.equal((await done)[0], 0)
  console.log('Native protocol passed for all six profiles, chunk bounds, identity retries, cancellation, invalid PCM and EOF.')
} finally {
  if (child && child.exitCode === null) child.kill()
  rmSync(temp, { recursive: true, force: true })
}
