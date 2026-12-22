import { constants } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createModelStore, createNaturalVoiceStore } from '../src/main/voice/modelStore'
import { TEAM_VOCABULARY } from '../src/main/voice/naturalText'
import { KOKORO, MODEL_ASSETS, NATURAL_KOKORO, NATURAL_KOKORO_FILES, POCKET_ASSETS, SPEECH_ACTIVITY, STUDIO_PROFILES, VOICE_PROFILES } from '../src/main/voice/models'
import { createHash } from 'node:crypto'

const root = await realpath(process.cwd())
let cache = root
for (const part of ['node_modules', '.cache', 'orgai-models']) {
  cache = join(cache, part)
  try {
    await mkdir(cache, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  if (!(await lstat(cache)).isDirectory() || await realpath(cache) !== cache) {
    throw new Error('Voice cache requires a local directory without links.')
  }
}
const signal = new AbortController().signal

async function stage(destination: string, folder: 'voice-models-v1' | 'voice-pocket-v1', assets: typeof MODEL_ASSETS) {
  const store = createModelStore(cache, assets, undefined, undefined, folder)
  if (!await store.ready()) {
    if (process.env.npm_config_offline === 'true') {
      throw new Error('Offline build needs a verified local voice cache for ' + folder)
    }
    console.log('Fetching verified speech assets for', folder)
    await store.install(signal, () => {})
  }
  // Only pinned members and their verification marker can enter the signed app.
  const files = assets.flatMap(({ contents }) => 'filename' in contents
    ? [contents.filename] : contents.members.map(member => member.filename))
  for (const file of [...files, '.verified-models']) {
    const target = join(destination, folder, file)
    let parent = destination
    for (const segment of [folder, ...file.split('/').slice(0, -1)]) {
      parent = join(parent, segment)
      await mkdir(parent, { recursive: true })
      await chmod(parent, 0o755)
    }
    await copyFile(join(store.modelDirectory, file), target, constants.COPYFILE_EXCL)
    await chmod(target, 0o644)
  }
  const packaged = createModelStore(destination, assets, undefined, undefined, folder)
  if (!await packaged.ready()) throw new Error('Bundled voice verification failed for ' + folder)
  console.log('Verified bundled', folder)
}

async function prepareNatural(modelDirectory: string, fst: string) {
  const store = createNaturalVoiceStore(cache, 'cache')
  if (await store.ready()) return
  const source = resolve(modelDirectory)
  if (!(await lstat(source)).isDirectory()) throw new Error('Expected a local Kokoro v1 model directory.')
  await mkdir(store.modelDirectory)
  try {
    for (const { filename, maxBytes } of NATURAL_KOKORO_FILES) {
      const file = filename === NATURAL_KOKORO.rules ? resolve(fst) : join(source, filename)
      const info = await lstat(file)
      if (!info.isFile() || info.size !== maxBytes) throw new Error('Unexpected Kokoro v1 file ' + filename)
      await copyFile(file, join(store.modelDirectory, filename), constants.COPYFILE_EXCL)
    }
    if (!await store.ready()) throw new Error('Kokoro v1 voice cache verification failed.')
  } catch (error) {
    await rm(store.modelDirectory, { recursive: true, force: true })
    throw error
  }
}

// Each native Mac test build includes the six offline voices, even before
// Studio is downloaded. Reuse the same hashes as the Windows voice cache.
async function prepareMacVoices() {
  if (await createNaturalVoiceStore(cache, 'cache').ready()) return
  if (process.env.npm_config_offline === 'true') throw new Error('Offline Apple builds need a verified Kokoro v1 cache.')
  const base = 'https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_0/resolve/f7b96bb6bef5c5da4d3aa4f4e0498fbbf62dc78b/'
  const english = MODEL_ASSETS.find(a => 'members' in a.contents && a.contents.members.some(m => m.filename === KOKORO.rules))
  if (!english) throw new Error('Missing normalization rules')
  const raw = NATURAL_KOKORO_FILES.filter(f => f.filename !== NATURAL_KOKORO.rules).map(f => ({
    url: base + f.filename, bytes: f.maxBytes, sha256: f.sha256, contents: { filename: f.filename }
  }))
  const temporary = await mkdtemp(join(cache, 'mac-voices-'))
  try {
    const source = createModelStore(temporary, [...raw, english])
    await source.install(signal, () => {})
    await prepareNatural(source.modelDirectory, join(source.modelDirectory, KOKORO.rules))
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

async function stageNatural(destination: string) {
  const cached = createNaturalVoiceStore(cache, 'cache')
  try {
    await lstat(cached.modelDirectory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  if (!await cached.ready()) throw new Error('Kokoro v1 voice cache verification failed.')
  const packaged = createNaturalVoiceStore(destination)
  await mkdir(packaged.modelDirectory, { mode: 0o755 })
  for (const { filename } of NATURAL_KOKORO_FILES) {
    const target = join(packaged.modelDirectory, filename)
    await copyFile(join(cached.modelDirectory, filename), target, constants.COPYFILE_EXCL)
  }
  for (const { filename, text } of Object.values(TEAM_VOCABULARY)) {
    await writeFile(join(packaged.modelDirectory, filename), text, { flag: 'wx', mode: 0o644 })
  }
  if (!await packaged.ready()) throw new Error('Bundled Kokoro v1 voice verification failed.')
  console.log('Verified bundled', NATURAL_KOKORO.folder)
}

const args = process.argv.slice(2)
if (args[0] === '--prepare-natural' && args.length === 3) {
  await prepareNatural(args[1], args[2])
  console.log('Verified local voice cache', join(cache, NATURAL_KOKORO.folder))
} else if (args.length === 1 && !args[0].startsWith('--')) {
  const destination = resolve(args[0])
  await mkdir(destination)
  await chmod(destination, 0o755)
  await stage(destination, 'voice-models-v1', [MODEL_ASSETS[0]])
  const detector = join(destination, 'voice-models-v1', 'silero-vad')
  await mkdir(detector)
  const vad = join(detector, SPEECH_ACTIVITY.file)
  await copyFile(join(root, 'build', SPEECH_ACTIVITY.file), vad, constants.COPYFILE_EXCL)
  if (createHash('sha256').update(await readFile(vad)).digest('hex') !== SPEECH_ACTIVITY.sha256) {
    throw new Error('Unexpected Silero speech detector')
  }
  await copyFile(join(root, 'build', 'silero-license.txt'), join(detector, 'LICENSE'))
  await chmod(vad, 0o644)
  await chmod(join(detector, 'LICENSE'), 0o644)
  for (const { file, sha256 } of [...VOICE_PROFILES, STUDIO_PROFILES]) {
    const target = join(destination, file)
    await copyFile(join(root, 'build', file), target, constants.COPYFILE_EXCL)
    if (createHash('sha256').update(await readFile(target)).digest('hex') !== sha256) {
      throw new Error('Unexpected voice reference ' + file)
    }
    await chmod(target, 0o644)
  }
  await stage(destination, 'voice-pocket-v1', POCKET_ASSETS)
  if (process.platform === 'darwin' && process.arch === 'arm64') await prepareMacVoices()
  await stageNatural(destination)
  await copyFile('node_modules/typescript/LICENSE', join(destination, 'Apache-2.0.txt'))
  await copyFile('scripts/voice-notices.txt', join(destination, 'NOTICE.txt'))
  await chmod(join(destination, 'NOTICE.txt'), 0o644)
  await chmod(join(destination, 'Apache-2.0.txt'), 0o644)
} else {
  throw new Error('Expected a destination or --prepare-natural <local Kokoro v1 directory> <local English normalization FST>.')
}
