import { constants } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createModelStore } from '../src/main/voice/modelStore'
import { MODEL_ASSETS, POCKET_ASSETS, VOICE_PROFILES } from '../src/main/voice/models'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const destination = resolve(process.argv.at(-1)!)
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

async function stage(folder: 'voice-models-v1' | 'voice-pocket-v1', assets: typeof MODEL_ASSETS) {
  const store = createModelStore(cache, assets, undefined, undefined, folder)
  if (!await store.ready()) {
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

await mkdir(destination)
await chmod(destination, 0o755)
await stage('voice-models-v1', [MODEL_ASSETS[0]])
for (const { file, sha256 } of VOICE_PROFILES) {
  const target = join(destination, file)
  await copyFile(join(root, 'build', file), target, constants.COPYFILE_EXCL)
  if (createHash('sha256').update(await readFile(target)).digest('hex') !== sha256) {
    throw new Error('Unexpected voice reference ' + file)
  }
  await chmod(target, 0o644)
}
await stage('voice-pocket-v1', POCKET_ASSETS)
await copyFile('node_modules/typescript/LICENSE', join(destination, 'Apache-2.0.txt'))
await copyFile('scripts/voice-notices.txt', join(destination, 'NOTICE.txt'))
await chmod(join(destination, 'NOTICE.txt'), 0o644)
await chmod(join(destination, 'Apache-2.0.txt'), 0o644)
