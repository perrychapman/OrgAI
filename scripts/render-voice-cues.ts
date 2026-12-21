// Optional asset authoring only. No network, credentials or installation.
// Pass a verified resources/voice directory from a local Windows build.
// Run after npm run build with the local vite-node CLI (vitest.config.ts).
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createWorkerClient } from '../src/main/voice/workerClient'
import { createNaturalVoiceStore } from '../src/main/voice/modelStore'
import { NATURAL_SPEAKERS } from '../src/main/voice/models'
import { VOICE_CUES } from '../src/shared/voiceCues'

const directory = process.argv[2]
if (!directory || !await createNaturalVoiceStore(directory).ready()) throw new Error('Use a verified local voice directory.')
const worker = createWorkerClient(resolve(directory, 'voice-models-v1'), resolve('out/main/voice-worker.js'))
const { signal } = new AbortController()
const output = resolve('src/renderer/src/components/voice/cues')
await mkdir(output, { recursive: true })
try {
  for (const { id, name } of [...NATURAL_SPEAKERS].sort((a, b) => a.accent.localeCompare(b.accent))) {
    for (const [cue, text] of Object.entries(VOICE_CUES)) {
      const reply = await worker.run({ kind: 'speak', input: { text, speaker: id, speed: .96 } }, signal)
      if (reply.kind !== 'speak' || reply.audio.sampleRate !== 24000 ||
        !reply.audio.samples.some(x => Math.abs(x) > .01)) throw Error('Invalid voice cue')
      const ogg = execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0',
        '-c:a', 'libopus', '-b:a', '80k', '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'
      ], { input: reply.audio.samples, windowsHide: true })
      if (ogg.toString('ascii', 0, 4) !== 'OggS') throw Error('Invalid encoded cue')
      await writeFile(join(output, id + '-' + cue + '.ogg'), ogg)
    }
    console.log('Generated', Object.keys(VOICE_CUES).length, 'local cues for', name)
  }
} finally {
  await worker.stop()
}
