import { speechOnly, sustainedLevel } from './voiceNoise'

const RATE = 16_000
const PAUSE = RATE * 0.55
const UPDATE = RATE * 0.85

/** At most one recognition in flight. Skip intermediate previews while Whisper is busy,
 * but keep audio for the next phrase and never drop a completed phrase silently. */
export function liveDictation(
  signal: AbortSignal,
  recognize: (pcm: Float32Array, final: boolean) => Promise<string>,
  preview: (text: string) => void,
  commit: (text: string) => void,
  fail: (error: unknown) => void,
  overload: () => void,
  turn?: { pauseMs: number; end: () => void; begin?: () => void; onPause?: (fraction: number) => void }
) {
  let turnVoiced = 0
  let turnQuiet = 0
  const buffer = new Float32Array(RATE * 12)
  let size = 0
  let voiced = 0
  let quiet = 0
  let lastPreview = 0
  let generation = 0
  let pending = 0
  let stopped = false
  let tail = Promise.resolve()

  function decode(final: boolean) {
    const pcm = buffer.slice(0, size)
    const id = generation
    const result = tail.then(async () => {
      signal.throwIfAborted()
      const text = speechOnly(await recognize(pcm, final))
      signal.throwIfAborted()
      if (final) { if (text) commit(text) }
      else if (!stopped && id === generation) preview(text)
    })
    pending++
    tail = result.catch(error => {
      if (!signal.aborted && !stopped) fail(error)
      throw error
    }).finally(() => { pending-- })
    // stop() awaits the original failure even if the microphone already closed.
    void tail.catch(() => {})
  }

  function boundary() {
    if (pending >= 3) {
      stopped = true
      overload()
      return
    }
    generation++
    preview('')
    if (voiced >= RATE * 0.1 && (!turn || turnVoiced >= RATE * 0.18)) decode(true)
    size = voiced = quiet = lastPreview = 0
  }

  return {
    push(frame: Float32Array) {
      if (stopped || signal.aborted) return
      if (size + frame.length > buffer.length) {
        boundary()
        if (size) return
      }
      const rms = sustainedLevel(frame)
      // No guaranteed quiet interval before the first word. Keep thresholds fixed.
      if (turn) {
        if (rms > 0.008) {
          turnVoiced += frame.length
          if (turnVoiced >= RATE * 0.18 && turnVoiced - frame.length < RATE * 0.18) turn.begin?.()
          turnQuiet = 0
        } else if (turnVoiced) {
          turnQuiet += frame.length
          if (turnQuiet >= RATE * turn.pauseMs / 1000) {
            if (turnVoiced >= RATE * 0.18) {
              turn.onPause?.(0)
              stopped = true
              turn.end()
              return
            }
            turnVoiced = turnQuiet = 0
          }
        }
        if (turnVoiced >= RATE * 0.18) turn.onPause?.(turnQuiet / (RATE * turn.pauseMs / 1000))
      }
      buffer.set(frame, size)
      size += frame.length
      if (rms > 0.004) {
        voiced += frame.length
        quiet = 0
      } else {
        quiet += frame.length
        if (!voiced && size > RATE * 0.2) {
          // Keep a little pre-roll to retain soft consonants.
          buffer.copyWithin(0, size - 3200, size)
          size = 3200
          return
        }
      }
      if (voiced && quiet >= PAUSE && !turn) boundary()
      else if (voiced && (!turn || turnVoiced >= RATE * 0.18) && !pending && !quiet && size - lastPreview >= UPDATE) {
        lastPreview = size
        decode(false)
      }
    },
    async stop() {
      stopped = true
      await tail
      signal.throwIfAborted()
      if (voiced < RATE * 0.1) return ''
      return speechOnly(await recognize(buffer.slice(0, size), true))
    }
  }
}
