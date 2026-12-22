// Only the hosted Apple silicon test uses this. Validate the same bundled
// assets users will receive before copying them into a disposable mock run.
import { strict as assert } from 'node:assert'
import { cp } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createModelStore, createNaturalVoiceStore } from '../../../src/main/voice/modelStore'
import { createAppleStudio } from '../../../src/main/voice/appleStudio'
import { studioSession } from '../../../src/main/voice/studioClient'
import { MODEL_ASSETS } from '../../../src/main/voice/models'

assert.equal(process.platform, 'darwin')
assert.equal(process.arch, 'arm64')
assert.equal(process.env.GITHUB_ACTIONS, 'true')
const contents = resolve('release/mac-arm64/OrgAI.app/Contents')
const voice = join(contents, 'Resources/voice')
const device = execFileSync(join(contents, 'Helpers/orgai-studio-metal'), ['--device'], { encoding: 'utf8' }).trim()
assert(device === 'MTL0' || device === 'CPU')
const studio = createAppleStudio(contents, resolve('node_modules/.cache'), studioSession)
try {
  const state = await studio.pack!.status()
  assert.equal(state?.phase, device === 'MTL0' ? 'missing' : undefined)
  if (device === 'CPU') await assert.rejects(studio.pack!.install(new AbortController().signal), /unavailable/)
  console.log('Verified packaged Studio eligibility on', device)
} finally { studio.dispose() }

const base = createModelStore(voice, [MODEL_ASSETS[0]])
assert(await base.ready(), 'Invalid bundled Whisper files')
assert(await createNaturalVoiceStore(voice).ready(), 'Invalid bundled Kokoro voices or vocabulary')

// A development profile also needs the legacy voice files and marker.
// Never write to the package or to a real desktop profile.
const fixture = createModelStore(resolve('node_modules/.cache/orgai-arm64-loopback'))
await fixture.install(AbortSignal.timeout(600_000), () => {})
assert(await fixture.ready())
await cp(join(base.modelDirectory, 'silero-vad'), join(fixture.modelDirectory, 'silero-vad'),
  { recursive: true, force: false, errorOnExist: true })
console.log('Verified bundled Whisper and six neural voices. Prepared isolated audio loopback.')
