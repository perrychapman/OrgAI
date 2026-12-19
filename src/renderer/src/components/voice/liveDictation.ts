const RATE = 16_000
const PAUSE = RATE * 0.55
const UPDATE = RATE * 0.85

/** At most one recognition in flight. Skip intermediate previews while Whisper is busy,
 * but keep audio for the next phrase and never drop a completed phrase silently. */
export function liveDictation(
  signal: AbortSignal,
  recognize: (pcm: Float32Array) => Promise<string>,
  preview: (text: string) => void,
  commit: (text: string) => void,
  fail: (error: unknown) => void
) {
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
      const text = (await recognize(pcm)).trim()
      signal.throwIfAborted()
      if (final) commit(text)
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
      fail(new Error('Transcription cannot keep up. Please stop and try a shorter phrase.'))
      return
    }
    generation++
    preview('')
    if (voiced >= RATE * 0.1) decode(true)
    size = voiced = quiet = lastPreview = 0
  }

  return {
    push(frame: Float32Array) {
      if (stopped || signal.aborted) return
      if (size + frame.length > buffer.length) {
        boundary()
        if (size) return
      }
      let energy = 0
      for (const sample of frame) energy += sample * sample
      buffer.set(frame, size)
      size += frame.length
      if (energy > frame.length * 0.004 ** 2) {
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
      if (voiced && quiet >= PAUSE) boundary()
      else if (voiced && !pending && !quiet && size - lastPreview >= UPDATE) {
        lastPreview = size
        decode(false)
      }
    },
    async stop() {
      stopped = true
      await tail
      signal.throwIfAborted()
      if (voiced < RATE * 0.1) return ''
      return (await recognize(buffer.slice(0, size))).trim()
    }
  }
}
