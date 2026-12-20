import { sustainedLevel } from './voiceNoise'

export interface OutputControl {
  pause: () => Promise<void>
  resume: () => void
}

/** Use silence from our own output as a reference. Require fresh microphone
 * frames after output suspension and device decay before accepting a turn. */
export function playbackGate(fail: (error: Error) => void) {
  let output: OutputControl | undefined
  let probing = false
  let quietSince = 0
  let evidence = 0
  let checked = 0
  let flush: () => Promise<void> = () => Promise.reject(new Error('Capture is not ready.'))
  let generation = 0
  let tail = false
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
    attach(flushCapture: () => Promise<void>) { flush = flushCapture },
    output(control?: OutputControl) {
      if (output && !control) {
        tail = true
        void drain()
      }
      if (control) {
        generation++
        tail = false
      }
      output = control
      frames = []
      probing = false
    },
    filter(frame: Float32Array): Float32Array[] {
      const current = output
      if (!current) return tail ? [] : [frame]
      const voiced = sustainedLevel(frame) > 0.008
      if (!probing && !voiced) return []
      if (!probing) {
        probing = true
        quietSince = Infinity
        checked = evidence = 0
        void drain(current)
      }
      // Only retain samples recorded after the worklet has acknowledged the flush.
      if (!Number.isFinite(quietSince)) return []
      frames.push(frame)
      if (frames.length > 24) throw new Error('Could not pause audio safely. Voice stopped.')
      const elapsed = performance.now() - quietSince
      checked++
      if (voiced) evidence++
      if (evidence >= 3 && elapsed >= 125) {
        const captured = frames
        frames = []
        output = undefined
        probing = false
        return captured
      }
      if (checked >= 6 && elapsed >= 300) {
        probing = false
        frames = []
        current.resume()
      }
      return []
    }
  }
}
