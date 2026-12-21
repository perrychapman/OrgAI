import { sustainedLevel } from './voiceNoise'

export interface OutputControl {
  pause: () => Promise<void>
  resume: () => void
}

/** Use silence from our own output as a reference. Require fresh microphone
 * frames after output suspension and device decay before accepting a turn. */
export function playbackGate(fail: (error: Error) => void, pauseMs = 1200, interruptible = true) {
  let output: OutputControl | undefined
  let probing = false
  let quietSince = 0
  let evidence = 0
  let checked = 0
  let flush: () => Promise<void> = () => Promise.reject(new Error('Capture is not ready.'))
  let generation = 0
  let tail = false
  // Voicing lost during the speaker's decay can include a negation. Require a
  // full user pause before trusting a new onset, including between phrases.
  const pauseSamples = pauseMs * 16 // 16 kHz mono
  let tailRisk = 0
  // Keep at most six 64 ms frames separate from recognition. Only a confirmed
  // interruption can request a second local pass to check for a clipped start.
  let overlap: Float32Array[] | null = []
  let confirmed: Float32Array[] | null | undefined
  async function drain(control?: OutputControl) {
    const id = ++generation
    const stop = () => {
      if (id !== generation) return
      generation++
      fail(new Error('Could not confirm a quiet microphone window. Voice stopped.'))
    }
    const timeout = setTimeout(stop, 2500)
    try {
      if (control) await control.pause()
      if (generation !== id) return
      await new Promise(resolve => setTimeout(resolve, 220))
      if (generation !== id) return
      await flush()
      if (generation !== id) return
      quietSince = performance.now()
      tail = false
    } catch {
      stop()
    } finally {
      clearTimeout(timeout)
    }
  }
  let frames: Float32Array[] = []
  return {
    beforeClarification(buffered: readonly Float32Array[]) {
      // If someone was already talking over the decode, a trailing fragment
      // must not be treated as a whole answer (it could have lost "don't").
      if (buffered.some(frame => sustainedLevel(frame) > 0.004)) tailRisk = pauseSamples
    },
    takeOverlap() {
      const sample = tailRisk ? null : confirmed
      confirmed = undefined
      tailRisk = 0
      return sample
    },
    attach(flushCapture: () => Promise<void>) { flush = flushCapture },
    output(control?: OutputControl) {
      if (output && !control) {
        if (probing) tailRisk = pauseSamples
        tail = true
        void drain()
      }
      if (control) {
        generation++
        tail = false
      }
      output = control
      overlap = []
      frames = []
      probing = false
    },
    filter(frame: Float32Array): Float32Array[] {
      const current = output
      if (tail || tailRisk) {
        if (sustainedLevel(frame) > 0.004) tailRisk = pauseSamples
        else if (!tail) tailRisk = Math.max(0, tailRisk - frame.length)
      }
      if (!current) return tail ? [] : [frame]
      if (!interruptible) return []
      const voiced = sustainedLevel(frame) > 0.008
      if (!probing && !voiced) return []
      if (!probing) {
        probing = true
        overlap = []
        quietSince = Infinity
        checked = evidence = 0
        void drain(current)
      }
      // Never release pre-flush audio as speech. Slow acknowledgements invalidate
      // the comparison as well, instead of retaining an unbounded recording.
      if (!Number.isFinite(quietSince)) {
        if (overlap && overlap.length < 6) overlap.push(frame)
        else overlap = null
        return []
      }
      frames.push(frame)
      if (frames.length > 24) throw new Error('Could not pause audio safely. Voice stopped.')
      const elapsed = performance.now() - quietSince
      checked++
      if (voiced) evidence++
      if (evidence >= 3 && elapsed >= 125) {
        confirmed = overlap
        overlap = []
        const captured = frames
        frames = []
        output = undefined
        probing = false
        return captured
      }
      if (checked >= 6 && elapsed >= 300) {
        probing = false
        overlap = []
        frames = []
        current.resume()
      }
      return []
    }
  }
}
