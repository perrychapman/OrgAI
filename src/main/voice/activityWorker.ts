import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createVoiceActivity } from './activity'
import { SPEECH_ACTIVITY } from './models'

// Keep the small, stateful detector responsive while either of the other
// workers is generating a long response or recognizing an interruption.
const file = process.argv[2]
if (!process.send || !file || createHash('sha256').update(readFileSync(file)).digest('hex') !== SPEECH_ACTIVITY.sha256) {
  throw new Error('Invalid local speech detector.')
}
const detect = createVoiceActivity(file)
process.on('disconnect', () => process.exit(0))
process.on('message', ({ frame }: { frame: unknown }) => {
  if (frame !== null && (!(frame instanceof Float32Array) || !frame.length || frame.length > 1024)) {
    process.exit(1)
  }
  process.send!(detect(frame))
})
