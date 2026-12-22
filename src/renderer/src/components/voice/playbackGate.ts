import { sustainedLevel } from './voiceNoise'
import { freezePlayback, playbackEchoMatcher, type PlaybackReference } from './playbackEcho'

const POSSIBLE_SPEECH = .0018

export interface OutputControl {
  pause: () => Promise<void>
  resume: () => void
  reference?: () => PlaybackReference | undefined
}

/** Use silence from our own output as a reference. Require fresh microphone
 * frames after output suspension and device decay before accepting a turn. */
export function playbackGate(fail: (error: Error) => void, pauseMs = 1200, interruptible = true, onUnclearInterruption?: () => boolean) {
  let output: OutputControl | undefined
  const echoMatcher = playbackEchoMatcher()
  let pausedReference: PlaybackReference | undefined
  let pausedSamples = 0
  let outputSuspended = false
  let allowUnclear = false
  let nearEndFrames = 0
  let recentEchoFrames = 0
  let samplesSinceEcho = Infinity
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
  // Match listening pre-roll. Soft words can precede a positive classifier by
  // seconds. Overlap stays separate from the clean transcription.
  const LEAD_SAMPLES = 3 * 16_000
  const DRAIN_FRAMES = 6
  const lead: Array<{ frame: Float32Array; possibleSpeech: boolean }> = []
  let leadSamples = 0
  let leadQuiet = 0
  let lostPossibleSpeech = false
  let drainedFrames = 0
  let drainLimit = DRAIN_FRAMES
  let confirmed: Float32Array[] | null | undefined
  function clearLead() {
    lead.length = 0
    leadSamples = leadQuiet = 0
    lostPossibleSpeech = false
  }

  function remember(frame: Float32Array, possibleSpeech: boolean) {
    lead.push({ frame, possibleSpeech })
    leadSamples += frame.length
    leadQuiet = possibleSpeech ? 0 : Math.min(pauseSamples, leadQuiet + frame.length)
    while (leadSamples > LEAD_SAMPLES) {
      const old = lead.shift()!
      leadSamples -= old.frame.length
      if (old.possibleSpeech) lostPossibleSpeech = true
    }
    if (leadQuiet >= pauseSamples) clearLead()
  }
  async function drain(control?: OutputControl, settleMs = 220) {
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
      outputSuspended = !!control
      await new Promise(resolve => setTimeout(resolve, settleMs))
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
    discardInput() {
      clearLead()
      confirmed = undefined
      frames = []
      tailRisk = 0
    },
    beforeClarification(buffered: readonly Float32Array[]) {
      // If someone was already talking over the decode, a trailing fragment
      // must not be treated as a whole answer (it could have lost "don't").
      if (buffered.some(frame => sustainedLevel(frame) > POSSIBLE_SPEECH)) tailRisk = pauseSamples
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
        else if (lostPossibleSpeech || lead.some(packet => packet.possibleSpeech)) {
          // A rejected probe may already contain a verified quiet interval.
          // Keep its remaining uncertainty across Skip and natural playback end.
          tailRisk = Math.max(tailRisk, pauseSamples - leadQuiet)
        }
        tail = true
        void drain(undefined, output.reference ? echoMatcher.settlingMs() : 220)
      }
      if (control) {
        generation++
        tail = false
      }
      output = control
      pausedReference = undefined
      recentEchoFrames = 0
      samplesSinceEcho = Infinity
      frames = []
      probing = false
    },
    filter(frame: Float32Array, active?: boolean): Float32Array[] {
      const current = output
      const level = current || tail || tailRisk ? sustainedLevel(frame) : 0
      if (tail || tailRisk) {
        // Treat anything during speaker decay as uncertain. Once the output is
        // quiet, a steady background should not keep an old warning alive.
        const possibleSpeech = tail ? level > POSSIBLE_SPEECH : (active ?? level > POSSIBLE_SPEECH)
        if (possibleSpeech) tailRisk = pauseSamples
        else tailRisk = Math.max(0, tailRisk - frame.length)
      }
      if (!current) {
        if (tail) {
          remember(frame, level > POSSIBLE_SPEECH)
          return []
        }
        clearLead()
        return [frame]
      }
      if (!interruptible) return []
      const classified = active !== undefined
      const voiced = active ?? level > 0.008
      const possibleSpeech = voiced || level > POSSIBLE_SPEECH
      if (!probing) {
        let reference: PlaybackReference | undefined
        let echo = false
        if (current.reference && (voiced || level > .008)) {
          try {
            reference = current.reference()
            echo = echoMatcher.matches(frame, reference)
          } catch {
            // A missing or unavailable analyser must not block interruption.
          }
        }
        if (echo) {
          recentEchoFrames = Math.min(2, recentEchoFrames + 1)
          samplesSinceEcho = 0
        } else {
          samplesSinceEcho += frame.length
          if (samplesSinceEcho > 3072) recentEchoFrames = 0
        }
        remember(frame, possibleSpeech && !echo)
        if (!voiced || echo) return []
        probing = true
        pausedReference = freezePlayback(reference)
        pausedSamples = 0
        outputSuspended = false
        allowUnclear = !!onUnclearInterruption && recentEchoFrames >= 2
        nearEndFrames = 0
        drainedFrames = 0
        const settleMs = pausedReference ? echoMatcher.settlingMs() : 220
        drainLimit = Math.max(DRAIN_FRAMES, Math.ceil(settleMs / 64) + 2)
        quietSince = Infinity
        checked = evidence = 0
        void drain(current, settleMs)
        return []
      }
      pausedSamples += frame.length
      // Never release pre-flush audio as speech. Slow acknowledgements invalidate
      // the comparison. Only the overlap review can use these frames.
      if (!Number.isFinite(quietSince)) {
        if (++drainedFrames < drainLimit) remember(frame, possibleSpeech)
        else lostPossibleSpeech = true
        // Evidence from this phase is only enough to ask the speaker to repeat.
        // It never becomes fresh speech or reaches the automatic send path.
        if (allowUnclear && outputSuspended && pausedSamples >= 2048 && nearEndFrames < 2) {
          nearEndFrames = echoMatcher.possibleNearEnd(frame, pausedReference, pausedSamples) ? nearEndFrames + 1 : 0
        }
        return []
      }
      if (voiced && echoMatcher.matches(frame, pausedReference, pausedSamples)) {
        // A delayed device can still be playing the frozen waveform after the
        // nominal settling time. Keep it out of the verified clean segment.
        for (const unverified of frames) remember(unverified, sustainedLevel(unverified) > POSSIBLE_SPEECH)
        remember(frame, false)
        frames = []
        evidence = 0
      } else {
        frames.push(frame)
        if (voiced) evidence++
      }
      if (frames.length > 24) throw new Error('Could not pause audio safely. Voice stopped.')
      const elapsed = performance.now() - quietSince
      checked++
      if (evidence >= (classified ? 1 : 3) && elapsed >= 125) {
        confirmed = lostPossibleSpeech ? null : lead.map(packet => packet.frame)
        clearLead()
        const captured = frames
        frames = []
        pausedReference = undefined
        output = undefined
        probing = false
        return captured
      }
      if (checked >= (classified ? 9 : 6) && elapsed >= 300) {
        probing = false
        if (nearEndFrames >= 2 && onUnclearInterruption?.()) {
          clearLead()
          confirmed = undefined
          frames = []
          pausedReference = undefined
          if (output === current) output = undefined
          return []
        }
        for (const rejected of frames) remember(rejected, sustainedLevel(rejected) > POSSIBLE_SPEECH)
        frames = []
        pausedReference = undefined
        if (output === current) current.resume()
      }
      return []
    }
  }
}
