// Apple-only packaging. The wheel is a pinned archive of native libraries.
// No Python interpreter, package manager or developer tools run on the user's Mac.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readProfiles, profileHeader } from './profiles.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const cache = join(root, 'node_modules', '.cache', 'orgai-metal')
const qwen = 'https://raw.githubusercontent.com/ServeurpersoCom/qwentts.cpp/6fae92914045cd83364d2845ceaa0f7969727319/'
const ggml = 'https://raw.githubusercontent.com/ServeurpersoCom/ggml/40e16e4a814f7fe851a0c486fb9e8c722e957830/'

export const inputs = [
  { name: 'qwen.h', bytes: 19369, sha256: 'c2b83bb0a5d98e7e9e5a09903c7f0263bdafe9bd45bf25d8b3d130ad99c777a0', url: qwen + 'src/qwen.h' },
  { name: 'qwentts-LICENSE.txt', bytes: 1087, sha256: 'cddbecd5db98ec5bd44af3e7221b6d44c3e9fed1c92940a3be5b0080c9b86475', url: qwen + 'LICENSE' },
  { name: 'ggml-LICENSE.txt', bytes: 1078, sha256: '94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d', url: ggml + 'LICENSE' },
  { name: 'metal-0.5.0.whl', bytes: 1259944, sha256: '04546453b573afc5f0fbc8ba3c8fc810fef6367c4b603b9b5a1ef0dd459ed1a9',
    url: 'https://files.pythonhosted.org/packages/96/37/8ba17242cfc7434687f35e9089a44fd1392efd3121952fb6d659f0b38dd8/qwentts_cpp_python-0.5.0-py3-none-macosx_14_0_arm64.whl' }
]
export const libraries = ['qwen', 'ggml', 'ggml-base', 'ggml-blas', 'ggml-cpu', 'ggml-metal'].map(name => 'lib' + name + '.dylib')
export const profileHash = '19f439a5706c603ac7785c54735920b472adfe87400bff64fb21285aaeed47a3'
export const profileIds = [404, 400, 408, 406, 402, 409]

export async function readInput(pin, folder, offline, request = fetch) {
  const path = join(folder, pin.name)
  let bytes
  if (existsSync(path)) {
    const info = await lstat(path)
    if (!info.isFile() || info.size !== pin.bytes) throw Error('Invalid Metal build input ' + pin.name)
    bytes = await readFile(path)
  } else {
    if (offline) throw Error('Offline build needs ' + path)
    const response = await request(pin.url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(90000) })
    if (!response.ok || !response.body) throw Error('Unavailable Metal build input ' + pin.name)
    const parts = []
    let total = 0
    for await (const chunk of response.body) {
      total += chunk.length
      if (total > pin.bytes) throw Error('Oversized Metal build input ' + pin.name)
      parts.push(chunk)
    }
    bytes = Buffer.concat(parts)
  }
  if (bytes.length !== pin.bytes || createHash('sha256').update(bytes).digest('hex') !== pin.sha256) {
    throw Error('Unverified Metal build input ' + pin.name)
  }
  if (!existsSync(path)) await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
  return bytes
}

export function generateHeader() {
  const profiles = readProfiles(readFileSync(join(root, 'build/studio-voices.safetensors')), profileHash, profileIds)
  const { files } = JSON.parse(readFileSync(join(root, 'src/main/voice/metalModel.json'), 'utf8'))
  return profileHeader(profiles, files)
}

export function checkBinary(path, execute = execFileSync) {
  const arch = execute('/usr/bin/lipo', ['-archs', path], { encoding: 'utf8' }).trim()
  if (arch !== 'arm64') throw Error('Expected arm64 Metal binary ' + basename(path))
  const dependencies = execute('/usr/bin/otool', ['-L', path], { encoding: 'utf8' }).trimEnd().split('\n').slice(1)
  for (const item of dependencies) {
    const lib = item.trim().split(' (compatibility version')[0]
    if (lib.startsWith('/System/Library/') || lib.startsWith('/usr/lib/')) continue
    if (libraries.some(file => ['@loader_path/', '@rpath/'].some(prefix => lib === prefix + file))) continue
    throw Error('Unexpected dependency for ' + basename(path) + ' - ' + lib)
  }
}

export async function build(contents) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Build Studio using native Apple silicon Node.')
  const staging = await mkdtemp(join(tmpdir(), 'orgai-metal-'))
  try {
    const source = join(cache, 'inputs')
    await mkdir(source, { recursive: true })
    const frameworks = join(contents, 'Frameworks')
    const helpers = join(contents, 'Helpers')
    const notices = join(contents, 'Resources/voice')
    for (const dir of [frameworks, helpers, notices]) await mkdir(dir, { recursive: true })
    const offline = process.env.npm_config_offline === 'true'
    for (const pin of inputs) {
      const bytes = await readInput(pin, source, offline)
      await writeFile(join(staging, pin.name), bytes, { mode: 0o600, flag: 'wx' })
      if (pin.name.endsWith('.txt')) await copyFile(join(staging, pin.name), join(notices, pin.name))
    }
    await writeFile(join(staging, 'profiles.h'), generateHeader())
    const sign = path => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', path], { stdio: 'pipe' })
    for (const name of libraries) {
      const bytes = execFileSync('/usr/bin/unzip', ['-p', join(staging, 'metal-0.5.0.whl'), 'qwentts_cpp/lib/' + name],
        { maxBuffer: 32 * 1024 * 1024 })
      const file = join(staging, name)
      await writeFile(file, bytes, { mode: 0o755, flag: 'wx' })
      execFileSync('/usr/bin/install_name_tool', ['-id', '@rpath/' + name, file])
      checkBinary(file)
      sign(file)
      await copyFile(file, join(frameworks, name))
    }
    const binary = join(helpers, 'orgai-studio-metal')
    execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang++', '-std=c++17', '-O3', '-arch', 'arm64',
      '-mmacosx-version-min=14.0', '-DORGAI_APPLE_SILICON', '-I', staging, join(here, 'worker.cpp'),
      join(here, 'device.mm'), '-framework', 'Foundation', '-framework', 'Metal', '-L', frameworks,
      '-Wl,-rpath,@executable_path/../Frameworks', '-lqwen', '-o', binary], { stdio: 'inherit' })
    checkBinary(binary)
    sign(binary)
    // Exercises the actual dynamic loader before signing/distribution. This
    // does not claim Metal inference on a virtual machine without a GPU.
    const probe = execFileSync(binary, ['--probe'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    if (probe.trim() !== 'OrgAI Studio Metal ABI 5') throw Error('Incompatible native Studio library')
    console.log('Verified Apple silicon Studio helper and its Metal libraries.')
  } finally {
    await rm(staging, { force: true, recursive: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build(process.argv[2] ? resolve(process.argv[2]) : join(cache, 'Contents'))
}
