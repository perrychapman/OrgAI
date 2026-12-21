export interface PlaybackReference {
  /** Recent mono output samples in chronological order. */
  samples: Float32Array
  sampleRate: number
}

const CAPTURE_RATE = 16_000
const SEARCH_STEP = 4
const MAX_HISTORY_SECONDS = .7
const MIN_FRAME = 512
const MAX_FRAME = 1024
const MAX_RESIDUAL_RMS = .0018
const MAX_SHORT_RESIDUAL_RMS = .0025
const SNAPSHOT_JITTER = 8 * 16 // 8 ms at the capture rate

/** Detach a pause snapshot from an analyser's reusable buffer. */
export function freezePlayback(output: PlaybackReference | undefined): PlaybackReference | undefined {
  if (!output || !Number.isFinite(output.sampleRate) || output.sampleRate < CAPTURE_RATE || output.sampleRate > 192_000) return
  const size = Math.floor(output.sampleRate * MAX_HISTORY_SECONDS)
  return { samples: output.samples.slice(-size), sampleRate: output.sampleRate }
}

function outputAtCaptureRate({ samples, sampleRate }: PlaybackReference) {
  if (!Number.isFinite(sampleRate) || sampleRate < CAPTURE_RATE || sampleRate > 192_000) return
  const input = samples.subarray(Math.max(0, samples.length - Math.floor(sampleRate * MAX_HISTORY_SECONDS)))
  const step = sampleRate / CAPTURE_RATE
  if (step === 1) return input
  const output = new Float32Array(Math.floor(input.length / step))
  // Integrate each sample interval before decimation. Anchor to the newest edge
  // of the analyser snapshot so sampling phase is independent of its frame size.
  const start = input.length - output.length * step
  for (let i = 0; i < output.length; i++) {
    const left = start + i * step
    const right = Math.min(input.length, left + step)
    let value = 0
    for (let j = Math.floor(left); j < right; j++) {
      value += input[j] * (Math.min(right, j + 1) - Math.max(left, j))
    }
    output[i] = value / step
  }
  return output
}

function averageBlocks(samples: Float32Array) {
  const result = new Float32Array(Math.floor(samples.length / SEARCH_STEP))
  for (let i = 0; i < result.length; i++) {
    let sum = 0
    for (let j = 0; j < SEARCH_STEP; j++) sum += samples[i * SEARCH_STEP + j]
    result[i] = sum / SEARCH_STEP
  }
  return result
}

function bestOffset(signal: Float32Array, reference: Float32Array, from: number, to: number) {
  let highest = 0
  let offset = -1
  let energy = 0
  for (let i = 0; i < signal.length; i++) energy += reference[from + i] ** 2
  for (let k = from; k <= to; k++) {
    let dot = 0
    for (let i = 0; i < signal.length; i++) dot += signal[i] * reference[k + i]
    // Signal power is common to all offsets. Output gain and polarity may vary.
    const explained = energy > 1e-8 ? dot * dot / energy : 0
    if (explained > highest) {
      highest = explained
      offset = k
    }
    if (k < to) energy += reference[k + signal.length] ** 2 - reference[k] ** 2
  }
  return { highest, offset }
}

function likelyOffset(signal: Float32Array, reference: Float32Array, coarseReference: Float32Array, minimum: number) {
  const coarse = averageBlocks(signal)
  const power = coarse.reduce((sum, sample) => sum + sample * sample, 0)
  const best = bestOffset(coarse, coarseReference, 0, coarseReference.length - coarse.length)
  if (best.offset < 0 || best.highest < power * minimum) return -1

  const around = best.offset * SEARCH_STEP
  const end = reference.length - signal.length
  return bestOffset(signal, reference, Math.max(0, around - 2 * SEARCH_STEP), Math.min(end, around + 2 * SEARCH_STEP)).offset
}

/** Jointly fit up to two short acoustic paths. Nearby taps account for device
 * phase and short coloration. A diagonal penalty keeps the fit stable. */
function remainder(signal: Float32Array, reference: Float32Array, origins: number[]) {
  const offsets = [...new Set(origins.flatMap(offset => [offset - 2, offset - 1, offset, offset + 1, offset + 2]))]
    .filter(offset => offset >= 0 && offset + signal.length <= reference.length)
  const size = offsets.length
  const matrix = offsets.map(() => new Float64Array(size))
  const weights = new Float64Array(size)
  for (let row = 0; row < size; row++) {
    const from = offsets[row]
    let cross = 0
    for (let t = 0; t < signal.length; t += 2) cross += signal[t] * reference[from + t]
    weights[row] = cross
    for (let col = 0; col <= row; col++) {
      const to = offsets[col]
      let sum = 0
      for (let t = 0; t < signal.length; t += 2) sum += reference[from + t] * reference[to + t]
      matrix[row][col] = sum + (row === col ? sum * .001 + 1e-8 : 0)
    }
  }

  // Cholesky solve of the small positive-definite correlation matrix.
  for (let row = 0; row < size; row++) {
    for (let col = 0; col <= row; col++) {
      let value = matrix[row][col]
      for (let j = 0; j < col; j++) value -= matrix[row][j] * matrix[col][j]
      matrix[row][col] = row === col ? Math.sqrt(value) : value / matrix[col][col]
    }
    for (let j = 0; j < row; j++) weights[row] -= matrix[row][j] * weights[j]
    weights[row] /= matrix[row][row]
  }
  for (let row = size - 1; row >= 0; row--) {
    for (let j = row + 1; j < size; j++) weights[row] -= matrix[j][row] * weights[j]
    weights[row] /= matrix[row][row]
  }
  return Float32Array.from(signal, (sample, i) => {
    let echo = 0
    for (let tap = 0; tap < size; tap++) echo += weights[tap] * reference[offsets[tap] + i]
    return sample - echo
  })
}

function onlyLowResidual(samples: Float32Array, originalPower: number) {
  let total = 0
  // A brief soft word must not be diluted by an otherwise well-matched frame.
  const block = 256
  for (let i = 0; i < samples.length; i += block) {
    const end = Math.min(i + block, samples.length)
    let power = 0
    for (let j = i; j < end; j++) power += samples[j] * samples[j]
    if (!(power <= (end - i) * MAX_SHORT_RESIDUAL_RMS ** 2)) return false
    total += power
  }
  return total <= samples.length * MAX_RESIDUAL_RMS ** 2 && total <= originalPower * .05
}

function pausedSignal(output: PlaybackReference | undefined, sincePause: number) {
  if (!output) return
  const history = outputAtCaptureRate(output)
  if (!history) return
  const length = Math.floor(CAPTURE_RATE * MAX_HISTORY_SECONDS)
  const silence = Math.min(length, sincePause)
  const available = Math.min(history.length, length - silence)
  const reference = new Float32Array(available + silence)
  reference.set(history.subarray(history.length - available))
  return reference
}

function fitPlayback(frame: Float32Array, output: PlaybackReference | undefined, lags: number[]) {
  if (!output || frame.length < MIN_FRAME || frame.length > MAX_FRAME) return
  const reference = outputAtCaptureRate(output)
  if (!reference || reference.length < frame.length) return
  const power = frame.reduce((sum, sample) => sum + sample * sample, 0)
  if (!(power > frame.length * .0004 ** 2)) return
  const end = reference.length - frame.length
  const inBounds = (offset: number) => offset >= 0 && offset <= end
  const verified = (path: number[]) => path.length && onlyLowResidual(remainder(frame, reference, path), power)

  // Reuse a path only if this frame also verifies against the reference. Keeping
  // the last proven reflection helps resolve periodic vowels where multiple
  // isolated correlations are strong. Test nearby positions for clock jitter.
  const expected = lags.map(lag => end - lag)
  const predicted = expected.filter(inBounds)
  if (verified(predicted)) return predicted.map(offset => end - offset)
  for (const offset of predicted) {
    const candidate = bestOffset(frame, reference, Math.max(0, offset - SNAPSHOT_JITTER), Math.min(end, offset + SNAPSHOT_JITTER))
    if (candidate.offset < 0 || candidate.offset === offset) continue
    const aligned = expected.map(old => old + candidate.offset - offset).filter(inBounds)
    if (verified(aligned)) return aligned.map(sample => end - sample)
  }

  const coarse = averageBlocks(reference)
  const direct = likelyOffset(frame, reference, coarse, .45)
  if (direct < 0) return
  if (predicted.length === 1 && Math.abs(predicted[0] - direct) > 4 && verified([predicted[0], direct])) {
    return [end - predicted[0], end - direct]
  }
  const residual = remainder(frame, reference, [direct])
  if (onlyLowResidual(residual, power)) return [end - direct]
  // A second coherent path covers a room reflection without fitting diffuse
  // near-end speech or increasing the amount of data sent to transcription.
  const reflected = likelyOffset(residual, reference, coarse, .45)
  if (reflected >= 0 && Math.abs(reflected - direct) > 4 && verified([direct, reflected])) {
    return [end - direct, end - reflected]
  }
}

/** Corroborate a likely playback-only frame. Any doubt allows the quiet-window
 * probe. A frozen snapshot can corroborate delayed leakage without updating
 * the running estimate of playback latency. */
export function playbackEchoMatcher() {
  let knownPath: number[] = []
  let previousLag: number | undefined
  let stableLag: number | undefined
  return {
    matches(frame: Float32Array, output: PlaybackReference | undefined, sincePause?: number): boolean {
      const lags = sincePause === undefined ? knownPath : knownPath.map(lag => lag - sincePause)
      const verified = fitPlayback(frame, output, lags)
      if (verified && sincePause === undefined) {
        if (verified.length >= knownPath.length) knownPath = verified
        const lag = Math.max(...verified)
        if (previousLag !== undefined && Math.abs(previousLag - lag) <= 16 * 20) stableLag = Math.max(stableLag ?? 0, previousLag, lag)
        previousLag = lag
      }
      return verified !== undefined
    },
    settlingMs() {
      // Wait beyond a repeatedly measured path, including render and capture
      // quantization. An unknown route uses the full default settling window.
      return Math.max(220, (stableLag ?? 0) / 16 + 24)
    },
    possibleNearEnd(frame: Float32Array, output: PlaybackReference | undefined, sincePause: number) {
      if (stableLag === undefined || frame.length !== MAX_FRAME) return false
      const reference = pausedSignal(output, sincePause)
      if (!reference) return false
      const end = reference.length - frame.length
      const path = knownPath.map(lag => end - lag).filter(offset => offset >= 0 && offset <= end)
      if (!path.length) return false
      const residual = remainder(frame, reference, path)
      let sustained = 0
      const short = 256
      for (let offset = 0; offset < residual.length; offset += short) {
        let power = 0
        let original = 0
        for (let t = offset; t < offset + short; t++) {
          power += residual[t] ** 2
          original += frame[t] ** 2
        }
        if (power >= short * .008 ** 2 && power >= original * .35) sustained++
      }
      return sustained >= 3
    }
  }
}
