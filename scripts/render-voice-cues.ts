// Optional asset authoring only. No network, credentials or installation.
// Pass a verified resources/voice directory from a local Windows build.
// Run after npm run build with the local vite-node CLI (vitest.config.ts).
// Append --intros for greetings and short auditions or --decisions for card notices.
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createWorkerClient } from '../src/main/voice/workerClient'
import { createNaturalVoiceStore } from '../src/main/voice/modelStore'
import { NATURAL_SPEAKERS } from '../src/main/voice/models'
import { VOICE_CUES, VOICE_INTROS, VOICE_DECISIONS } from '../src/shared/voiceCues'
import { NEURAL_SPEAKERS } from '../src/shared/studioVoices'

const directory = process.argv[2]
const decisions = process.argv.includes('--decisions')
const intros = decisions || process.argv.includes('--intros')
const prompts = decisions ? VOICE_DECISIONS : intros ? VOICE_INTROS : VOICE_CUES
if (!directory || !await createNaturalVoiceStore(directory).ready()) throw new Error('Use a verified local voice directory.')
const worker = createWorkerClient(resolve(directory, 'voice-models-v1'), resolve('out/main/voice-worker.js'))
const { signal } = new AbortController()
const output = resolve('src/renderer/src/components/voice/cues')
await mkdir(output, { recursive: true })
try {
  for (const { id, name } of [...NATURAL_SPEAKERS].sort((a, b) => a.accent.localeCompare(b.accent))) {
    if (intros && !NEURAL_SPEAKERS.some(s => s.id === id)) continue
    for (const [cue, text] of Object.entries(prompts)) {
      const audio: Buffer[] = []
      // Give sentences a short pause. Isabella's short standalone "I'm
      // here" can add a stray consonant, so keep her greeting in one take.
      const separate = intros && (id !== 322 || cue === 'preview')
      const speed = text.endsWith('?') ? .96 : 1
      for (const part of separate ? text.split(/(?<=\.)\s+/) : [text]) {
        const reply = await worker.run({ kind: 'speak', input: { text: part, speaker: id, speed } }, signal)
        if (reply.kind !== 'speak' || reply.audio.sampleRate !== 24000 ||
          !reply.audio.samples.some(x => Math.abs(x) > .01)) throw Error('Invalid voice cue')
        if (audio.length) audio.push(Buffer.alloc(2760 * Float32Array.BYTES_PER_ELEMENT)) // 115 ms at 24 kHz
        const samples = reply.audio.samples
        audio.push(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength))
      }
      const ogg = execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', '24000', '-ac', '1', '-i', 'pipe:0',
        '-c:a', 'libopus', '-b:a', intros ? '96k' : '80k', '-fflags', '+bitexact', '-flags:a', '+bitexact',
        '-map_metadata', '-1', '-f', 'ogg', 'pipe:1'
      ], { input: Buffer.concat(audio), windowsHide: true })
      if (ogg.toString('ascii', 0, 4) !== 'OggS') throw Error('Invalid encoded cue')
      await writeFile(join(output, id + '-' + cue + '.ogg'), ogg)
    }
    console.log('Generated', Object.keys(prompts).length, 'local cues for', name)
  }
} finally {
  await worker.stop()
}
